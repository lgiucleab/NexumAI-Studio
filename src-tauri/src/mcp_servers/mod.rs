//! Settings → Connections (Phase 4 §6.7.3): one list of servers, each switched on for the accounts
//! and projects the user ticks. Nexum keeps what a server is and where it put it; the writing is
//! done by each CLI's own `mcp add` and `mcp remove`. A key is only ever known by the name of the
//! environment variable that holds it. `args` builds the commands, `commands` is what the window calls.

pub mod args;
pub mod commands;
#[cfg(test)]
mod tests;

use crate::market::MarketError;
use crate::storage::{Db, StorageError, now_ms, uuid_from};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// What a server is, as the user typed it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[serde(rename = "McpSetup")] // The UI's name for it; never reaches the JSON.
pub struct Setup {
    /// What the CLIs call it.
    pub name: String,
    /// An https address, or a command line that starts it on this computer.
    pub target: String,
    /// Names of the environment variables with its keys, never the keys. An address takes one.
    pub keys: Vec<String>,
}

/// One account a server is on for: everywhere, or in one project.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
#[serde(rename = "McpPlace")]
pub struct Place {
    pub account_id: Uuid,
    pub project_id: Option<Uuid>,
}

/// One server of the list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SharedServer {
    pub setup: Setup,
    pub places: Vec<Place>,
    /// Those of its keys' variables that are set nowhere Nexum can see.
    pub missing: Vec<String>,
}

impl Setup {
    /// Whether it is an address, not a command.
    pub fn is_url(&self) -> bool {
        self.target.contains("://")
    }

    /// Refuses what no CLI should get: odd names, addresses that are not the web's or carry a
    /// password, and anything but a variable's name where one belongs.
    pub fn check(&self) -> Result<(), MarketError> {
        let bad = |s: &str| Err(MarketError::InvalidId(s.into()));
        let plain = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_';
        if self.name.is_empty() || self.name.starts_with('-') || !self.name.chars().all(plain) {
            return bad(&self.name);
        }
        if self.is_url() {
            let fine = tauri::Url::parse(&self.target).is_ok_and(|u| {
                matches!(u.scheme(), "https" | "http")
                    && u.username().is_empty()
                    && u.password().is_none()
            });
            if !fine || self.keys.len() > 1 {
                return bad(&self.name);
            }
        } else {
            args::split(&self.target)?;
        }
        match self.keys.iter().find(|k| !is_variable(k)) {
            // Not repeated in the message: it may be the key itself.
            Some(_) => bad(""),
            None => Ok(()),
        }
    }
}

/// Variables that would change how a CLI signs in or where it keeps its account, if Nexum
/// passed them on.
const NOT_KEYS: &[&str] = &[
    "PATH",
    "HOME",
    "SHELL",
    "ANTHROPIC_",
    "CLAUDE_",
    "OPENAI_",
    "CODEX_",
    "GEMINI_",
    "GOOGLE_",
    "OPENCODE_",
    "XDG_",
    "NEXUM_",
];

/// Whether `s` can name the environment variable of a server's key.
fn is_variable(s: &str) -> bool {
    !s.is_empty()
        && !NOT_KEYS.iter().any(|n| {
            if n.ends_with('_') {
                s.starts_with(n)
            } else {
                s == *n
            }
        })
        && !s.starts_with(|c: char| c.is_ascii_digit())
        && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// Every server and where it is on, by name.
pub fn list(db: &Db) -> Result<Vec<(Setup, Vec<Place>)>, StorageError> {
    db.with(|c| {
        let mut places = c.prepare(
            "SELECT account_id, project_id FROM mcp_places WHERE server = ?1 ORDER BY rowid",
        )?;
        let mut servers =
            c.prepare("SELECT name, target, keys FROM mcp_servers ORDER BY name COLLATE NOCASE")?;
        let setups = servers
            .query_map([], |r| {
                Ok(Setup {
                    name: r.get(0)?,
                    target: r.get(1)?,
                    keys: r
                        .get::<_, String>(2)?
                        .split_whitespace()
                        .map(Into::into)
                        .collect(),
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        setups
            .into_iter()
            .map(|s| {
                let on = places
                    .query_map([&s.name], |r| {
                        Ok(Place {
                            account_id: uuid_from(&r.get::<_, String>(0)?)?,
                            project_id: r
                                .get::<_, Option<String>>(1)?
                                .as_deref()
                                .map(uuid_from)
                                .transpose()?,
                        })
                    })?
                    .collect::<rusqlite::Result<Vec<_>>>()?;
                Ok((s, on))
            })
            .collect()
    })
}

/// Keeps a new server. One that is there already stays as it is.
pub fn keep(db: &Db, s: &Setup) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "INSERT OR IGNORE INTO mcp_servers (name, target, keys, created_at)
             VALUES (?1, ?2, ?3, ?4)",
            params![s.name, s.target, s.keys.join(" "), now_ms()],
        )
        .map(drop)
    })
}

/// Takes over a server the user set up in the CLIs themselves: `had` are the accounts that have
/// it, which are only written down here. Nothing for one that is in the list already.
pub fn adopt(db: &Db, s: &Setup, had: &[Uuid]) -> Result<Vec<Place>, StorageError> {
    if let Some((_, places)) = list(db)?.into_iter().find(|(x, _)| x.name == s.name) {
        return Ok(places);
    }
    keep(db, s)?;
    let places: Vec<Place> = had
        .iter()
        .map(|id| Place {
            account_id: *id,
            project_id: None,
        })
        .collect();
    for place in &places {
        set_place(db, &s.name, *place, true)?;
    }
    Ok(places)
}

/// Forgets a server and where it was.
pub fn forget(db: &Db, name: &str) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute("DELETE FROM mcp_servers WHERE name = ?1", [name])
            .map(drop)
    })
}

/// Records that a server is, or is no longer, on in `place`.
pub fn set_place(db: &Db, name: &str, place: Place, on: bool) -> Result<(), StorageError> {
    let sql = if on {
        "INSERT INTO mcp_places (server, account_id, project_id) VALUES (?1, ?2, ?3)"
    } else {
        "DELETE FROM mcp_places WHERE server = ?1 AND account_id = ?2 AND project_id IS ?3"
    };
    db.with(|c| {
        c.execute(
            sql,
            params![
                name,
                place.account_id.to_string(),
                place.project_id.map(|p| p.to_string())
            ],
        )
        .map(drop)
    })
}

/// What must be undone and what must be done for a server to be on in `wanted` only.
pub fn changes(now: &[Place], wanted: &[Place]) -> (Vec<Place>, Vec<Place>) {
    let not_in = |a: &[Place], b: &[Place]| a.iter().filter(|p| !b.contains(p)).copied().collect();
    (not_in(now, wanted), not_in(wanted, now))
}
