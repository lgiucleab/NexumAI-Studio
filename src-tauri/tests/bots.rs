//! Telegram bots (Phase 4 §6.7.8) against a fake Telegram and the fake CLI: who may ask, the chat a
//! message starts, the answer that goes back, and a permission answered from the phone.

mod common;

use nexum_lib::adapters::claude::ClaudeAdapter;
use nexum_lib::adapters::{AgentAdapter, ClientKind};
use nexum_lib::bots::service::{BotTexts, Desk, Line};
use nexum_lib::bots::telegram::Telegram;
use nexum_lib::bots::{self, Bot, BotSetup};
use nexum_lib::commands::Ready;
use nexum_lib::events::AgentEvent;
use nexum_lib::storage::Db;
use nexum_lib::{accounts, projects, sessions};
use serde_json::{Value, json};
use std::ffi::OsString;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use uuid::Uuid;

/// A token of the right shape that is nobody's.
const TOKEN: &str = "123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const OWNER: i64 = 7;

/// What Telegram was asked: the method and its body.
type Asked = Arc<Mutex<Vec<(String, Value)>>>;

/// A Telegram that says yes to everything and numbers the messages it is sent.
async fn telegram() -> (String, Asked) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let asked = Asked::default();
    let log = asked.clone();
    tokio::spawn(async move {
        loop {
            let (mut s, _) = listener.accept().await.unwrap();
            let mut got = Vec::new();
            let mut buf = [0; 4096];
            let (path, body) = loop {
                let n = s.read(&mut buf).await.unwrap_or(0);
                got.extend_from_slice(&buf[..n]);
                let text = String::from_utf8_lossy(&got).to_string();
                let whole = text.split_once("\r\n\r\n").and_then(|(head, body)| {
                    let body = serde_json::from_str::<Value>(body).ok()?;
                    Some((head.split(' ').nth(1)?.to_string(), body))
                });
                match whole {
                    Some(whole) => break whole,
                    None if n == 0 => break Default::default(),
                    None => {}
                }
            };
            let method = path.rsplit('/').next().unwrap_or_default().to_string();
            let id = {
                let mut log = log.lock().unwrap();
                log.push((method, body));
                log.len()
            };
            let body = json!({"ok": true, "result": {"message_id": id}}).to_string();
            let head = format!(
                "HTTP/1.1 200 X\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                body.len()
            );
            let _ = s.write_all((head + &body).as_bytes()).await;
        }
    });
    (base, asked)
}

/// The bot's words, each its own name.
fn texts() -> BotTexts {
    BotTexts {
        hello: "HELLO".into(),
        fresh: "FRESH".into(),
        stopped: "STOPPED".into(),
        text_only: "TEXT_ONLY".into(),
        in_app: "IN_APP".into(),
        allow: "ALLOW?".into(),
        yes: "YES".into(),
        no: "NO".into(),
        failed: "FAILED".into(),
        limit: "LIMIT".into(),
        answered: "ANSWERED".into(),
        menu_new: "New".into(),
        menu_stop: "Stop".into(),
    }
}

/// A project with a bot whose account's CLI plays `fixture`.
struct Env {
    dir: tempfile::TempDir,
    ready: Ready,
    line: Line,
    asked: Asked,
}

async fn env(fixture: &str) -> Env {
    let dir = tempfile::tempdir().unwrap();
    let db = Arc::new(Db::open(&dir.path().join("n.db"), &[7; 32]).unwrap());
    let extra: Vec<(OsString, OsString)> = vec![
        (
            "FAKE_CLI_FIXTURE".into(),
            common::claude_fixture(fixture).into(),
        ),
        ("FAKE_CLI_COUNTER".into(), dir.path().join("count").into()),
        ("FAKE_CLI_STDIN_LOG".into(), dir.path().join("stdin").into()),
    ];
    let adapters = Arc::new(move |_: ClientKind| {
        Ok(Box::new(ClaudeAdapter {
            cli_override: Some(common::fake_cli()),
            extra_env: extra.clone(),
        }) as Box<dyn AgentAdapter>)
    });
    let folder = dir.path().join("project");
    std::fs::create_dir(&folder).unwrap();
    let project = projects::add(&db, &folder).unwrap();
    let account = accounts::create(&db, ClientKind::Claude, "Work", "#fff", None).unwrap();
    let setup = BotSetup {
        name: "Scout".into(),
        project_id: project.id,
        account_id: Some(account.id),
        permission_mode: None,
    };
    let bot = bots::add(&db, &setup, 123456, "scout_bot").unwrap();
    let (base, asked) = telegram().await;
    let ready = Ready::over(db, dir.path(), adapters);
    let line = Line::new(bot, Telegram::new(&base, TOKEN).unwrap());
    Env {
        dir,
        ready,
        line,
        asked,
    }
}

/// A private message.
fn message(from: i64, text: &str) -> Value {
    json!({"update_id": 1, "message": {"message_id": 1, "text": text,
        "from": {"id": from, "first_name": "Ana"}, "chat": {"id": from, "type": "private"}}})
}

impl Env {
    /// Hands the bot one update.
    async fn take(&self, update: Value) {
        self.line.take(&self.desk(), &update).await;
    }

    fn desk(&self) -> Desk<'_> {
        Desk {
            svc: &self.ready.sessions,
            db: &self.ready.db,
            data_dir: &self.ready.data_dir,
            sink: &|_| Arc::new(|_: &AgentEvent| {}),
            changed: &|_| {},
            texts: texts(),
        }
    }

    /// Makes `OWNER` the owner, and forgets what was said so far.
    async fn pair(&self) {
        let code = self.line.code();
        self.take(message(OWNER, &format!("/start {code}"))).await;
        assert_eq!(self.bot().owner.as_deref(), Some("Ana"));
        self.asked.lock().unwrap().clear();
    }

    fn bot(&self) -> Bot {
        bots::list(&self.ready.db).unwrap().remove(0)
    }

    /// What Telegram was asked with `method`.
    fn said(&self, method: &str) -> Vec<Value> {
        let asked = self.asked.lock().unwrap();
        let mine = asked.iter().filter(|(m, _)| m == method);
        mine.map(|(_, body)| body.clone()).collect()
    }

    /// Passes the chats' events on to the bot until `done`.
    async fn until(
        &self,
        feed: &mut tokio::sync::broadcast::Receiver<(Uuid, AgentEvent)>,
        done: impl Fn(&Self) -> bool,
    ) {
        let all = async {
            while !done(self) {
                let (chat, event) = feed.recv().await.unwrap();
                self.line.heard(&self.desk(), chat, &event).await;
            }
        };
        tokio::time::timeout(Duration::from_secs(20), all)
            .await
            .expect("the bot said nothing");
    }

    /// Everything the CLI was told.
    fn told(&self) -> String {
        std::fs::read_to_string(self.dir.path().join("stdin")).unwrap_or_default()
    }
}

#[tokio::test]
async fn only_the_code_makes_an_owner_and_only_the_owner_is_heard() {
    let e = env("multi_turn.jsonl").await;
    let code = e.line.code();
    assert_eq!(e.line.code(), code, "the same until it is used");
    // Nobody's message does anything before the code, and nobody is told why.
    e.take(message(OWNER, "hello")).await;
    e.take(message(OWNER, "/start 1")).await;
    // Not in a group, where everyone would read the answers.
    let mut group = message(OWNER, &format!("/start {code}"));
    group["message"]["chat"] = json!({"id": -5, "type": "group"});
    e.take(group).await;
    assert_eq!(e.bot().owner, None);
    assert!(e.asked.lock().unwrap().is_empty());

    e.pair().await;
    // The code is used up, and a stranger gets no answer and no chat.
    e.take(message(8, &format!("/start {code}"))).await;
    e.take(message(8, "delete everything")).await;
    assert_eq!(e.bot().session_id, None);
    assert!(e.asked.lock().unwrap().is_empty());
}

#[tokio::test]
async fn five_wrong_codes_close_the_door() {
    let e = env("multi_turn.jsonl").await;
    let code = e.line.code();
    for _ in 0..5 {
        e.take(message(8, "/start 1")).await;
    }
    e.take(message(8, &format!("/start {code}"))).await;
    assert_eq!(e.bot().owner, None);
}

#[tokio::test]
async fn a_message_starts_a_chat_and_its_answer_comes_back_once() {
    let e = env("multi_turn.jsonl").await;
    e.pair().await;
    let mut feed = e.ready.sessions.subscribe();
    e.take(message(OWNER, "Look around")).await;
    let chat = e.bot().session_id.unwrap();
    let made = sessions::get(&e.ready.db, chat).unwrap().unwrap();
    // Asks before edits, like any new chat.
    assert_eq!((made.title.as_str(), made.permission_mode), ("Scout", None));
    e.until(&mut feed, |e| !e.said("sendMessage").is_empty())
        .await;
    assert!(e.told().contains("Look around"));
    let said = e.said("sendMessage");
    assert_eq!(said[0]["chat_id"], OWNER);
    assert!(!said[0]["text"].as_str().unwrap().is_empty());
    // The end of the turn heard again says nothing new.
    e.line.heard(&e.desk(), chat, &AgentEvent::Idle).await;
    assert_eq!(e.said("sendMessage").len(), said.len());

    e.take(message(OWNER, "And again")).await;
    assert_eq!(e.bot().session_id, Some(chat), "the same chat goes on");
    e.take(message(OWNER, "/new")).await;
    assert_eq!(e.bot().session_id, None);
    assert_eq!(e.said("sendMessage").last().unwrap()["text"], "FRESH");
    // A photo has no text to act on.
    let mut photo = message(OWNER, "");
    photo["message"].as_object_mut().unwrap().remove("text");
    e.take(photo).await;
    assert_eq!(e.said("sendMessage").last().unwrap()["text"], "TEXT_ONLY");
    assert_eq!(e.bot().session_id, None);
    e.ready.sessions.shutdown_all().await;
}

#[tokio::test]
async fn a_permission_is_answered_with_a_button_by_the_owner_only() {
    let e = env("perm_allow.jsonl").await;
    e.pair().await;
    let mut feed = e.ready.sessions.subscribe();
    e.take(message(OWNER, "Write perm.txt")).await;
    e.until(&mut feed, |e| !e.said("sendMessage").is_empty())
        .await;
    let chat = e.bot().session_id.unwrap();
    let card = e.said("sendMessage").remove(0);
    let text = card["text"].as_str().unwrap();
    // Everything the tool would do is on the card.
    assert!(text.contains("ALLOW?") && text.contains("Write"), "{text}");
    assert!(text.contains("perm.txt") && text.contains("ok"), "{text}");
    let buttons = &card["reply_markup"]["inline_keyboard"];
    let yes = buttons.pointer("/0/0").or(buttons.pointer("/0")).unwrap();
    assert_eq!(yes["text"], "YES");
    let press = |from: i64| {
        json!({"update_id": 2, "callback_query": {"id": "q", "from": {"id": from},
            "data": yes["callback_data"], "message": {"message_id": 1, "chat": {"id": from}}}})
    };
    e.take(press(8)).await;
    assert!(e.ready.sessions.waiting(chat));
    e.take(press(OWNER)).await;
    assert!(!e.ready.sessions.waiting(chat));
    // The card loses its buttons and says what was answered.
    e.until(&mut feed, |e| !e.said("editMessageText").is_empty())
        .await;
    let edited = e.said("editMessageText").remove(0);
    assert!(edited["text"].as_str().unwrap().ends_with("YES"));
    assert!(edited.get("reply_markup").is_none());
    // Pressed again, it says so.
    e.take(press(OWNER)).await;
    let last = e.said("answerCallbackQuery").pop().unwrap();
    assert_eq!(last["text"], "ANSWERED");
    e.ready.sessions.shutdown_all().await;
}

#[tokio::test]
async fn a_bot_switched_off_keeps_its_owner_and_chat() {
    let e = env("multi_turn.jsonl").await;
    e.pair().await;
    e.take(message(OWNER, "Look around")).await;
    let before = e.bot();
    assert!(!before.paused);
    bots::pause(&e.ready.db, before.id, true).unwrap();
    let off = e.bot();
    assert!(off.paused);
    assert_eq!(
        (off.owner_id, off.session_id),
        (before.owner_id, before.session_id)
    );
    bots::pause(&e.ready.db, before.id, false).unwrap();
    assert!(!e.bot().paused);
    e.ready.sessions.shutdown_all().await;
}

#[tokio::test]
async fn another_project_or_account_starts_another_chat() {
    let e = env("multi_turn.jsonl").await;
    e.pair().await;
    e.take(message(OWNER, "Look around")).await;
    let bot = e.bot();
    assert!(bot.session_id.is_some());
    let named = BotSetup {
        name: "Rover".into(),
        ..bot.setup.clone()
    };
    bots::save(&e.ready.db, bot.id, &named).unwrap();
    assert_eq!(
        e.bot().session_id,
        bot.session_id,
        "a new name changes nothing"
    );
    let freer = BotSetup {
        permission_mode: Some("acceptEdits".into()),
        ..named
    };
    bots::save(&e.ready.db, bot.id, &freer).unwrap();
    assert_eq!(e.bot().session_id, None);
    // The same bot twice would read each other's messages.
    assert!(bots::add(&e.ready.db, &freer, 123456, "scout_bot").is_err());
    e.ready.sessions.shutdown_all().await;
}
