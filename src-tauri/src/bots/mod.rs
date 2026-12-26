//! Telegram bots (Phase 4 §6.7.8): a bot of the user's own that they write to from the phone, and
//! that works in one project on this computer. This file keeps them; `telegram` talks to Telegram,
//! `service` turns messages into chats and answers into messages, and `commands` is what the
//! window calls. Modelled on Orca's `src/main/telegram` and `src/main/bots`.
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

pub mod commands;
pub mod service;
pub mod telegram;

use crate::sessions::opt_uuid;
use crate::storage::{Db, StorageError, uuid_from};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// What the user chooses.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BotSetup {
    pub name: String,
    pub project_id: Uuid,
    /// None once its account was removed.
    pub account_id: Option<Uuid>,
    /// The mode its chats start in; None is the CLI's own.
    pub permission_mode: Option<String>,
}

/// A bot as it is kept. Its token is not here: that is in the system's secret store.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Bot {
    pub id: Uuid,
    pub setup: BotSetup,
    /// Its name in Telegram, without the @.
    pub username: String,
    /// The Telegram name of the only person it hears; None until they sent the code.
    pub owner: Option<String>,
    /// The chat that the next message goes to; None starts a new one.
    pub session_id: Option<Uuid>,
    #[serde(skip)]
    pub owner_id: Option<i64>,
    /// The number of the chat's last message sent to Telegram.
    #[serde(skip)]
    pub told: i64,
    /// The last Telegram update read.
    #[serde(skip)]
    pub seen: i64,
    /// Switched off: it reads nothing until it is on again.
    #[serde(skip)]
    pub paused: bool,
}

/// Maps a row of `list`.
fn bot(r: &rusqlite::Row) -> rusqlite::Result<Bot> {
    Ok(Bot {
        id: uuid_from(&r.get::<_, String>(0)?)?,
        setup: BotSetup {
            name: r.get(1)?,
            project_id: uuid_from(&r.get::<_, String>(2)?)?,
            account_id: opt_uuid(r, 3)?,
            permission_mode: r.get(4)?,
        },
        username: r.get(5)?,
        owner_id: r.get(6)?,
        owner: r.get(7)?,
        session_id: opt_uuid(r, 8)?,
        told: r.get(9)?,
        seen: r.get(10)?,
        paused: r.get(11)?,
    })
}

/// Every bot, oldest first.
pub fn list(db: &Db) -> Result<Vec<Bot>, StorageError> {
    db.with(|c| {
        c.prepare(
            "SELECT id, name, project_id, account_id, permission_mode, username, owner_id, owner,
                 session_id, told, seen, paused
             FROM bots ORDER BY rowid",
        )?
        .query_map([], bot)?
        .collect()
    })
}

/// One bot.
pub fn get(db: &Db, id: Uuid) -> Result<Option<Bot>, StorageError> {
    Ok(list(db)?.into_iter().find(|b| b.id == id))
}

/// Keeps a new bot, which nobody owns yet. One Telegram bot can be here only once.
pub fn add(
    db: &Db,
    setup: &BotSetup,
    telegram_id: i64,
    username: &str,
) -> Result<Uuid, StorageError> {
    let id = Uuid::now_v7();
    db.with(|c| {
        c.execute(
            "INSERT INTO bots (id, name, project_id, account_id, permission_mode, telegram_id, username)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                id.to_string(),
                setup.name.trim(),
                setup.project_id.to_string(),
                setup.account_id.map(|a| a.to_string()),
                setup.permission_mode,
                telegram_id,
                username,
            ],
        )
    })?;
    Ok(id)
}

/// Whether the Telegram bot is one of these already.
pub fn known(db: &Db, telegram_id: i64) -> Result<bool, StorageError> {
    db.with(|c| {
        c.query_row(
            "SELECT EXISTS (SELECT 1 FROM bots WHERE telegram_id = ?1)",
            [telegram_id],
            |r| r.get(0),
        )
    })
}

/// Changes a bot. Anything but its name takes a new chat, which the next message starts.
pub fn save(db: &Db, id: Uuid, setup: &BotSetup) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "UPDATE bots SET name = ?2, project_id = ?3, account_id = ?4, permission_mode = ?5,
                 session_id = CASE WHEN project_id = ?3 AND account_id IS ?4
                     AND permission_mode IS ?5 THEN session_id END
             WHERE id = ?1",
            params![
                id.to_string(),
                setup.name.trim(),
                setup.project_id.to_string(),
                setup.account_id.map(|a| a.to_string()),
                setup.permission_mode,
            ],
        )
    })?;
    Ok(())
}

/// Switches a bot off, or on again.
pub fn pause(db: &Db, id: Uuid, paused: bool) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "UPDATE bots SET paused = ?2 WHERE id = ?1",
            params![id.to_string(), paused],
        )
    })?;
    Ok(())
}

/// Forgets a bot. Its chats stay.
pub fn remove(db: &Db, id: Uuid) -> Result<(), StorageError> {
    db.with(|c| c.execute("DELETE FROM bots WHERE id = ?1", [id.to_string()]))?;
    Ok(())
}

/// The first one with the code owns the bot. Returns whether they do now.
fn own(db: &Db, id: Uuid, owner_id: i64, owner: &str) -> Result<bool, StorageError> {
    let changed = db.with(|c| {
        c.execute(
            "UPDATE bots SET owner_id = ?2, owner = ?3 WHERE id = ?1 AND owner_id IS NULL",
            params![id.to_string(), owner_id, owner],
        )
    })?;
    Ok(changed == 1)
}

/// The chat the next messages go to, of which nothing was sent to Telegram yet.
fn set_chat(db: &Db, id: Uuid, chat: Option<Uuid>) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "UPDATE bots SET session_id = ?2, told = -1 WHERE id = ?1",
            params![id.to_string(), chat.map(|s| s.to_string())],
        )
    })?;
    Ok(())
}

/// Remembers the last update read. Before it is acted on: a message that ends the app must not
/// come back at every start.
fn set_seen(db: &Db, id: Uuid, seen: i64) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "UPDATE bots SET seen = ?2 WHERE id = ?1",
            params![id.to_string(), seen],
        )
    })?;
    Ok(())
}

/// What the agent wrote in `chat` after message `told`, and the number of its last message.
fn news(db: &Db, chat: Uuid, told: i64) -> Result<Option<(String, i64)>, StorageError> {
    let texts = db.with(|c| {
        c.prepare(
            "SELECT json_extract(payload_json, '$.text'), seq FROM messages
             WHERE session_id = ?1 AND kind = 'text_delta' AND seq > ?2 ORDER BY seq",
        )?
        .query_map(params![chat.to_string(), told], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()
    })?;
    let Some(&(_, last)) = texts.last() else {
        return Ok(None);
    };
    let texts: Vec<_> = texts.iter().map(|(t, _)| t.trim()).collect();
    Ok(Some((texts.join("\n\n"), last)))
}

/// Remembers how far Telegram was told of `chat`, unless the bot is in another chat by now.
fn set_told(db: &Db, id: Uuid, chat: Uuid, told: i64) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "UPDATE bots SET told = ?3 WHERE id = ?1 AND session_id = ?2",
            params![id.to_string(), chat.to_string(), told],
        )
    })?;
    Ok(())
}
