//! What a bot does with a message, a pressed button and an agent's events. Only its owner, in a
//! private chat, is heard: everyone else gets no answer at all, so they learn nothing either.

use super::telegram::{LONGEST, Telegram, pieces};
use super::{Bot, get, news, own, set_chat, set_told};
use crate::accounts;
use crate::events::{AgentEvent, PermissionDecision, QUESTION_TOOL};
use crate::sessions::service::{EventSink, ServiceError, SessionService};
use crate::sessions::{self, NewSession, SessionStatus};
use crate::storage::Db;
use serde::Deserialize;
use serde_json::Value;
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use uuid::Uuid;

/// How long a code can be used, and how long too many wrong ones close the door.
const CODE_LIFE: Duration = Duration::from_secs(3600);
/// Wrong codes in that time.
const MAX_WRONG: u8 = 5;

/// What the bot itself says, translated by the window.
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BotTexts {
    /// To its new owner.
    pub hello: String,
    /// The next message starts a new chat.
    pub fresh: String,
    pub stopped: String,
    /// It can't read pictures or files.
    pub text_only: String,
    /// The app has to be used for this one.
    pub in_app: String,
    /// Before what the agent wants to do.
    pub allow: String,
    pub yes: String,
    pub no: String,
    /// The agent ended with an error, or could not start.
    pub failed: String,
    /// The account's usage limit.
    pub limit: String,
    /// The question was answered already.
    pub answered: String,
    /// What /new and /stop do, in Telegram's menu.
    pub menu_new: String,
    pub menu_stop: String,
}

/// What a bot works with.
pub struct Desk<'a> {
    pub svc: &'a SessionService,
    pub db: &'a Db,
    pub data_dir: &'a Path,
    /// Where a chat's events go.
    pub sink: &'a (dyn Fn(Uuid) -> EventSink + Send + Sync),
    /// Told the project a chat was made in, or None when only the bot changed.
    pub changed: &'a (dyn Fn(Option<Uuid>) + Send + Sync),
    pub texts: BotTexts,
}

/// The code that makes its sender the owner. In memory only.
struct Code {
    code: String,
    since: Instant,
    wrong: u8,
}

/// A question on the owner's phone.
#[derive(Clone)]
struct Card {
    chat: Uuid,
    request: String,
    /// Its message in Telegram, and that message's text.
    message: i64,
    text: String,
    /// The answers its buttons stand for; empty for a permission.
    options: Vec<String>,
}

/// One bot at work.
pub struct Line {
    pub bot: Uuid,
    pub api: Telegram,
    code: Mutex<Option<Code>>,
    cards: Mutex<Vec<Card>>,
}

/// What the agent asks, as the phone shows it.
#[derive(Debug, PartialEq)]
struct Question {
    text: String,
    /// What the buttons say; none when only the app can answer.
    buttons: Vec<String>,
    /// Whether it wants an answer in words, not a permission.
    words: bool,
}

/// Puts a permission, or a question with one answer, on a card. What does not fit whole gets no
/// buttons: nobody should allow what they can't read.
fn question(texts: &BotTexts, tool: &str, input: &Value) -> Question {
    let words = tool == QUESTION_TOOL;
    let (text, buttons) = if words {
        let all = input["questions"].as_array().map_or(&[][..], Vec::as_slice);
        let label = |o: &Value| o["label"].as_str().map(String::from);
        match all {
            [one] if one["multiSelect"] != true => (
                one["question"].as_str().unwrap_or_default().to_string(),
                one["options"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(label)
                    .collect(),
            ),
            all => {
                let asked = all.iter().filter_map(|q| q["question"].as_str());
                (asked.collect::<Vec<_>>().join("\n"), Vec::new())
            }
        }
    } else {
        let what = match input["command"].as_str() {
            // The command as it runs, then what else the tool was told (such as "no sandbox").
            Some(command) => {
                let mut more = input.as_object().cloned().unwrap_or_default();
                more.retain(|k, _| k != "command" && k != "description");
                match more.is_empty() {
                    true => command.to_string(),
                    false => format!("{command}\n{}", Value::Object(more)),
                }
            }
            None => serde_json::to_string_pretty(input).unwrap_or_default(),
        };
        let text = format!("{}\n\n{tool}\n{what}", texts.allow);
        (text, vec![texts.yes.clone(), texts.no.clone()])
    };
    // Room for the answer below it.
    if text.encode_utf16().count() > LONGEST - 500 {
        let start: String = text.chars().take(1000).collect();
        return Question {
            text: format!("{start}…\n\n{}", texts.in_app),
            buttons: Vec::new(),
            words,
        };
    }
    let text = match buttons.is_empty() {
        true => format!("{text}\n\n{}", texts.in_app),
        false => text,
    };
    Question {
        text,
        buttons,
        words,
    }
}

/// Whether a bot has something to do when an agent does this.
pub fn matters(event: &AgentEvent) -> bool {
    matches!(
        event,
        AgentEvent::PermissionRequest { .. }
            | AgentEvent::PermissionAnswered { .. }
            | AgentEvent::TurnEnd { .. }
            | AgentEvent::Idle
            | AgentEvent::Limit { .. }
            | AgentEvent::Exited { .. }
    )
}

impl Line {
    /// The line of bot `bot`.
    pub fn new(bot: Uuid, api: Telegram) -> Self {
        Self {
            bot,
            api,
            code: Mutex::default(),
            cards: Mutex::default(),
        }
    }

    /// The code to send to the bot; the same one until it is used or an hour old.
    pub fn code(&self) -> String {
        let mut kept = self.code.lock().unwrap();
        if let Some(c) = kept.as_ref().filter(|c| c.since.elapsed() < CODE_LIFE) {
            return c.code.clone();
        }
        let mut raw = [0; 8];
        aws_lc_rs::rand::fill(&mut raw).expect("system random number generator");
        let code = format!("{:06}", u64::from_le_bytes(raw) % 1_000_000);
        *kept = Some(Code {
            code: code.clone(),
            since: Instant::now(),
            wrong: 0,
        });
        code
    }

    /// Whether `guess` is the code, which it uses up. Too many wrong ones close the door.
    fn claim(&self, guess: &str) -> bool {
        let mut kept = self.code.lock().unwrap();
        let Some(c) = kept.as_mut().filter(|c| c.since.elapsed() < CODE_LIFE) else {
            return false;
        };
        if c.wrong >= MAX_WRONG {
            return false;
        }
        if c.code != guess {
            c.wrong += 1;
            return false;
        }
        *kept = None;
        true
    }

    /// Does what one update from Telegram asks.
    pub async fn take(&self, desk: &Desk<'_>, update: &Value) {
        let Ok(Some(bot)) = get(desk.db, self.bot) else {
            return;
        };
        let press = &update["callback_query"];
        let message = &update["message"];
        if press.is_object() {
            if bot.owner_id.is_some() && bot.owner_id == press["from"]["id"].as_i64() {
                self.press(desk, press).await;
            }
            return;
        }
        let Some(from) = message["from"]["id"].as_i64() else {
            return;
        };
        if message["chat"]["type"] != "private" {
            return;
        }
        let text = message["text"].as_str().unwrap_or_default().trim();
        match bot.owner_id {
            None => {
                let guess = text.strip_prefix("/start ").unwrap_or_default().trim();
                let name = message["from"]["first_name"].as_str().unwrap_or_default();
                if !guess.is_empty()
                    && self.claim(guess)
                    && own(desk.db, bot.id, from, name).unwrap_or(false)
                {
                    (desk.changed)(None);
                    let _ = self.api.menu(&desk.texts).await;
                    self.say(from, &desk.texts.hello).await;
                }
            }
            Some(owner) if owner == from => {
                if let Err(e) = self.obey(desk, &bot, owner, text).await {
                    let why = format!("{}\n{e}", desk.texts.failed);
                    self.say(owner, &why).await;
                }
            }
            Some(_) => {}
        }
    }

    /// Does what the owner wrote.
    async fn obey(
        &self,
        desk: &Desk<'_>,
        bot: &Bot,
        owner: i64,
        text: &str,
    ) -> Result<(), ServiceError> {
        let texts = &desk.texts;
        match text.split_whitespace().next() {
            None => self.say(owner, &texts.text_only).await,
            Some("/start") => self.say(owner, &texts.hello).await,
            Some("/new") => {
                set_chat(desk.db, bot.id, None)?;
                (desk.changed)(None);
                self.say(owner, &texts.fresh).await;
            }
            Some("/stop") => {
                if let Some(chat) = bot.session_id {
                    desk.svc.stop(chat).await?;
                }
                self.say(owner, &texts.stopped).await;
            }
            Some(_) => {
                let chat = match bot.session_id {
                    Some(chat) => chat,
                    None => self.open(desk, bot).await?,
                };
                // Words answer a question that waits for some.
                let asked = self.card(|c| c.chat == chat && !c.options.is_empty());
                if let Some(card) = asked.filter(|c| desk.svc.asks(chat, &c.request)) {
                    let answer = vec![vec![text.to_string()]];
                    return desk.svc.answer_question(chat, &card.request, answer).await;
                }
                let _ = self.api.typing(owner).await;
                desk.svc.send(chat, text, (desk.sink)(chat)).await?;
            }
        }
        Ok(())
    }

    /// Makes the bot's next chat, in its project's folder.
    async fn open(&self, desk: &Desk<'_>, bot: &Bot) -> Result<Uuid, ServiceError> {
        let setup = &bot.setup;
        let account = match setup.account_id {
            Some(id) => accounts::get(desk.db, id)?,
            None => None,
        };
        let account = account.ok_or(ServiceError::NotFound(bot.id))?;
        let new = NewSession {
            project_id: setup.project_id,
            account_id: account.id,
            client: account.client,
            title: setup.name.clone(),
            model: None,
            worktree_path: None,
            branch: None,
            base: None,
            repos: Vec::new(),
            link: None,
            nest_parent_id: None,
            effort: None,
            permission_mode: setup.permission_mode.clone(),
            use_worktree: false,
            host: None,
            parent_session_id: None,
        };
        let chat = desk.svc.create(new, desk.data_dir).await?;
        set_chat(desk.db, bot.id, Some(chat.id))?;
        (desk.changed)(Some(setup.project_id));
        Ok(chat.id)
    }

    /// The first card that `is` the one.
    fn card(&self, is: impl Fn(&Card) -> bool) -> Option<Card> {
        self.cards.lock().unwrap().iter().find(|c| is(c)).cloned()
    }

    /// A button was pressed: its data is the question's id and the button's place.
    async fn press(&self, desk: &Desk<'_>, press: &Value) {
        let data = press["data"].as_str().unwrap_or_default();
        let read = data.split_once(' ').and_then(|(request, place)| {
            let card = self.card(|c| c.request == request)?;
            Some((card, place.parse::<usize>().ok()?))
        });
        let done = match read {
            None => Err(None),
            Some((card, place)) => {
                let answered = if card.options.is_empty() {
                    let decision = match place {
                        0 => PermissionDecision::Allow,
                        _ => PermissionDecision::Deny,
                    };
                    desk.svc
                        .answer_permission(card.chat, &card.request, decision)
                        .await
                } else {
                    let answer = card.options.get(place).cloned().into_iter().collect();
                    desk.svc
                        .answer_question(card.chat, &card.request, vec![answer])
                        .await
                };
                answered.map_err(Some)
            }
        };
        let note = match done {
            Ok(()) => None,
            Err(None | Some(ServiceError::NotPending(_))) => Some(&desk.texts.answered),
            Err(Some(_)) => Some(&desk.texts.failed),
        };
        let id = press["id"].as_str().unwrap_or_default();
        let _ = self.api.pressed(id, note.map(String::as_str)).await;
    }

    /// Hears one event of any chat; those of the bot's own go to its owner.
    pub async fn heard(&self, desk: &Desk<'_>, chat: Uuid, event: &AgentEvent) {
        if !matters(event) {
            return;
        }
        // Its card is left even when the bot moved on to another chat.
        if let AgentEvent::PermissionAnswered {
            id,
            decision,
            answers,
            ..
        } = event
        {
            let said = match decision {
                PermissionDecision::Deny => desk.texts.no.clone(),
                _ if answers.is_empty() => desk.texts.yes.clone(),
                _ => answers.concat().join(", "),
            };
            self.close(desk, |c| c.request == *id, &said).await;
            return;
        }
        let Ok(Some(bot)) = get(desk.db, self.bot) else {
            return;
        };
        let (Some(owner), true) = (bot.owner_id, bot.session_id == Some(chat)) else {
            return;
        };
        self.tell(desk, &bot, owner, chat).await;
        match event {
            // One a rule answered never waited.
            AgentEvent::PermissionRequest { id, tool, input } if desk.svc.asks(chat, id) => {
                self.ask(desk, owner, chat, id, question(&desk.texts, tool, input))
                    .await;
            }
            AgentEvent::Limit { .. } => self.say(owner, &desk.texts.limit).await,
            AgentEvent::TurnEnd { is_error: true, .. } => {
                self.say(owner, &desk.texts.failed).await;
            }
            AgentEvent::Exited { .. } => {
                self.close(desk, |c| c.chat == chat, &desk.texts.stopped)
                    .await;
                let s = sessions::get(desk.db, chat).ok().flatten();
                if s.is_some_and(|s| s.status == SessionStatus::Error) {
                    self.say(owner, &desk.texts.failed).await;
                }
            }
            _ => {}
        }
    }

    /// Sends what the agent wrote since the last time, once.
    async fn tell(&self, desk: &Desk<'_>, bot: &Bot, owner: i64, chat: Uuid) {
        let Ok(Some((text, last))) = news(desk.db, chat, bot.told) else {
            return;
        };
        self.say(owner, &text).await;
        let _ = set_told(desk.db, bot.id, chat, last);
    }

    /// Shows a question, and keeps its card for the answer.
    async fn ask(&self, desk: &Desk<'_>, owner: i64, chat: Uuid, request: &str, q: Question) {
        // Telegram takes 64 bytes; the CLIs' own ids are shorter.
        let fits = request.len() <= 60 && !request.contains(' ');
        let place = |(at, text): (usize, &String)| (text.clone(), format!("{request} {at}"));
        let buttons: Vec<_> = match fits {
            true => q.buttons.iter().enumerate().map(place).collect(),
            false => Vec::new(),
        };
        let text = match fits || q.buttons.is_empty() {
            true => q.text,
            false => format!("{}\n\n{}", q.text, desk.texts.in_app),
        };
        let Ok(message) = self.api.send(owner, &text, &buttons).await else {
            return;
        };
        let card = Card {
            chat,
            request: request.into(),
            message,
            text,
            options: if q.words { q.buttons } else { Vec::new() },
        };
        self.cards.lock().unwrap().push(card);
    }

    /// Takes the buttons of the cards that `are` answered away, and says what the answer was.
    async fn close(&self, desk: &Desk<'_>, are: impl Fn(&Card) -> bool, said: &str) {
        let done: Vec<Card> = {
            let mut cards = self.cards.lock().unwrap();
            cards.extract_if(.., |c| are(c)).collect()
        };
        let owner = get(desk.db, self.bot).ok().flatten();
        let Some(owner) = owner.and_then(|b| b.owner_id) else {
            return;
        };
        for card in done {
            let said: String = said.chars().take(200).collect();
            let text = format!("{}\n\n→ {said}", card.text);
            let _ = self.api.edit(owner, card.message, &text).await;
        }
    }

    /// Writes to the owner, in as many messages as it takes.
    async fn say(&self, owner: i64, text: &str) {
        for piece in pieces(text) {
            // Refused: the owner blocked the bot, or Telegram did.
            if self.api.send(owner, piece, &[]).await.is_err() {
                return;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn texts() -> BotTexts {
        let words = [
            "hello", "fresh", "stopped", "textOnly", "inApp", "allow", "yes", "no", "failed",
            "limit", "answered", "menuNew", "menuStop",
        ];
        let all: serde_json::Map<_, _> = words.iter().map(|w| (w.to_string(), json!(w))).collect();
        serde_json::from_value(all.into()).unwrap()
    }

    #[test]
    fn a_question_offers_its_answers_unless_there_are_more_questions() {
        let one =
            json!({"question": "Start a fix?", "options": [{"label": "Yes"}, {"label": "No"}]});
        let q = question(&texts(), QUESTION_TOOL, &json!({"questions": [one]}));
        assert_eq!((q.text.as_str(), q.words), ("Start a fix?", true));
        assert_eq!(q.buttons, ["Yes", "No"]);
        let two = question(&texts(), QUESTION_TOOL, &json!({"questions": [one, one]}));
        assert!(two.buttons.is_empty() && two.text.ends_with("inApp"));
    }

    #[test]
    fn what_does_not_fit_whole_cannot_be_allowed_from_the_phone() {
        let q = question(&texts(), "Bash", &json!({"command": "ls"}));
        assert_eq!(q.text, "allow\n\nBash\nls");
        assert_eq!(q.buttons, ["yes", "no"]);
        let free = json!({"command": "ls", "dangerouslyDisableSandbox": true});
        assert!(
            question(&texts(), "Bash", &free)
                .text
                .contains("dangerouslyDisableSandbox")
        );
        let long = format!("ls {} && rm -rf ~", "a".repeat(5000));
        let q = question(&texts(), "Bash", &json!({ "command": long }));
        assert!(q.buttons.is_empty() && q.text.ends_with("inApp"));
    }
}
