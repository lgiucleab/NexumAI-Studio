//! What the `nexum` command does with chats, worktrees, projects and automations.

use super::args::{Command, Create};
use crate::accounts::{self, Account};
use crate::adapters::ClientKind;
use crate::automations::{self, Automation};
use crate::projects::{self, Project};
use crate::sessions::service::{EventSink, SessionService};
use crate::sessions::{self, NewSession, Session, SessionStatus, messages};
use crate::storage::{Db, enum_text};
use crate::teams::crew;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::time::Duration;
use uuid::Uuid;

/// How often `chat wait` looks.
const LOOK: Duration = Duration::from_millis(300);

/// Who runs the command, and where.
pub struct Caller {
    pub chat: Option<Uuid>,
    pub cwd: PathBuf,
}

/// What a command answers, for people and for programs.
#[derive(Debug)]
pub struct Answer {
    pub text: String,
    pub json: Value,
}

impl Answer {
    /// One line for each thing, or `none`.
    pub fn list(lines: impl Iterator<Item = String>, json: Value, none: &str) -> Self {
        let text = lines.collect::<Vec<_>>().join("\n");
        Self {
            text: if text.is_empty() { none.into() } else { text },
            json,
        }
    }
}

/// What the command works with.
pub struct Desk<'a> {
    pub svc: &'a SessionService,
    pub db: &'a Db,
    pub data_dir: &'a Path,
    /// Where a chat's events go.
    pub sink: &'a (dyn Fn(Uuid) -> EventSink + Send + Sync),
    /// Told which project's chats changed.
    pub changed: &'a (dyn Fn(Uuid) + Send + Sync),
}

/// Any failure, in its own words.
fn told(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// The one of `all` that `is` picks, or why there is none.
fn only<T>(all: Vec<T>, what: &str, name: &str, line: impl Fn(&T) -> String) -> Result<T, String> {
    if all.len() > 1 {
        let lines: Vec<_> = all.iter().map(line).collect();
        return Err(format!(
            "more than one {what} is called {name:?}; use its id:\n{}",
            lines.join("\n")
        ));
    }
    all.into_iter()
        .next()
        .ok_or_else(|| format!("no {what} called {name:?}"))
}

impl Desk<'_> {
    /// Does what `command` asks. `Tasks` and `RunAutomation` need the app and are done there.
    pub async fn run(&self, caller: &Caller, command: Command) -> Result<Answer, String> {
        match command {
            Command::Status => Ok(Answer {
                text: format!("NexumAI Studio {} is open", env!("CARGO_PKG_VERSION")),
                json: json!({"version": env!("CARGO_PKG_VERSION"), "chat": caller.chat}),
            }),
            Command::Projects => {
                let all = projects::list(self.db).map_err(told)?;
                let line = |p: &Project| {
                    let path = p.path.as_ref().map(|p| p.display().to_string());
                    format!("{}  {}", p.name, path.unwrap_or_default())
                };
                Ok(Answer::list(
                    all.iter().map(line),
                    json!(all),
                    "No projects",
                ))
            }
            Command::Worktrees { project } => {
                let mut all = self.chats(caller, project.as_deref())?;
                all.retain(|s| s.worktree_path.is_some());
                Ok(self.listed(&all, "No worktrees"))
            }
            Command::Chats { project } => {
                let all = self.chats(caller, project.as_deref())?;
                Ok(self.listed(&all, "No chats"))
            }
            Command::Create(new) => self.create(caller, new, None).await,
            Command::StartWorker(new) => self.start_worker(caller, new).await,
            Command::Workers => {
                let all = crew::chats(self.db, self.own(caller)?.id).map_err(told)?;
                Ok(self.listed(&all, "No workers"))
            }
            Command::Read { chat } => self.read(&self.chat(&chat)?),
            Command::Send { chat, text } => {
                let chat = self.chat(&chat)?;
                if Some(chat.id) == caller.chat {
                    return Err("that is the chat you are in".into());
                }
                self.send(chat.id, &text).await?;
                Ok(Answer {
                    text: format!("Sent to {}", chat.title),
                    json: json!({"id": chat.id}),
                })
            }
            Command::Wait { chat, secs } => {
                let chat = self.chat(&chat)?;
                if Some(chat.id) == caller.chat {
                    return Err("that is the chat you are in".into());
                }
                self.wait(chat.id, Duration::from_secs(secs)).await
            }
            Command::Automations => {
                let all = automations::list(self.db).map_err(told)?;
                let line = |a: &Automation| {
                    let on = if a.setup.enabled { "on" } else { "off" };
                    format!("{}  {on}", a.setup.name)
                };
                let lines = all.iter().map(line);
                Ok(Answer::list(lines, json!(all), "No automations"))
            }
            Command::Show
            | Command::Link { .. }
            | Command::Tasks { .. }
            | Command::RunAutomation { .. } => Err("only the app can do that".into()),
        }
    }

    /// The project called `name`; else the caller's chat's, else the one its folder is in.
    pub fn project(&self, caller: &Caller, name: Option<&str>) -> Result<Project, String> {
        let all = projects::list(self.db).map_err(told)?;
        if let Some(name) = name {
            let is = |p: &Project| p.name.eq_ignore_ascii_case(name) || p.id.to_string() == name;
            let found = all.into_iter().filter(is).collect();
            return only(found, "project", name, |p| format!("{}  {}", p.id, p.name));
        }
        if let Some(chat) = caller.chat
            && let Some(chat) = sessions::get(self.db, chat).map_err(told)?
            && let Some(p) = all.iter().find(|p| p.id == chat.project_id)
        {
            return Ok(p.clone());
        }
        // A worktree is outside its project's folder, so the chats' folders count too.
        let mut best: Option<(usize, &Project)> = None;
        for p in &all {
            let chats = sessions::list(self.db, p.id).map_err(told)?;
            let folders = chats.iter().filter_map(|s| s.worktree_path.as_ref());
            for folder in folders.chain(&p.path) {
                let depth = folder.components().count();
                if is_in(&caller.cwd, folder) && best.is_none_or(|(d, _)| depth > d) {
                    best = Some((depth, p));
                }
            }
        }
        best.map(|(_, p)| p.clone())
            .ok_or_else(|| "this folder is in no project; use --project".into())
    }

    /// The automation called `name`.
    pub fn automation(&self, name: &str) -> Result<Automation, String> {
        let mut all = automations::list(self.db).map_err(told)?;
        all.retain(|a| a.setup.name.eq_ignore_ascii_case(name) || a.id.to_string() == name);
        only(all, "automation", name, |a| {
            format!("{}  {}", a.id, a.setup.name)
        })
    }

    /// The project's chats, the archived ones left out.
    fn chats(&self, caller: &Caller, project: Option<&str>) -> Result<Vec<Session>, String> {
        let project = self.project(caller, project)?;
        let mut all = sessions::list(self.db, project.id).map_err(told)?;
        all.retain(|s| s.archived_at.is_none());
        Ok(all)
    }

    /// The chat with this title, branch or id, in any project.
    fn chat(&self, name: &str) -> Result<Session, String> {
        let mut found = Vec::new();
        for p in projects::list(self.db).map_err(told)? {
            found.extend(sessions::list(self.db, p.id).map_err(told)?);
        }
        found.retain(|s| {
            let branch = s.branch.as_deref();
            s.id.to_string() == name
                || s.archived_at.is_none()
                    && (s.title.eq_ignore_ascii_case(name)
                        || branch == Some(name)
                        || branch.and_then(|b| b.strip_prefix("nexum/")) == Some(name))
        });
        let chat = only(found, "chat", name, |s| format!("{}  {}", s.id, s.title))?;
        if chat.origin_device.is_some() {
            return Err(format!("{:?} is on another computer", chat.title));
        }
        Ok(chat)
    }

    /// What a chat is doing, in one word.
    fn doing(&self, s: &Session) -> &'static str {
        match s.status {
            _ if self.svc.waiting(s.id) => "asks",
            SessionStatus::Running => "working",
            SessionStatus::Error => "failed",
            SessionStatus::Idle | SessionStatus::Stopped => "done",
        }
    }

    /// A chat for programs.
    fn json(&self, s: &Session) -> Value {
        json!({
            "id": s.id, "title": s.title, "agent": s.client, "state": self.doing(s),
            "branch": s.branch, "path": s.worktree_path, "projectId": s.project_id,
            "link": s.link,
        })
    }

    fn listed(&self, all: &[Session], none: &str) -> Answer {
        let line = |s: &Session| {
            let agent = enum_text(&s.client);
            let branch = s.branch.as_deref().unwrap_or("-");
            format!("{}  {agent}  {}  {branch}", s.title, self.doing(s))
        };
        let json = all.iter().map(|s| self.json(s)).collect();
        Answer::list(all.iter().map(line), json, none)
    }

    /// The account a new chat uses: the caller's own when the agent is its, else the one that
    /// agent's newest chat used, else its first.
    fn account(&self, caller: &Caller, agent: Option<&str>) -> Result<Account, String> {
        let all = accounts::list(self.db).map_err(told)?;
        let mine = caller
            .chat
            .and_then(|c| sessions::get(self.db, c).ok().flatten());
        let client = match agent {
            Some(name) => client(name).ok_or_else(|| format!("no agent called {name:?}"))?,
            None => {
                let first = mine.as_ref().map(|m| m.client);
                first
                    .or_else(|| all.first().map(|a| a.client))
                    .ok_or("add an account in NexumAI Studio first")?
            }
        };
        let mut last = mine.filter(|m| m.client == client);
        if last.is_none() {
            for p in projects::list(self.db).map_err(told)? {
                let chats = sessions::list(self.db, p.id).map_err(told)?;
                last = chats
                    .into_iter()
                    .chain(last)
                    .filter(|s| s.client == client)
                    .max_by_key(|s| s.created_at);
            }
        }
        let used = last.and_then(|s| all.iter().find(|a| a.id == s.account_id));
        used.or_else(|| all.iter().find(|a| a.client == client))
            .cloned()
            .ok_or_else(|| "that agent has no account in NexumAI Studio".into())
    }

    /// The chat the command runs in.
    fn own(&self, caller: &Caller) -> Result<Session, String> {
        let chat = caller.chat.map(|id| sessions::get(self.db, id));
        let chat = chat.transpose().map_err(told)?.flatten();
        chat.ok_or_else(|| "this works only inside a chat of NexumAI Studio".into())
    }

    /// Starts a worker of the calling chat, from the last commit of its branch.
    async fn start_worker(&self, caller: &Caller, mut new: Create) -> Result<Answer, String> {
        let own = self.own(caller)?;
        if let Some(Some(_)) = crew::place(self.db, own.id).map_err(told)? {
            return Err("a worker can't have workers of its own".into());
        }
        let now = crew::chats(self.db, own.id).map_err(told)?;
        if now.len() >= crew::MAX_WORKERS {
            return Err(format!(
                "there are {} workers already; ask the user to archive one",
                now.len()
            ));
        }
        if now
            .iter()
            .any(|s| s.title.eq_ignore_ascii_case(new.name.trim()))
        {
            return Err(format!("there is a worker called {:?} already", new.name));
        }
        new.base = own.branch.as_ref().map(|b| format!("refs/heads/{b}"));
        crew::join(self.db, own.id, None).map_err(told)?;
        self.create(caller, new, Some(own.id)).await
    }

    /// Makes a worktree with its chat, sets it up as the project says, and starts the agent,
    /// as a worker of `coordinator` if given.
    async fn create(
        &self,
        caller: &Caller,
        new: Create,
        coordinator: Option<Uuid>,
    ) -> Result<Answer, String> {
        if new.name.trim().is_empty() {
            return Err("the name is empty".into());
        }
        let project = self.project(caller, new.project.as_deref())?;
        let account = self.account(caller, new.agent.as_deref())?;
        // Nested under the chat that asked for it, when both are in the same project.
        let parent = match caller.chat {
            Some(id) => sessions::get(self.db, id).map_err(told)?,
            None => None,
        };
        let parent = parent.filter(|p| p.project_id == project.id);
        let setup = NewSession {
            project_id: project.id,
            account_id: account.id,
            client: account.client,
            title: new.name.trim().into(),
            model: new.model,
            worktree_path: None,
            branch: None,
            base: new.base,
            repos: Vec::new(),
            link: new.link,
            nest_parent_id: parent.map(|p| p.id),
            effort: new.effort,
            // Never more than a new chat has, whoever asks.
            permission_mode: None,
            use_worktree: true,
            host: None,
            parent_session_id: None,
        };
        let chat = self.svc.create(setup, self.data_dir).await;
        let chat = chat.map_err(told)?;
        if coordinator.is_some() {
            // Before its first message, which its brief goes with.
            crew::join(self.db, chat.id, coordinator).map_err(told)?;
        }
        (self.changed)(project.id);
        // The agent may do without the setup, and sees what is missing better than Nexum does.
        let setup = crate::automations::runner::set_up(self.db, chat.id).await;
        if let Some(prompt) = &new.prompt {
            self.send(chat.id, prompt).await?;
        }
        let place = chat.worktree_path.as_ref().map(|p| p.display().to_string());
        let mut text = format!("Created {}  {}", chat.title, place.unwrap_or_default());
        if let Err(why) = &setup {
            text.push_str(&format!("\nThe project's setup script failed: {why}"));
        }
        let mut json = self.json(&chat);
        json["setupError"] = json!(setup.err());
        Ok(Answer { text, json })
    }

    /// Sends `text` to a chat, starting its agent if needed.
    async fn send(&self, id: Uuid, text: &str) -> Result<(), String> {
        let sent = self.svc.send(id, text, (self.sink)(id)).await;
        if let Some(chat) = sessions::get(self.db, id).map_err(told)? {
            (self.changed)(chat.project_id);
        }
        sent.map_err(told)
    }

    /// A chat's last reply and what it is doing.
    fn read(&self, chat: &Session) -> Result<Answer, String> {
        let reply = messages::turn_reply(self.db, chat.id).map_err(told)?;
        let state = self.doing(chat);
        let mut json = self.json(chat);
        json["reply"] = json!(reply);
        Ok(Answer {
            text: match reply.trim() {
                "" => format!("[{state}]"),
                reply => format!("[{state}]\n{reply}"),
            },
            json,
        })
    }

    /// Waits until a chat stops working or asks something, and gives its last reply.
    async fn wait(&self, id: Uuid, limit: Duration) -> Result<Answer, String> {
        let start = std::time::Instant::now();
        loop {
            let chat = sessions::get(self.db, id).map_err(told)?;
            let chat = chat.ok_or("the chat was deleted")?;
            if self.doing(&chat) != "working" {
                return self.read(&chat);
            }
            if start.elapsed() >= limit {
                return Err(format!("{:?} is still working", chat.title));
            }
            tokio::time::sleep(LOOK).await;
        }
    }
}

/// Whether `path` is `folder` or inside it, however each is written.
fn is_in(path: &Path, folder: &Path) -> bool {
    // As it is when it can't be read.
    let real = |p: &Path| std::fs::canonicalize(p).unwrap_or_else(|_| p.into());
    real(path).starts_with(real(folder))
}

/// The agent called `name`: as Nexum writes it or as its own command.
fn client(name: &str) -> Option<ClientKind> {
    let name = name.to_lowercase().replace('-', "_");
    let known = serde_json::from_value(Value::String(name.clone())).ok();
    known.or_else(|| {
        crate::adapters::agents::AGENTS
            .iter()
            .find(|a| a.binary == name)
            .map(|a| a.client)
    })
}
