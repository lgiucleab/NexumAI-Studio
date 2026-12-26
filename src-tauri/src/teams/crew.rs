//! A coordinator and its workers (Phase 4 §6.7.4): one chat splits a goal into tasks and starts
//! a worker for each with the `nexum` command, every worker a chat of its own in its own
//! worktree. Nexum carries the reports: when a worker's turn ends, its reply goes to the
//! coordinator as a message, so the coordinator never has to wait or look. A worker asks by
//! ending its reply with a line that starts with `QUESTION:`, which needs nothing of its CLI.
//! What asks for a permission is answered by the user alone. After Orca's orchestration.

use crate::accounts;
use crate::sessions::service::{EventSink, ServiceError, SessionService};
use crate::sessions::{self, NewSession, Session, SessionStatus, messages};
use crate::ssh::place;
use crate::storage::{Db, StorageError, enum_text, uuid_from};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::path::Path;
use uuid::Uuid;

/// Most workers a coordinator has at once; archived ones don't count.
pub const MAX_WORKERS: usize = 8;
/// Most reports a worker sends by itself, so two agents can't answer each other for ever.
pub const MAX_REPORTS: u32 = 10;
/// The longest a reply may be in a report, in characters.
const LONGEST: usize = 8_000;
/// How a worker's last line starts when it asks.
const QUESTION: &str = "QUESTION:";

/// What New team submits for a coordinator.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(deny_unknown_fields)] // A command input: a wrong key fails instead of being dropped.
pub struct NewCoordinator {
    pub project_id: Uuid,
    pub account_id: Uuid,
    pub name: String,
    /// What it should get done: its first message.
    pub goal: String,
    pub permission_mode: Option<String>,
}

/// What a worker is doing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum WorkerState {
    Working,
    /// A question for the coordinator, or a permission for the user.
    Asks,
    Done,
    Failed,
}

/// A worker, as its coordinator's chat shows it.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Worker {
    pub session_id: Uuid,
    pub state: WorkerState,
    /// What it asks the coordinator; None = nothing, or it asks the user for a permission.
    pub question: Option<String>,
}

/// Makes a coordinator in a worktree of its own and sends it the goal.
pub async fn create(
    svc: &SessionService,
    db: &Db,
    data_dir: &Path,
    sink: &(impl Fn(Uuid) -> EventSink + ?Sized),
    new: NewCoordinator,
) -> Result<Session, super::service::TeamError> {
    let account = accounts::get(db, new.account_id)?;
    let (Some(account), false, false) = (
        account,
        new.name.trim().is_empty(),
        new.goal.trim().is_empty(),
    ) else {
        return Err(super::service::TeamError::Invalid);
    };
    let setup = NewSession {
        project_id: new.project_id,
        account_id: account.id,
        client: account.client,
        title: new.name.trim().into(),
        model: None,
        worktree_path: None,
        branch: None,
        base: None,
        repos: Vec::new(),
        link: None,
        nest_parent_id: None,
        effort: None,
        permission_mode: new.permission_mode,
        use_worktree: true,
        host: None,
        parent_session_id: None,
    };
    let chat = svc.create(setup, data_dir).await?;
    join(db, chat.id, None)?;
    // From here on the chat is there: a send that fails shows in it, as in any chat.
    let _ = svc.send(chat.id, new.goal.trim(), sink(chat.id)).await;
    Ok(chat)
}

/// Makes `chat` a worker of `coordinator`, or with None a coordinator.
pub fn join(db: &Db, chat: Uuid, coordinator: Option<Uuid>) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "INSERT OR IGNORE INTO crew (session_id, coordinator_id) VALUES (?1, ?2)",
            params![chat.to_string(), coordinator.map(|id| id.to_string())],
        )
        .map(|_| ())
    })
}

/// `chat`'s place in a crew: None = it is in none; `Some(None)` = it coordinates one.
pub fn place(db: &Db, chat: Uuid) -> Result<Option<Option<Uuid>>, StorageError> {
    db.with(|c| {
        c.query_row(
            "SELECT coordinator_id FROM crew WHERE session_id = ?1",
            [chat.to_string()],
            |r| {
                let id: Option<String> = r.get(0)?;
                id.map(|id| uuid_from(&id)).transpose()
            },
        )
        .optional()
    })
}

/// The chats that work for `coordinator`, oldest first, the archived ones left out.
pub fn chats(db: &Db, coordinator: Uuid) -> Result<Vec<Session>, StorageError> {
    let ids = db.with(|c| {
        let mut st = c.prepare("SELECT session_id FROM crew WHERE coordinator_id = ?1")?;
        let ids = st.query_map([coordinator.to_string()], |r| {
            uuid_from(&r.get::<_, String>(0)?)
        })?;
        ids.collect::<rusqlite::Result<Vec<_>>>()
    })?;
    let mut all = Vec::new();
    for id in ids {
        all.extend(sessions::get(db, id)?.filter(|s| s.archived_at.is_none()));
    }
    all.sort_by_key(|s| (s.created_at, s.id));
    Ok(all)
}

/// The workers of `coordinator` and what each is doing.
pub fn list(svc: &SessionService, db: &Db, coordinator: Uuid) -> Result<Vec<Worker>, StorageError> {
    chats(db, coordinator)?
        .iter()
        .map(|s| look(svc, db, s))
        .collect()
}

/// What the worker `s` is doing now.
pub fn look(svc: &SessionService, db: &Db, s: &Session) -> Result<Worker, StorageError> {
    let mut question = None;
    let state = match s.status {
        _ if svc.waiting(s.id) => WorkerState::Asks,
        SessionStatus::Running => WorkerState::Working,
        SessionStatus::Error => WorkerState::Failed,
        _ if messages::turn_trouble(db, s.id)?.is_some() => WorkerState::Failed,
        SessionStatus::Idle | SessionStatus::Stopped => {
            question = asked(&messages::turn_reply(db, s.id)?);
            match question {
                Some(_) => WorkerState::Asks,
                None => WorkerState::Done,
            }
        }
    };
    Ok(Worker {
        session_id: s.id,
        state,
        question,
    })
}

/// The question a reply ends with.
fn asked(reply: &str) -> Option<String> {
    let last = reply.trim().lines().last()?;
    // Some agents make the line bold.
    let line = last.trim().trim_matches('*').trim();
    let question = line.strip_prefix(QUESTION)?.trim_matches(['*', ' ']);
    (!question.is_empty()).then(|| question.to_string())
}

/// What goes to the CLI before a coordinator's or a worker's first message; the chat doesn't
/// show it.
pub fn brief(db: &Db, chat: Uuid) -> Result<Option<String>, StorageError> {
    Ok(match place(db, chat)? {
        None => None,
        Some(Some(_)) => Some(WORKER.into()),
        Some(None) => {
            let mut agents: Vec<_> = accounts::list(db)?
                .iter()
                .map(|a| enum_text(&a.client))
                .collect();
            agents.sort();
            agents.dedup();
            Some(COORDINATOR.replace("{agents}", &agents.join(", ")))
        }
    })
}

/// What a coordinator hears of a worker whose account is used up.
const LIMIT: &str = "stopped at its account's usage limit; NexumAI Studio may go on with it on another account, so don't give its task away without asking the user";

/// A coordinator's brief.
const COORDINATOR: &str = r#"You are the coordinator of a team in NexumAI Studio. Split the goal below into tasks that touch different files, give each to a worker, check what comes back and merge it. Don't do the tasks yourself.

Each worker is another agent in its own git worktree, on its own branch, which starts from the last commit of yours. It sees nothing of this chat, so its task must say everything it needs. Use the `nexum` command:

  nexum worker start --name NAME [--agent AGENT] [--model MODEL] "the task"
  nexum worker list
  nexum chat read NAME
  nexum chat send NAME "text"     answers a worker, or gives it more to do

Agents on this computer: {agents}. Without --agent a worker uses the same one as you. At most 8 workers at a time.

After starting workers, end your turn. Don't wait for them or look again and again: each one's report comes to you as a message. When a report is good, look at the worker's changes (`git diff HEAD...BRANCH`) and merge its branch into yours with `git merge`. Never push. Tell the user when the goal is reached, or when you need a decision only they can make.

The goal:"#;

/// A worker's brief.
const WORKER: &str = r#"You are a worker of a team in NexumAI Studio. Another agent, the coordinator, gives you the task below. You are in a git worktree of your own, on your own branch. Do this task and nothing else. When it is finished, commit your work on this branch; don't push or merge.

End with a short report: what you changed, what you tested, and what is left. If you need a decision to go on, stop and make the last line of your reply `QUESTION: ` and the question; the answer comes as the next message.

The task:"#;

/// A worker's turn ended: tells its coordinator the reply, once for each turn, now or when that
/// can hear it. Returns whether there was one to tell. A worker that was stopped (by the user, or
/// as the app closes) tells nothing.
pub async fn report(
    svc: &SessionService,
    db: &Db,
    sink: &(impl Fn(Uuid) -> EventSink + ?Sized),
    chat: Uuid,
) -> Result<bool, ServiceError> {
    let Some(Some(coordinator)) = place(db, chat)? else {
        return Ok(false);
    };
    let s = sessions::get(db, chat)?.ok_or(ServiceError::NotFound(chat))?;
    if s.status == SessionStatus::Stopped {
        return Ok(false);
    }
    let worker = look(svc, db, &s)?;
    let what = match (worker.state, &worker.question) {
        (WorkerState::Done, _) => "is done".to_string(),
        (WorkerState::Failed, _) => match messages::turn_trouble(db, chat)? {
            Some(messages::Trouble::Limit) => LIMIT.to_string(),
            _ => "stopped with an error".to_string(),
        },
        (WorkerState::Asks, Some(question)) => format!("asks: {question}"),
        // Still at it, or waiting for the user.
        _ => return Ok(false),
    };
    let reply = messages::turn_reply(db, chat)?;
    let branch = s.branch.as_deref().unwrap_or("-");
    let mut text = format!("Worker \"{}\" {what} (branch {branch}).", s.title);
    if !reply.trim().is_empty() {
        text.push_str("\n\n");
        text.extend(reply.trim().chars().take(LONGEST));
    }
    // Counted and kept together, and only while some are left. A CLI that ends after its turn
    // brings nothing new; one that crashed in it has the message it was on.
    let new = db.tx(|c| {
        let count: Option<u32> = c
            .query_row(
                "UPDATE crew SET reports = reports + 1, reported = last.seq
                 FROM (SELECT MAX(seq) AS seq FROM messages WHERE session_id = ?1
                       AND kind IN ('user_message', 'turn_end', 'limit')) AS last
                 WHERE session_id = ?1 AND reports < ?2 AND reported < last.seq
                 RETURNING reports",
                params![chat.to_string(), MAX_REPORTS],
                |r| r.get(0),
            )
            .optional()?;
        let Some(count) = count else { return Ok(false) };
        if count == MAX_REPORTS {
            text.push_str(
                "\n\n(This worker's last report by itself. Ask the user before giving it more.)",
            );
        }
        c.execute(
            "INSERT INTO crew_reports (coordinator_id, text) VALUES (?1, ?2)",
            params![coordinator.to_string(), text],
        )?;
        Ok(true)
    })?;
    if new {
        deliver(svc, db, sink, coordinator).await?;
    }
    Ok(new)
}

/// Sends `coordinator` the reports that wait for it, oldest first; while it is open in the
/// terminal they go on waiting.
pub async fn deliver(
    svc: &SessionService,
    db: &Db,
    sink: &(impl Fn(Uuid) -> EventSink + ?Sized),
    coordinator: Uuid,
) -> Result<(), ServiceError> {
    // One at a time: two would send the same report.
    static SENDING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _one = SENDING.lock().await;
    loop {
        let next: Option<(i64, String)> = db.with(|c| {
            c.query_row(
                "SELECT id, text FROM crew_reports WHERE coordinator_id = ?1 ORDER BY id LIMIT 1",
                [coordinator.to_string()],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
        })?;
        let Some((id, text)) = next else {
            return Ok(());
        };
        let sent = svc.send(coordinator, &text, sink(coordinator)).await;
        if matches!(sent, Err(ServiceError::InCliView(_))) {
            return Ok(());
        }
        // Any other failure shows in its chat, with the report, as for any message.
        db.with(|c| c.execute("DELETE FROM crew_reports WHERE id = ?1", [id]))?;
        sent?;
    }
}

/// The app has taken up again what runs on `host` (None: this computer): sends the coordinators
/// there the reports kept from before.
pub async fn deliver_waiting(
    svc: &SessionService,
    db: &Db,
    sink: &(impl Fn(Uuid) -> EventSink + ?Sized),
    host: Option<Uuid>,
) {
    let waiting: Vec<String> = db
        .with(|c| {
            c.prepare("SELECT DISTINCT coordinator_id FROM crew_reports")?
                .query_map([], |r| r.get(0))?
                .collect()
        })
        .unwrap_or_default();
    for id in waiting.iter().filter_map(|id| uuid_from(id).ok()) {
        let chat = sessions::get(db, id).ok().flatten();
        let dir = chat.and_then(|chat| svc.work_dir(&chat).ok());
        if dir.is_some_and(|dir| place::host(&dir) == host) {
            let _ = deliver(svc, db, sink, id).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_question_is_the_last_line_only() {
        assert_eq!(
            asked("Done.\nQUESTION: a or b?\n\n").as_deref(),
            Some("a or b?")
        );
        assert_eq!(asked("**QUESTION:** a or b?").as_deref(), Some("a or b?"));
        assert_eq!(asked("QUESTION: old\nAnswered it myself."), None);
        assert_eq!(asked("QUESTION:"), None);
        assert_eq!(asked(""), None);
    }
}
