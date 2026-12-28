//! "Rewind to here" (Phase 4 §6.2.3): takes a chat, and on request its files, back to just before
//! one of its messages. Claude and Codex go on from a copy of their own conversation that ends
//! there; the others start a new one with the chat so far as text. Undo works until the next
//! message is sent.

use super::service::{ServiceError, SessionService};
use super::{Local, Session, SessionStatus, messages};
use crate::events::AgentEvent;
use crate::git::{GitError, snapshot};
use crate::sessions;
use crate::storage::{Db, StorageError};
use crate::sync::outbox::{self, RecordKind};
use rusqlite::{OptionalExtension, params};
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::Path;
use std::path::PathBuf;
use uuid::Uuid;

/// Each folder's snapshot (its git tree).
type Trees = BTreeMap<PathBuf, String>;

/// Why a chat's files can't go back with it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum FilesKept {
    /// The folder is not a git repository.
    NotGit,
    /// Another chat is working in the folder.
    Busy,
    /// No snapshot was made for this message, or git has cleared it away.
    NoSnapshot,
}

/// What rewinding to a message would do to the files.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RewindCheck {
    /// How many files would change; None when they can't go back.
    pub files: Option<u32>,
    pub kept: Option<FilesKept>,
}

/// What is known about the moment before a message.
pub(super) struct Point {
    trees: Option<Trees>,
    pub(super) cli_session_id: Option<String>,
    pub(super) cli_point: Option<String>,
}

/// A removed message: seq, role, kind, payload, time.
type Row = (i64, String, String, String, i64);

/// A removed row of `rewind_points`: seq, trees, CLI conversation, place in it.
type PointRow = (i64, Option<String>, Option<String>, Option<String>);

/// What Undo brings back.
pub(super) struct Undo {
    rows: Vec<Row>,
    points: Vec<PointRow>,
    cli_session_id: Option<String>,
    fork_from: Option<String>,
    local: Vec<(Local, Option<String>)>,
    /// The files as they were; empty when they were left alone.
    trees: Trees,
}

/// Starts the first message of a new conversation in a chat that has messages: after a rewind the
/// CLI could not follow, or with another agent or project.
const RECAP_PREFIX: &str = "This conversation goes on from an earlier one. What was said so far, as the user and the agent wrote it (tool calls are only named):";

/// Starts a side chat whose CLI has no copy of the main chat.
const SIDE_PREFIX: &str = "This is a side question about another conversation. What was said there so far, as the user and the agent wrote it (tool calls are only named):";

/// Starts the summary a new agent gets when the chat is too long to be told as a whole.
pub(super) const SUMMARY_PREFIX: &str =
    "This conversation began with another agent. A summary of it:";

/// Between that history and the user's new message.
const RECAP_THEN: &str = "The user's new message:";

/// `text` after the chat's history so far (the last stored message is `text` itself), or, in a
/// side chat, after its main chat's.
pub(super) fn recap(db: &Db, session_id: Uuid, text: &str) -> Result<String, StorageError> {
    let kept = sessions::local(db, session_id, Local::Recap)?;
    // A chat too long to be told as a whole was summed up instead (`restart`).
    // shortcut: a message whose start failed is not told again; tell it too if that turns out to matter.
    if let Some(summary) = kept.as_deref().filter(|v| v.starts_with(SUMMARY_PREFIX)) {
        return Ok(format!("{summary}\n\n{RECAP_THEN}\n\n{text}"));
    }
    let main = kept.and_then(|v| v.parse().ok());
    let mut history = messages::list(db, main.unwrap_or(session_id))?;
    if main.is_none()
        && let Some(last) = history
            .iter()
            .rposition(|m| matches!(m.event, AgentEvent::UserMessage { .. }))
    {
        history.truncate(last);
    }
    let history = super::service::history_text(&history);
    let prefix = if main.is_some() {
        SIDE_PREFIX
    } else {
        RECAP_PREFIX
    };
    Ok(if history.is_empty() {
        text.to_string()
    } else {
        format!("{prefix}\n\n{history}\n\n{RECAP_THEN}\n\n{text}")
    })
}

/// The seq of the chat's message number `index` (counting sent messages from 0). `text` must be
/// its text: the chat on screen may have missed a change.
pub(super) fn find(
    db: &Db,
    session_id: Uuid,
    index: usize,
    text: &str,
) -> Result<i64, ServiceError> {
    messages::list(db, session_id)?
        .iter()
        .filter_map(|m| match &m.event {
            AgentEvent::UserMessage { text, .. } => Some((m.seq, text)),
            _ => None,
        })
        .nth(index)
        .filter(|(_, t)| *t == text)
        .map(|(seq, _)| seq)
        .ok_or(ServiceError::Changed)
}

/// What was kept for a message.
pub(super) fn point(db: &Db, session_id: Uuid, seq: i64) -> Result<Point, StorageError> {
    let found = db.with(|c| {
        c.query_row(
            "SELECT trees, cli_session_id, cli_point FROM rewind_points WHERE session_id = ?1 AND seq = ?2",
            params![session_id.to_string(), seq],
            |r| {
                let trees: Option<String> = r.get(0)?;
                Ok(Point {
                    trees: trees.and_then(|t| serde_json::from_str(&t).ok()),
                    cli_session_id: r.get(1)?,
                    cli_point: r.get(2)?,
                })
            },
        )
        .optional()
    })?;
    Ok(found.unwrap_or(Point {
        trees: None,
        cli_session_id: None,
        cli_point: None,
    }))
}

impl SessionService {
    /// The snapshot of the chat's folder `dir` from before its last message, to compare with.
    pub async fn last_reply(&self, session_id: Uuid, dir: &Path) -> Result<String, ServiceError> {
        let seq = self.db.with(|c| {
            c.query_row(
                "SELECT MAX(seq) FROM rewind_points WHERE session_id = ?1",
                params![session_id.to_string()],
                |r| r.get::<_, Option<i64>>(0),
            )
        })?;
        let trees = match seq {
            Some(seq) => point(&self.db, session_id, seq)?.trees,
            None => None,
        };
        let tree = trees.and_then(|t| t.get(dir).cloned());
        match tree {
            // git clears old ones away.
            Some(tree) => crate::git::compare::tree(dir, &tree).await,
            None => None,
        }
        .ok_or(ServiceError::NoSnapshot)
    }

    /// Keeps what a rewind to message `seq` needs, before the CLI gets it. `mid_turn`: the CLI's
    /// conversation has no end to go back to. Files that can't be kept never stop the message.
    pub(super) async fn keep_point(&self, session: &Session, seq: i64, mid_turn: bool) {
        self.rewound.lock().unwrap().remove(&session.id);
        let mut trees = Trees::new();
        for dir in self.change_dirs(session, None).unwrap_or_default() {
            match snapshot::take(&dir).await {
                Ok(tree) => trees.insert(dir, tree),
                // All of the chat's folders or none: a rewind of some would be half done.
                Err(_) => {
                    trees.clear();
                    break;
                }
            };
        }
        let trees = (!trees.is_empty()).then(|| serde_json::to_string(&trees).unwrap_or_default());
        let at = match sessions::local(&self.db, session.id, Local::CliPoint) {
            Ok(at) if !mid_turn => at,
            _ => None,
        };
        let _ = self.db.with(|c| {
            c.execute(
                "INSERT OR REPLACE INTO rewind_points (session_id, seq, trees, cli_session_id, cli_point)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![session.id.to_string(), seq, trees, session.cli_session_id, at],
            )
        });
        // Until this turn ends, the conversation stands nowhere a copy could end.
        let _ = sessions::set_local(&self.db, session.id, Local::CliPoint, None);
    }

    /// Whether another chat is working in one of this chat's folders.
    fn folder_busy(&self, session: &Session) -> Result<bool, ServiceError> {
        self.others_in(&self.work_dir(session)?, Some(session.id))
    }

    /// Whether any chat is working in folder `dir`.
    pub fn busy_in(&self, dir: &Path) -> Result<bool, ServiceError> {
        self.others_in(dir, None)
    }

    /// Whether a chat other than `except` is working in folder `dir`.
    fn others_in(&self, dir: &Path, except: Option<Uuid>) -> Result<bool, ServiceError> {
        for project in crate::projects::list(&self.db)? {
            for other in sessions::list(&self.db, project.id)? {
                let working = other.status == SessionStatus::Running
                    || self.in_cli.lock().unwrap().contains_key(&other.id);
                if Some(other.id) != except
                    && working
                    && self.work_dir(&other).is_ok_and(|d| d == dir)
                {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    /// The chat, when it can go back: not mid-turn and not open in its CLI.
    fn rewindable(&self, session_id: Uuid) -> Result<Session, ServiceError> {
        let session =
            sessions::get(&self.db, session_id)?.ok_or(ServiceError::NotFound(session_id))?;
        if self.in_cli.lock().unwrap().contains_key(&session_id) {
            return Err(ServiceError::InCliView(session_id));
        }
        if session.status == SessionStatus::Running {
            return Err(ServiceError::Working);
        }
        Ok(session)
    }

    /// What rewinding to the chat's message number `index` would do to its files.
    pub async fn rewind_check(
        &self,
        session_id: Uuid,
        index: usize,
        text: &str,
    ) -> Result<RewindCheck, ServiceError> {
        let session = self.rewindable(session_id)?;
        let seq = find(&self.db, session_id, index, text)?;
        let kept = |kept| {
            Ok(RewindCheck {
                files: None,
                kept: Some(kept),
            })
        };
        let Some(trees) = point(&self.db, session_id, seq)?.trees else {
            for dir in self.change_dirs(&session, None)? {
                if !crate::git::is_repo(&dir).await? {
                    return kept(FilesKept::NotGit);
                }
            }
            return kept(FilesKept::NoSnapshot);
        };
        if self.folder_busy(&session)? {
            return kept(FilesKept::Busy);
        }
        let mut files = 0;
        for (dir, tree) in &trees {
            match snapshot::count(dir, tree).await {
                Ok(n) => files += n,
                Err(_) => return kept(FilesKept::NoSnapshot),
            }
        }
        Ok(RewindCheck {
            files: Some(files),
            kept: None,
        })
    }

    /// Takes the chat back to just before its message number `index`, with its files when
    /// `files`. Returns the message's own attachments, for the composer. The files go first: if
    /// they can't, nothing changes.
    pub async fn rewind(
        &self,
        session_id: Uuid,
        index: usize,
        text: &str,
        files: bool,
    ) -> Result<Vec<PathBuf>, ServiceError> {
        let session = self.rewindable(session_id)?;
        let seq = find(&self.db, session_id, index, text)?;
        let to = point(&self.db, session_id, seq)?;
        // The CLI still holds the later turns: the next message starts it again.
        self.stop_fully(session_id).await?;
        let mut trees = Trees::new();
        if files {
            if self.folder_busy(&session)? {
                return Err(ServiceError::Working);
            }
            let targets = to.trees.ok_or(ServiceError::FilesKept(GitError::NotRepo))?;
            self.restore(&targets, &mut trees).await?;
        }
        let mut undo = Undo {
            rows: Vec::new(),
            points: Vec::new(),
            fork_from: sessions::fork_from(&self.db, session_id)?,
            cli_session_id: session.cli_session_id,
            local: Vec::new(),
            trees,
        };
        for what in [Local::CliPoint, Local::ForkAt, Local::Recap] {
            undo.local
                .push((what, sessions::local(&self.db, session_id, what)?));
        }
        let attachments = remove_from(&self.db, session_id, seq, &mut undo)?;
        // The conversation goes on from a copy that ends where the CLI stood then; without one,
        // from the chat's history as text (nothing when this was the first message).
        let from = to.cli_session_id.filter(|_| to.cli_point.is_some());
        sessions::set_cli_session_id(&self.db, session_id, None)?;
        sessions::set_fork_from(&self.db, session_id, from.as_deref())?;
        sessions::set_local(&self.db, session_id, Local::ForkAt, to.cli_point.as_deref())?;
        sessions::set_local(&self.db, session_id, Local::CliPoint, None)?;
        let recap = from.is_none().then_some("1");
        sessions::set_local(&self.db, session_id, Local::Recap, recap)?;
        self.rewound.lock().unwrap().insert(session_id, undo);
        Ok(attachments)
    }

    /// Puts each folder back as in `targets`, keeping how it was in `was`. If one fails, those
    /// already done are put back again.
    async fn restore(&self, targets: &Trees, was: &mut Trees) -> Result<(), ServiceError> {
        for (dir, tree) in targets {
            match snapshot::restore(dir, tree).await {
                Ok(before) => was.insert(dir.clone(), before),
                Err(e) => {
                    for (dir, before) in was.iter() {
                        let _ = snapshot::restore(dir, before).await;
                    }
                    return Err(ServiceError::FilesKept(e));
                }
            };
        }
        Ok(())
    }

    /// Undoes the chat's last rewind: its messages, its conversation and its files. Nothing can
    /// be undone once another message was sent.
    pub async fn rewind_undo(&self, session_id: Uuid) -> Result<(), ServiceError> {
        self.rewindable(session_id)?;
        let taken = self.rewound.lock().unwrap().remove(&session_id);
        let undo = taken.ok_or(ServiceError::Changed)?;
        if let Err(e) = self.restore(&undo.trees, &mut Trees::new()).await {
            self.rewound.lock().unwrap().insert(session_id, undo);
            return Err(e);
        }
        put_back(&self.db, session_id, &undo)?;
        sessions::set_cli_session_id(&self.db, session_id, undo.cli_session_id.as_deref())?;
        sessions::set_fork_from(&self.db, session_id, undo.fork_from.as_deref())?;
        for (what, value) in &undo.local {
            sessions::set_local(&self.db, session_id, *what, value.as_deref())?;
        }
        Ok(())
    }
}

/// Removes the chat's messages from `seq` on, keeping them in `undo`. Returns the files the
/// first of them was sent with.
fn remove_from(
    db: &Db,
    session_id: Uuid,
    seq: i64,
    undo: &mut Undo,
) -> Result<Vec<PathBuf>, StorageError> {
    let id = session_id.to_string();
    let attachments = messages::list(db, session_id)?
        .into_iter()
        .find(|m| m.seq == seq)
        .map(|m| match m.event {
            AgentEvent::UserMessage { attachments, .. } => {
                attachments.into_iter().filter_map(|a| a.path).collect()
            }
            _ => Vec::new(),
        });
    db.tx(|c| {
        let mut ids: Vec<Uuid> = Vec::new();
        let mut st = c.prepare(
            "SELECT seq, role, kind, payload_json, created_at, id FROM messages
             WHERE session_id = ?1 AND seq >= ?2 ORDER BY seq",
        )?;
        let mut rows = st.query(params![id, seq])?;
        while let Some(r) = rows.next()? {
            ids.push(crate::storage::uuid_from(&r.get::<_, String>(5)?)?);
            undo.rows
                .push((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?));
        }
        undo.points = c
            .prepare(
                "SELECT seq, trees, cli_session_id, cli_point FROM rewind_points
                 WHERE session_id = ?1 AND seq >= ?2",
            )?
            .query_map(params![id, seq], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
            })?
            .collect::<rusqlite::Result<_>>()?;
        c.execute(
            "UPDATE sessions SET last_seq = (SELECT MAX(seq) FROM messages WHERE session_id = ?1)
             WHERE id = ?1",
            [&id],
        )?;
        for message in ids {
            outbox::enqueue(c, message, RecordKind::Message, true)?;
        }
        for table in ["messages", "rewind_points"] {
            c.execute(
                &format!("DELETE FROM {table} WHERE session_id = ?1 AND seq >= ?2"),
                params![id, seq],
            )?;
        }
        Ok(())
    })?;
    Ok(attachments.unwrap_or_default())
}

/// Adds the removed messages again. As new records with new numbers: the old ones are deleted on
/// the user's other devices, for good.
fn put_back(db: &Db, session_id: Uuid, undo: &Undo) -> Result<(), StorageError> {
    let id = session_id.to_string();
    let Some(first) = undo.rows.first().map(|r| r.0) else {
        return Ok(());
    };
    db.tx(|c| {
        let last: i64 = c.query_row(
            "SELECT MAX(COALESCE(last_seq, 0),
                 COALESCE((SELECT MAX(seq) FROM messages WHERE session_id = ?1), 0))
             FROM sessions WHERE id = ?1",
            [&id],
            |r| r.get(0),
        )?;
        let seq = |old: i64| old - first + last + 1;
        for (old, role, kind, payload, at) in &undo.rows {
            let message = Uuid::now_v7();
            c.execute(
                "INSERT INTO messages (id, session_id, seq, role, kind, payload_json, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![message.to_string(), id, seq(*old), role, kind, payload, at],
            )?;
            outbox::enqueue(c, message, RecordKind::Message, false)?;
        }
        for (old, trees, cli, at) in &undo.points {
            c.execute(
                "INSERT INTO rewind_points (session_id, seq, trees, cli_session_id, cli_point)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![id, seq(*old), trees, cli, at],
            )?;
        }
        Ok(())
    })
}
