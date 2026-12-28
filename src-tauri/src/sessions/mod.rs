//! Sessions: one conversation with one CLI, account and project. This module
//! is the stored record; `service` runs the live CLI process behind it.

pub mod edits;
pub mod followups;
pub mod fork;
pub mod import;
pub mod limits;
pub mod messages;
pub mod restart;
pub mod rewind;
pub mod rules;
pub mod sections;
pub mod service;
mod talk;

use crate::adapters::ClientKind;
use crate::projects::repos::RepoPick;
use crate::ssh::place;
use crate::storage::{
    Db, StorageError, enum_from, enum_text, next_stamp, now_ms, path_text, uuid_from,
};
use crate::sync::outbox::{self, RecordKind};
use crate::sync::records;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use uuid::Uuid;

/// Which view the session was last shown in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum SessionMode {
    Chat,
    Cli,
}

/// Whether a CLI process is working on the session.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum SessionStatus {
    /// A process is up and waiting for the next message.
    Idle,
    /// A turn is in progress.
    Running,
    /// No process; the next message resumes the conversation.
    Stopped,
    /// The last process ended mid-turn.
    Error,
}

/// A session as the UI sees it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: Uuid,
    pub project_id: Uuid,
    pub account_id: Uuid,
    pub client: ClientKind,
    pub title: String,
    pub model: Option<String>,
    pub mode: SessionMode,
    pub worktree_path: Option<PathBuf>,
    pub branch: Option<String>,
    /// The CLI's own conversation id, what `--resume` needs.
    pub cli_session_id: Option<String>,
    pub status: SessionStatus,
    pub created_at: i64,
    /// Reasoning effort passed to the CLI; None = its default.
    pub effort: Option<String>,
    /// Permission mode passed to the CLI; None = its default.
    pub permission_mode: Option<String>,
    /// The device a synced session was made on; None = made on this one.
    /// Such a session is read-only here (see "Continue here").
    pub origin_device: Option<Uuid>,
    /// The session this one was handed off to, if any.
    pub handed_to: Option<Uuid>,
    /// A side chat's main chat; None = an ordinary chat.
    pub parent_session_id: Option<Uuid>,
    /// When the newest stored message was written (Unix ms); None = no messages yet.
    /// Computed on read, never stored.
    pub last_activity_at: Option<i64>,
    /// Shown first in its project. Synced.
    pub pinned: bool,
    /// Shows an unread dot until opened; Activity's read state. Synced.
    pub unread: bool,
    /// When the chat was archived (Unix ms); None = not archived. Synced.
    pub archived_at: Option<i64>,
    /// Put away in "Snoozed" until then (Unix ms); None = not snoozed. Synced.
    pub snoozed_until: Option<i64>,
    /// The sidebar section it is in; None = the project itself. Synced.
    pub section_id: Option<Uuid>,
    /// The chat it is shown nested under (not a side chat's parent). Synced.
    pub nest_parent_id: Option<Uuid>,
    /// Keeps the computer awake while this chat runs. This device only.
    pub keep_awake: bool,
    /// Activity: what happened at or before this time (Unix ms) is cleared from the inbox. Synced.
    pub activity_cleared_at: Option<i64>,
    /// What its worktree started from ("Branch from": a full ref or a commit id); None = the
    /// branch the project had checked out. This device only.
    pub base: Option<String>,
    /// The issue or pull request it is about (a web address). This device only.
    pub link: Option<String>,
    /// The repositories of its task folder (a worktree of each); empty = an ordinary chat.
    /// Computed on read. This device only.
    pub repos: Vec<String>,
    /// Its worktree was made by another tool, so Nexum never deletes it. Computed on read.
    /// This device only.
    pub outside: bool,
}

/// What the caller chooses when creating a session.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(deny_unknown_fields)] // A command input: a wrong key fails instead of being dropped.
pub struct NewSession {
    pub project_id: Uuid,
    pub account_id: Uuid,
    pub client: ClientKind,
    pub title: String,
    pub model: Option<String>,
    /// A worktree to work in that exists already: another chat's, or one made by another tool.
    #[serde(default)]
    pub worktree_path: Option<PathBuf>,
    /// With `use_worktree`, the name its new branch should get; None = made from the title.
    #[serde(default)]
    pub branch: Option<String>,
    /// With `use_worktree`, what the branch starts from: a full ref or a commit id; None =
    /// the project's setting, else the branch checked out.
    #[serde(default)]
    pub base: Option<String>,
    /// With `use_worktree`, in a folder of several repositories: those the chat needs, each of
    /// which gets a worktree on the new branch.
    #[serde(default)]
    pub repos: Vec<RepoPick>,
    /// The issue or pull request it is about.
    #[serde(default)]
    pub link: Option<String>,
    /// The chat it starts nested under.
    #[serde(default)]
    pub nest_parent_id: Option<Uuid>,
    #[serde(default)]
    pub effort: Option<String>,
    #[serde(default)]
    pub permission_mode: Option<String>,
    /// Work in a new git worktree on its own `nexum/` branch.
    #[serde(default)]
    pub use_worktree: bool,
    /// With `use_worktree`, the SSH host it works on, in the project's folder there.
    #[serde(default)]
    pub host: Option<Uuid>,
    /// Makes a side chat of this main chat (see `SessionService::create`).
    #[serde(default)]
    pub parent_session_id: Option<Uuid>,
}

const COLUMNS: &str = "id, project_id, account_id, client, title, model, mode, worktree_path, branch, cli_session_id, status, created_at, effort, permission_mode, origin_device, handed_to, parent_session_id, pinned, unread, archived_at, section_id, nest_parent_id, keep_awake, activity_cleared_at, base, link";

/// `COLUMNS` plus the computed last-activity time, for reads (not for INSERT).
/// The newest message by `seq` walks the UNIQUE(session_id, seq) index instead
/// of scanning every message of the session.
const SELECT: &str = "id, project_id, account_id, client, title, model, mode, worktree_path, branch, cli_session_id, status, created_at, effort, permission_mode, origin_device, handed_to, parent_session_id, pinned, unread, archived_at, section_id, nest_parent_id, keep_awake, activity_cleared_at, base, link, (SELECT created_at FROM messages WHERE session_id = sessions.id ORDER BY seq DESC LIMIT 1), (SELECT json_group_array(name) FROM (SELECT name FROM task_repos WHERE folder = sessions.worktree_path ORDER BY name)), EXISTS (SELECT 1 FROM outside_worktrees WHERE path = sessions.worktree_path), snoozed_until";

/// Maps a row of `SELECT {SELECT}`.
fn row(r: &rusqlite::Row) -> rusqlite::Result<Session> {
    Ok(Session {
        id: uuid_from(&r.get::<_, String>(0)?)?,
        project_id: uuid_from(&r.get::<_, String>(1)?)?,
        account_id: uuid_from(&r.get::<_, String>(2)?)?,
        client: enum_from(&r.get::<_, String>(3)?)?,
        title: r.get(4)?,
        model: r.get(5)?,
        mode: enum_from(&r.get::<_, String>(6)?)?,
        worktree_path: r.get::<_, Option<String>>(7)?.map(PathBuf::from),
        branch: r.get(8)?,
        cli_session_id: r.get(9)?,
        status: enum_from(&r.get::<_, String>(10)?)?,
        created_at: r.get(11)?,
        effort: r.get(12)?,
        permission_mode: r.get(13)?,
        origin_device: r
            .get::<_, Option<String>>(14)?
            .map(|t| uuid_from(&t))
            .transpose()?,
        handed_to: r
            .get::<_, Option<String>>(15)?
            .map(|t| uuid_from(&t))
            .transpose()?,
        parent_session_id: r
            .get::<_, Option<String>>(16)?
            .map(|t| uuid_from(&t))
            .transpose()?,
        pinned: r.get(17)?,
        unread: r.get(18)?,
        archived_at: r.get(19)?,
        section_id: opt_uuid(r, 20)?,
        nest_parent_id: opt_uuid(r, 21)?,
        keep_awake: r.get(22)?,
        activity_cleared_at: r.get(23)?,
        base: r.get(24)?,
        link: r.get(25)?,
        last_activity_at: r.get(26)?,
        repos: serde_json::from_str(&r.get::<_, String>(27)?).unwrap_or_default(),
        outside: r.get(28)?,
        snoozed_until: r.get(29)?,
    })
}

/// Reads a nullable UUID column.
pub(crate) fn opt_uuid(r: &rusqlite::Row, i: usize) -> rusqlite::Result<Option<Uuid>> {
    r.get::<_, Option<String>>(i)?
        .map(|t| uuid_from(&t))
        .transpose()
}

/// Creates a session in chat mode, stopped (no process until the first message).
pub fn create(db: &Db, new: NewSession) -> Result<Session, StorageError> {
    let mut s = Session {
        id: Uuid::now_v7(),
        project_id: new.project_id,
        account_id: new.account_id,
        client: new.client,
        title: new.title,
        model: new.model,
        mode: SessionMode::Chat,
        worktree_path: new.worktree_path,
        branch: new.branch,
        cli_session_id: None,
        status: SessionStatus::Stopped,
        created_at: now_ms(),
        effort: new.effort,
        permission_mode: crate::policy::mode(new.client, new.permission_mode),
        origin_device: None,
        handed_to: None,
        parent_session_id: new.parent_session_id,
        last_activity_at: None,
        pinned: false,
        unread: false,
        archived_at: None,
        snoozed_until: None,
        section_id: None,
        nest_parent_id: new.nest_parent_id,
        keep_awake: false,
        activity_cleared_at: None,
        base: new.base,
        link: new.link,
        repos: new.repos.into_iter().map(|r| r.name).collect(),
        outside: false,
    };
    if let Some(parent) = s.nest_parent_id {
        nest_allowed(db, &s, parent)?;
    }
    check_link(s.link.as_deref())?;
    // A sign-in on a host works only there, and one of this computer only here.
    let account = crate::accounts::get(db, s.account_id)?;
    let at = s.worktree_path.as_deref().and_then(place::host);
    if account.is_some_and(|a| a.host() != at) {
        return Err(StorageError::Refused("ssh.account"));
    }
    db.tx(|c| {
        let wt = s.worktree_path.as_deref().map(path_text).transpose()?;
        s.outside = c.query_row(
            "SELECT EXISTS (SELECT 1 FROM outside_worktrees WHERE path = ?1)",
            [&wt],
            |r| r.get(0),
        )?;
        c.execute(
            &format!("INSERT INTO sessions ({COLUMNS}, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, NULL, NULL, ?15, 0, 0, NULL, NULL, ?17, 0, NULL, ?16, ?18, ?12)"),
            params![
                s.id.to_string(),
                s.project_id.to_string(),
                s.account_id.to_string(),
                enum_text(&s.client),
                s.title,
                s.model,
                enum_text(&s.mode),
                wt,
                s.branch,
                s.cli_session_id,
                enum_text(&s.status),
                s.created_at,
                s.effort,
                s.permission_mode,
                s.parent_session_id.map(|u| u.to_string()),
                s.base,
                s.nest_parent_id.map(|u| u.to_string()),
                s.link
            ],
        )?;
        outbox::enqueue(c, s.id, RecordKind::Session, false)
    })?;
    Ok(s)
}

/// Remembers that the worktree at `path` was made by another tool.
pub fn mark_outside(db: &Db, path: &Path) -> Result<(), StorageError> {
    let path = path_text(path)?;
    db.with(|c| {
        c.execute(
            "INSERT OR IGNORE INTO outside_worktrees (path) VALUES (?1)",
            [path],
        )
    })?;
    Ok(())
}

/// Deletes a session and its history, and tells sync it is gone (with its
/// messages and queued prompts, like `projects::remove`). Chats nested under
/// it are un-nested. Live processes and worktrees are the caller's concern.
pub fn delete(db: &Db, id: Uuid) -> Result<(), StorageError> {
    db.tx(|c| {
        let key = id.to_string();
        let nested: Vec<String> = c
            .prepare("SELECT id FROM sessions WHERE nest_parent_id = ?1")?
            .query_map([&key], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        for child in nested {
            let stamp = next_stamp(c, "sessions", "id", &child)?;
            c.execute(
                "UPDATE sessions SET nest_parent_id = NULL, updated_at = ?2 WHERE id = ?1",
                params![child, stamp],
            )?;
            outbox::enqueue(c, uuid_from(&child)?, RecordKind::Session, false)?;
        }
        // Read and queued before the DELETE: the cascade destroys the ids.
        let children = records::children(c, id, RecordKind::Session)?;
        outbox::enqueue(c, id, RecordKind::Session, true)?;
        for (child, kind) in children {
            outbox::enqueue(c, child, kind, true)?;
        }
        c.execute("DELETE FROM sessions WHERE id = ?1", [key])?;
        Ok(())
    })
}

/// A change from the chat menu; `None` leaves a field as it is. For the two
/// nullable ids, an explicit `null` clears them and an absent key keeps them.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(deny_unknown_fields)] // A command input: a wrong key fails instead of being dropped.
pub struct SessionPatch {
    pub title: Option<String>,
    pub pinned: Option<bool>,
    pub unread: Option<bool>,
    /// True archives now; false brings the chat back.
    pub archived: Option<bool>,
    /// Snoozes until then (Unix ms); an explicit `null` wakes the chat.
    #[serde(default, deserialize_with = "present")]
    pub snoozed_until: Option<Option<i64>>,
    #[serde(default, deserialize_with = "present")]
    pub section_id: Option<Option<Uuid>>,
    #[serde(default, deserialize_with = "present")]
    pub nest_parent_id: Option<Option<Uuid>>,
    pub keep_awake: Option<bool>,
    /// Activity's clear cutoff (Unix ms); an explicit `null` restores "nothing cleared".
    #[serde(default, deserialize_with = "present")]
    pub activity_cleared_at: Option<Option<i64>>,
    /// The linked issue or pull request; an explicit `null` unlinks it.
    #[serde(default, deserialize_with = "present")]
    pub link: Option<Option<String>>,
}

/// Refuses a link that is not a web address: the row's chip opens it.
fn check_link(link: Option<&str>) -> Result<(), StorageError> {
    match link {
        Some(l) if !crate::commands::link_allowed(l) => {
            Err(StorageError::Refused("command.bad_link"))
        }
        _ => Ok(()),
    }
}

/// Marks a key that is present (even as `null`) as `Some`, so a patch can
/// tell "clear" from "leave alone".
fn present<'de, D, T>(d: D) -> Result<Option<Option<T>>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(d).map(Some)
}

/// Applies a chat-menu change in one transaction. Synced fields stamp
/// `updated_at` and queue the session; `keep_awake` and `link` stay here.
/// Nesting is refused under itself, under a chat of another project, or
/// under one of its own nested chats (a cycle).
pub fn update(db: &Db, id: Uuid, patch: SessionPatch) -> Result<(), StorageError> {
    // A chat deleted meanwhile (here or by sync) has nothing left to change.
    let Some(s) = get(db, id)? else {
        return Ok(());
    };
    if let Some(Some(parent)) = patch.nest_parent_id {
        nest_allowed(db, &s, parent)?;
    }
    check_link(patch.link.as_ref().and_then(|l| l.as_deref()))?;
    let key = id.to_string();
    db.tx(|c| {
        if let Some(v) = patch.keep_awake {
            c.execute(
                "UPDATE sessions SET keep_awake = ?2 WHERE id = ?1",
                params![key, v],
            )?;
        }
        if let Some(v) = &patch.link {
            c.execute(
                "UPDATE sessions SET link = ?2 WHERE id = ?1",
                params![key, v],
            )?;
        }
        let synced = patch.title.is_some()
            || patch.unread.is_some()
            || patch.activity_cleared_at.is_some()
            || patch.pinned.is_some()
            || patch.archived.is_some()
            || patch.snoozed_until.is_some()
            || patch.section_id.is_some()
            || patch.nest_parent_id.is_some();
        if !synced {
            return Ok(());
        }
        let archived_at = match patch.archived {
            Some(true) => Some(s.archived_at.unwrap_or_else(now_ms)),
            Some(false) => None,
            None => s.archived_at,
        };
        let text = |u: Option<Uuid>| u.map(|u| u.to_string());
        c.execute(
            "UPDATE sessions SET title = ?2, pinned = ?3, archived_at = ?4, section_id = ?5,
                 nest_parent_id = ?6, updated_at = ?7, unread = ?8, activity_cleared_at = ?9,
                 snoozed_until = ?10
             WHERE id = ?1",
            params![
                key,
                patch.title.as_deref().unwrap_or(&s.title),
                patch.pinned.unwrap_or(s.pinned),
                archived_at,
                text(patch.section_id.unwrap_or(s.section_id)),
                text(patch.nest_parent_id.unwrap_or(s.nest_parent_id)),
                next_stamp(c, "sessions", "id", &key)?,
                patch.unread.unwrap_or(s.unread),
                patch.activity_cleared_at.unwrap_or(s.activity_cleared_at),
                patch.snoozed_until.unwrap_or(s.snoozed_until)
            ],
        )?;
        outbox::enqueue(c, id, RecordKind::Session, false)
    })
}

/// Refuses nesting `s` under `parent` when that would put it under itself,
/// in another project, or in a cycle.
fn nest_allowed(db: &Db, s: &Session, parent: Uuid) -> Result<(), StorageError> {
    let bad = StorageError::Refused("session.bad_nest");
    let mut at = Some(parent);
    // Bounded by the project's chat count, so a corrupt cycle can't loop forever.
    for _ in 0..=list(db, s.project_id)?.len() {
        let Some(p) = at else { return Ok(()) };
        if p == s.id {
            return Err(bad);
        }
        let row = get(db, p)?.ok_or(StorageError::Refused("session.bad_nest"))?;
        if row.project_id != s.project_id {
            return Err(bad);
        }
        at = row.nest_parent_id;
    }
    Err(bad)
}

/// Whether any chat is running, and whether a chat marked "keep awake" is.
pub fn running_awake(db: &Db) -> Result<(bool, bool), StorageError> {
    db.with(|c| {
        c.query_row(
            "SELECT EXISTS (SELECT 1 FROM sessions WHERE status = 'running'), \
                    EXISTS (SELECT 1 FROM sessions WHERE keep_awake = 1 AND status = 'running')",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
    })
}

/// Each live worktree once: its project, folder and branch (for the port scan).
pub fn worktree_roots(db: &Db) -> Result<Vec<(Uuid, PathBuf, Option<String>)>, StorageError> {
    db.with(|c| {
        let mut stmt = c.prepare(
            "SELECT project_id, worktree_path, MAX(branch) FROM sessions \
             WHERE worktree_path IS NOT NULL AND archived_at IS NULL GROUP BY project_id, worktree_path",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                uuid_from(&r.get::<_, String>(0)?)?,
                PathBuf::from(r.get::<_, String>(1)?),
                r.get(2)?,
            ))
        })?;
        rows.collect()
    })
}

/// The CLI conversation a fork resumes with `--fork-session` on its first
/// start; None once it has its own. This device only.
pub fn fork_from(db: &Db, id: Uuid) -> Result<Option<String>, StorageError> {
    db.with(|c| {
        c.query_row(
            "SELECT fork_from FROM sessions WHERE id = ?1",
            [id.to_string()],
            |r| r.get(0),
        )
        .optional()
        .map(Option::flatten)
    })
}

/// Records (or clears) the conversation a fork starts from. Local only.
pub fn set_fork_from(db: &Db, id: Uuid, cli_id: Option<&str>) -> Result<(), StorageError> {
    set(db, id, "fork_from", cli_id.map(str::to_string), false)
}

/// What this device keeps about a session's CLI conversation beside its id.
#[derive(Debug, Clone, Copy)]
pub enum Local {
    /// Where the conversation stands after its last turn.
    CliPoint,
    /// Where the copy of `fork_from` ends; None = it is a full copy.
    ForkAt,
    /// Set: the next conversation starts with the chat's history as text; a side chat's main chat
    /// (its id) or a summary, which it starts with instead.
    Recap,
    /// How to go on with its agent, which runs in the background program (`service::kept`).
    Kept,
}

impl Local {
    /// Its column.
    fn column(self) -> &'static str {
        match self {
            Self::CliPoint => "cli_point",
            Self::ForkAt => "fork_at",
            Self::Recap => "recap",
            Self::Kept => "kept",
        }
    }
}

/// Reads one of [`Local`]. This device only.
pub fn local(db: &Db, id: Uuid, what: Local) -> Result<Option<String>, StorageError> {
    db.with(|c| {
        c.query_row(
            &format!("SELECT {} FROM sessions WHERE id = ?1", what.column()),
            [id.to_string()],
            |r| r.get(0),
        )
        .optional()
        .map(Option::flatten)
    })
}

/// Records (or clears) one of [`Local`]. Never synced.
pub fn set_local(db: &Db, id: Uuid, what: Local, value: Option<&str>) -> Result<(), StorageError> {
    set(db, id, what.column(), value.map(str::to_string), false)
}

/// A project's sessions, oldest first.
pub fn list(db: &Db, project_id: Uuid) -> Result<Vec<Session>, StorageError> {
    db.with(|c| {
        let mut st = c.prepare(&format!(
            "SELECT {SELECT} FROM sessions WHERE project_id = ?1 ORDER BY created_at, id"
        ))?;
        st.query_map([project_id.to_string()], row)?.collect()
    })
}

/// One session, if it exists.
pub fn get(db: &Db, id: Uuid) -> Result<Option<Session>, StorageError> {
    db.with(|c| {
        c.query_row(
            &format!("SELECT {SELECT} FROM sessions WHERE id = ?1"),
            [id.to_string()],
            row,
        )
        .optional()
    })
}

/// Records (or clears) the CLI's conversation id. Local only: never synced.
/// A fork that got its own conversation no longer starts from its source.
pub fn set_cli_session_id(db: &Db, id: Uuid, cli_id: Option<&str>) -> Result<(), StorageError> {
    if cli_id.is_some() {
        set_fork_from(db, id, None)?;
        set_local(db, id, Local::ForkAt, None)?;
        set_local(db, id, Local::Recap, None)?;
    }
    set(db, id, "cli_session_id", cli_id.map(str::to_string), false)
}

/// Records whether the session is shown as a chat or in the CLI view.
/// Synced: the spec keeps only `status`, `cli_session_id` and
/// `worktree_path` local.
pub fn set_mode(db: &Db, id: Uuid, mode: SessionMode) -> Result<(), StorageError> {
    set(db, id, "mode", Some(enum_text(&mode)), true)
}

/// Records the session's status. Local only: never synced.
pub fn set_status(db: &Db, id: Uuid, status: SessionStatus) -> Result<(), StorageError> {
    set(db, id, "status", Some(enum_text(&status)), false)
}

/// The ids that `rest`, which goes behind "SELECT id FROM sessions", picks.
fn ids(db: &Db, rest: &str) -> Result<Vec<Uuid>, StorageError> {
    let ids = db.with(|c| {
        c.prepare(&format!("SELECT id FROM sessions {rest}"))?
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()
    })?;
    Ok(ids.iter().filter_map(|id| id.parse().ok()).collect())
}

/// The chats whose agent may have gone on without the app.
pub fn kept(db: &Db) -> Result<Vec<Uuid>, StorageError> {
    ids(db, "WHERE kept IS NOT NULL")
}

/// The chats that were working when the app last ended (quit or crashed), which now count as
/// failed. Only for the app's start: any other time, these are the ones working now. Those whose
/// agent may have gone on are left as they are.
pub fn take_cut_off(db: &Db) -> Result<Vec<Uuid>, StorageError> {
    let ids = ids(db, "WHERE status = 'running' AND kept IS NULL ORDER BY id")?;
    for id in &ids {
        set_status(db, *id, SessionStatus::Error)?;
    }
    Ok(ids)
}

/// Records that another account of the same CLI goes on with the session. Synced.
pub fn set_account(db: &Db, id: Uuid, account_id: Uuid) -> Result<(), StorageError> {
    set(db, id, "account_id", Some(account_id.to_string()), true)
}

/// Records that another CLI goes on with the session, with its own default options: those of the
/// one before mean nothing to it, and it never gets a looser permission mode. Synced.
pub fn set_client(
    db: &Db,
    id: Uuid,
    account: &crate::accounts::Account,
    model: Option<String>,
) -> Result<(), StorageError> {
    db.tx(|c| {
        c.execute(
            "UPDATE sessions SET account_id = ?2, client = ?3, model = ?4, effort = NULL,
                 permission_mode = ?5, updated_at = ?6 WHERE id = ?1",
            params![
                id.to_string(),
                account.id.to_string(),
                enum_text(&account.client),
                model,
                crate::policy::mode(account.client, None),
                next_stamp(c, "sessions", "id", &id.to_string())?
            ],
        )?;
        outbox::enqueue(c, id, RecordKind::Session, false)
    })
}

/// Puts the session and its side chats in another project: out of their section, and nested
/// under nothing there. Synced.
pub fn move_to(db: &Db, id: Uuid, project_id: Uuid) -> Result<(), StorageError> {
    db.tx(|c| {
        let ids: Vec<String> = c
            .prepare("SELECT id FROM sessions WHERE id = ?1 OR parent_session_id = ?1 OR nest_parent_id = ?1")?
            .query_map([id.to_string()], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        for each in ids {
            // One that is only nested under it stays, on its own.
            c.execute(
                "UPDATE sessions SET nest_parent_id = NULL,
                     section_id = IIF(id = ?2 OR parent_session_id = ?2, NULL, section_id),
                     project_id = IIF(id = ?2 OR parent_session_id = ?2, ?3, project_id),
                     updated_at = ?4 WHERE id = ?1",
                params![
                    each,
                    id.to_string(),
                    project_id.to_string(),
                    next_stamp(c, "sessions", "id", &each)?
                ],
            )?;
            let each = uuid_from(&each)?;
            outbox::enqueue(c, each, RecordKind::Session, false)?;
            // The other devices don't have what was said in a chat that had no project.
            for (child, kind) in records::children(c, each, RecordKind::Session)? {
                outbox::enqueue(c, child, kind, false)?;
            }
        }
        Ok(())
    })
}

/// The side chats asked beside a session.
pub fn side_chats(db: &Db, id: Uuid) -> Result<Vec<Uuid>, StorageError> {
    ids(db, &format!("WHERE parent_session_id = '{id}'"))
}

/// Records that the session was handed off to `to`. Synced.
pub fn set_handed_to(db: &Db, id: Uuid, to: Uuid) -> Result<(), StorageError> {
    set(db, id, "handed_to", Some(to.to_string()), true)
}

/// Turns a side chat into an ordinary chat ("Open as chat"). Synced.
pub fn clear_parent(db: &Db, id: Uuid) -> Result<(), StorageError> {
    set(db, id, "parent_session_id", None, true)
}

/// Renames the session.
pub fn set_title(db: &Db, id: Uuid, title: &str) -> Result<(), StorageError> {
    set(db, id, "title", Some(title.to_string()), true)
}

/// Sets the options the CLI is started with; they apply from the next spawn.
pub fn set_options(
    db: &Db,
    id: Uuid,
    model: Option<String>,
    effort: Option<String>,
    permission_mode: Option<String>,
) -> Result<(), StorageError> {
    db.tx(|c| {
        let n = c.execute(
            "UPDATE sessions SET model = ?2, effort = ?3, permission_mode = ?4, updated_at = ?5 WHERE id = ?1",
            params![
                id.to_string(),
                model,
                effort,
                permission_mode,
                next_stamp(c, "sessions", "id", &id.to_string())?
            ],
        )?;
        if n > 0 {
            outbox::enqueue(c, id, RecordKind::Session, false)?;
        }
        Ok(())
    })?;
    Ok(())
}

/// Forgets a removed worktree: its folder, its branch, and the CLI's
/// conversation id (the conversation lived in that folder, so it can't resume).
/// Local only: the worktree is per device, so nothing is queued.
pub fn clear_worktree(db: &Db, id: Uuid) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "UPDATE sessions SET worktree_path = NULL, branch = NULL, base = NULL, cli_session_id = NULL, fork_from = NULL WHERE id = ?1",
            [id.to_string()],
        )
    })?;
    Ok(())
}

/// Sets one text column. `column` is always a literal from this module.
/// `synced` columns also stamp `updated_at` and queue the session for sync.
fn set(
    db: &Db,
    id: Uuid,
    column: &str,
    value: Option<String>,
    synced: bool,
) -> Result<(), StorageError> {
    db.tx(|c| {
        if !synced {
            c.execute(
                &format!("UPDATE sessions SET {column} = ?2 WHERE id = ?1"),
                params![id.to_string(), value],
            )?;
            return Ok(());
        }
        let n = c.execute(
            &format!("UPDATE sessions SET {column} = ?2, updated_at = ?3 WHERE id = ?1"),
            params![
                id.to_string(),
                value,
                next_stamp(c, "sessions", "id", &id.to_string())?
            ],
        )?;
        if n > 0 {
            outbox::enqueue(c, id, RecordKind::Session, false)?;
        }
        Ok(())
    })
}

/// Test fixtures shared by the session modules.
#[cfg(test)]
pub(crate) mod fixture {
    use super::*;

    /// A project, an account and a session in `db`.
    pub fn session(db: &Db) -> Session {
        let p = crate::projects::add(db, &std::env::temp_dir().join(Uuid::now_v7().to_string()))
            .unwrap();
        let a = crate::accounts::create(db, ClientKind::Claude, "Work", "#fff", None).unwrap();
        create(
            db,
            NewSession {
                repos: Vec::new(),
                project_id: p.id,
                account_id: a.id,
                client: ClientKind::Claude,
                title: "t".into(),
                model: None,
                worktree_path: None,
                branch: None,
                base: None,
                link: None,
                nest_parent_id: None,
                effort: None,
                permission_mode: None,
                use_worktree: false,
                host: None,
                parent_session_id: None,
            },
        )
        .unwrap()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::test_db;

    #[test]
    fn list_reports_last_activity() {
        let (_d, db) = test_db();
        let s = fixture::session(&db);
        let none = list(&db, s.project_id).unwrap();
        assert_eq!(none[0].last_activity_at, None);
        db.with(|c| {
            c.execute_batch(&format!(
                "INSERT INTO messages VALUES ('m1','{id}',1,'assistant','text','{{}}',100);
                 INSERT INTO messages VALUES ('m2','{id}',2,'assistant','text','{{}}',250);",
                id = s.id
            ))
        })
        .unwrap();
        assert_eq!(
            list(&db, s.project_id).unwrap()[0].last_activity_at,
            Some(250)
        );
    }

    #[test]
    fn set_options_round_trips() {
        let (_d, db) = test_db();
        let s = fixture::session(&db);
        assert_eq!(
            (s.effort.as_deref(), s.permission_mode.as_deref()),
            (None, None)
        );
        set_options(
            &db,
            s.id,
            Some("opus".into()),
            Some("high".into()),
            Some("acceptEdits".into()),
        )
        .unwrap();
        let got = get(&db, s.id).unwrap().unwrap();
        assert_eq!(got.model.as_deref(), Some("opus"));
        assert_eq!(got.effort.as_deref(), Some("high"));
        assert_eq!(got.permission_mode.as_deref(), Some("acceptEdits"));
    }

    #[test]
    fn a_side_chat_keeps_its_parent_until_opened_as_chat() {
        let (_d, db) = test_db();
        let main = fixture::session(&db);
        assert_eq!(main.parent_session_id, None);
        let side = create(
            &db,
            NewSession {
                repos: Vec::new(),
                project_id: main.project_id,
                account_id: main.account_id,
                client: ClientKind::Claude,
                title: "q".into(),
                model: None,
                worktree_path: None,
                branch: None,
                base: None,
                link: None,
                nest_parent_id: None,
                effort: None,
                permission_mode: None,
                use_worktree: false,
                host: None,
                parent_session_id: Some(main.id),
            },
        )
        .unwrap();
        assert_eq!(side.parent_session_id, Some(main.id));
        assert_eq!(
            get(&db, side.id).unwrap().unwrap().parent_session_id,
            Some(main.id)
        );
        clear_parent(&db, side.id).unwrap();
        assert_eq!(get(&db, side.id).unwrap().unwrap().parent_session_id, None);
    }

    /// A second chat in `s`'s project.
    fn sibling(db: &Db, s: &Session) -> Session {
        create(
            db,
            NewSession {
                repos: Vec::new(),
                project_id: s.project_id,
                account_id: s.account_id,
                client: ClientKind::Claude,
                title: "b".into(),
                model: None,
                worktree_path: None,
                branch: None,
                base: None,
                link: None,
                nest_parent_id: None,
                effort: None,
                permission_mode: None,
                use_worktree: false,
                host: None,
                parent_session_id: None,
            },
        )
        .unwrap()
    }

    /// A patch that only nests under `parent`.
    fn nest(parent: Option<Uuid>) -> SessionPatch {
        SessionPatch {
            nest_parent_id: Some(parent),
            ..Default::default()
        }
    }

    #[test]
    fn update_applies_the_patch_and_refuses_bad_nesting() {
        let (_d, db) = test_db();
        let a = fixture::session(&db);
        let b = sibling(&db, &a);
        update(
            &db,
            a.id,
            SessionPatch {
                title: Some("New".into()),
                pinned: Some(true),
                unread: Some(true),
                archived: Some(true),
                snoozed_until: Some(Some(5)),
                keep_awake: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
        let got = get(&db, a.id).unwrap().unwrap();
        assert_eq!(got.title, "New");
        assert!(got.pinned && got.unread && got.keep_awake);
        assert!(got.archived_at.is_some());
        assert_eq!(got.snoozed_until, Some(5));
        update(&db, b.id, nest(Some(a.id))).unwrap();
        assert_eq!(get(&db, b.id).unwrap().unwrap().nest_parent_id, Some(a.id));
        // Under itself, and a cycle (a under b, which is under a).
        for (id, parent) in [(a.id, a.id), (a.id, b.id)] {
            assert!(matches!(
                update(&db, id, nest(Some(parent))),
                Err(StorageError::Refused("session.bad_nest"))
            ));
        }
        // Another project's chat.
        let other = fixture::session(&db);
        assert!(update(&db, a.id, nest(Some(other.id))).is_err());
        // Absent keys keep, explicit null clears.
        update(
            &db,
            b.id,
            SessionPatch {
                archived: Some(false),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(get(&db, b.id).unwrap().unwrap().nest_parent_id, Some(a.id));
        update(&db, b.id, nest(None)).unwrap();
        assert_eq!(get(&db, b.id).unwrap().unwrap().nest_parent_id, None);
    }

    #[test]
    fn command_inputs_refuse_unknown_fields() {
        // A misspelt key from the UI fails loudly instead of being silently dropped.
        assert!(serde_json::from_str::<SessionPatch>(r#"{"titel":"x"}"#).is_err());
        let new = r#"{"projectId":"00000000-0000-0000-0000-000000000000","accountId":"00000000-0000-0000-0000-000000000000","client":"claude","title":"t","model":null,"extra":1}"#;
        assert!(serde_json::from_str::<NewSession>(new).is_err());
    }

    #[test]
    fn patch_tells_null_from_absent() {
        let p: SessionPatch = serde_json::from_str(r#"{"sectionId":null}"#).unwrap();
        assert_eq!((p.section_id, p.nest_parent_id), (Some(None), None));
    }

    #[test]
    fn delete_drops_messages_and_unnests_children() {
        let (_d, db) = test_db();
        let a = fixture::session(&db);
        let b = sibling(&db, &a);
        update(&db, b.id, nest(Some(a.id))).unwrap();
        messages::append(&db, a.id, "user", &crate::events::AgentEvent::CliView).unwrap();
        delete(&db, a.id).unwrap();
        assert!(get(&db, a.id).unwrap().is_none());
        assert!(messages::list(&db, a.id).unwrap().is_empty());
        assert_eq!(get(&db, b.id).unwrap().unwrap().nest_parent_id, None);
    }

    #[test]
    fn session_create_and_update() {
        let (_d, db) = test_db();
        let s = fixture::session(&db);
        assert_eq!(s.status, SessionStatus::Stopped);
        set_cli_session_id(&db, s.id, Some("abc")).unwrap();
        set_status(&db, s.id, SessionStatus::Running).unwrap();
        set_title(&db, s.id, "Fix PATH").unwrap();
        let got = get(&db, s.id).unwrap().unwrap();
        assert_eq!(got.cli_session_id.as_deref(), Some("abc"));
        assert_eq!(got.status, SessionStatus::Running);
        assert_eq!(got.title, "Fix PATH");
        assert_eq!(list(&db, s.project_id).unwrap(), vec![got]);
        set_cli_session_id(&db, s.id, None).unwrap();
        assert_eq!(get(&db, s.id).unwrap().unwrap().cli_session_id, None);
    }

    #[test]
    fn chats_cut_off_by_the_end_of_the_app_are_told_once() {
        let (_d, db) = test_db();
        let a = fixture::session(&db);
        let b = sibling(&db, &a);
        set_status(&db, a.id, SessionStatus::Running).unwrap();
        assert_eq!(take_cut_off(&db).unwrap(), vec![a.id]);
        assert_eq!(
            get(&db, a.id).unwrap().unwrap().status,
            SessionStatus::Error
        );
        assert_eq!(
            get(&db, b.id).unwrap().unwrap().status,
            SessionStatus::Stopped
        );
        assert!(take_cut_off(&db).unwrap().is_empty());
    }

    #[test]
    fn a_link_must_be_a_web_address_and_a_nested_chat_can_be_made() {
        let (_d, db) = test_db();
        let parent = fixture::session(&db);
        let link = |l: Option<&str>| SessionPatch {
            link: Some(l.map(Into::into)),
            ..Default::default()
        };
        let url = "https://github.com/o/r/issues/4";
        update(&db, parent.id, link(Some(url))).unwrap();
        assert_eq!(get(&db, parent.id).unwrap().unwrap().link.unwrap(), url);
        assert!(update(&db, parent.id, link(Some("file:///etc/passwd"))).is_err());
        update(&db, parent.id, link(None)).unwrap();
        assert_eq!(get(&db, parent.id).unwrap().unwrap().link, None);

        let new = NewSession {
            repos: Vec::new(),
            project_id: parent.project_id,
            account_id: parent.account_id,
            client: parent.client,
            title: "child".into(),
            model: None,
            worktree_path: None,
            branch: None,
            base: None,
            link: Some(url.into()),
            nest_parent_id: Some(parent.id),
            effort: None,
            permission_mode: None,
            use_worktree: false,
            host: None,
            parent_session_id: None,
        };
        let child = create(&db, new.clone()).unwrap();
        assert_eq!(get(&db, child.id).unwrap().unwrap(), child);
        assert_eq!(child.nest_parent_id, Some(parent.id));
        let stray = NewSession {
            repos: Vec::new(),
            nest_parent_id: Some(Uuid::now_v7()),
            ..new
        };
        assert!(create(&db, stray).is_err());
    }
}
