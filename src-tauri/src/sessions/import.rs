//! Chats the user had with Claude Code or Codex outside this app (approved screen "Import chats"):
//! found in the folder where each CLI keeps its conversations, and only there (rule 2). An
//! imported one goes on where it was, as its CLI still has it; its file is never changed.

use super::limits::{find, history_dir, tail};
use super::messages;
use super::talk::{self, MOST};
use crate::adapters::ClientKind;
use crate::storage::{Db, StorageError};
use crate::{accounts, projects, sessions};
use rusqlite::params;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use uuid::Uuid;

/// How far into a file its first message is looked for.
const HEAD: u64 = 1024 * 1024;

/// A chat that can be brought in.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct OldChat {
    /// The CLI's own id for it.
    pub id: String,
    pub account_id: Uuid,
    pub client: ClientKind,
    pub title: String,
    pub folder: PathBuf,
    /// The project of that folder; none has it yet: importing adds one.
    pub project_id: Option<Uuid>,
    /// When it was last used (Unix ms).
    pub at: f64,
}

/// What the start of a conversation's file says about it.
struct Start {
    id: String,
    folder: PathBuf,
    title: String,
}

/// The files `depth` folders below `dir`. Links are not followed: they may lead out of it.
fn files(dir: &Path, depth: usize) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        match e.file_type() {
            Ok(kind) if kind.is_dir() && depth > 0 => out.extend(files(&e.path(), depth - 1)),
            Ok(kind) if kind.is_file() && depth == 0 => out.push(e.path()),
            _ => {}
        }
    }
    out
}

/// Reads a file up to the user's first message. None for one that has none, or that no person
/// wrote in: a program's (this app's own chats among them) or a subagent's.
fn start(client: ClientKind, file: &Path) -> Option<Start> {
    let mut id = match client {
        ClientKind::Codex => None,
        _ => Some(file.file_stem()?.to_str()?.to_string()),
    };
    let (mut folder, mut named) = (None, None);
    let head = BufReader::new(std::fs::File::open(file).ok()?.take(HEAD));
    for line in head.lines() {
        // A line cut at the end, or one that isn't JSON, says nothing.
        let Ok(v) = serde_json::from_str::<Value>(&line.ok()?) else {
            continue;
        };
        if v["type"] == "session_meta" {
            let p = &v["payload"];
            if p["originator"] == "nexum" || !matches!(p["source"].as_str(), Some("cli" | "vscode"))
            {
                return None;
            }
            id = p["id"].as_str().map(str::to_string);
            folder = p["cwd"].as_str().map(PathBuf::from);
        }
        if let Some(title) = v["customTitle"].as_str() {
            named = Some(title.to_string());
        }
        let Some(text) = talk::asked(client, &v) else {
            continue;
        };
        if v["entrypoint"]
            .as_str()
            .is_some_and(|e| e.starts_with("sdk"))
        {
            return None;
        }
        let first = text.lines().next().unwrap_or_default();
        return Some(Start {
            id: id?,
            folder: folder.or_else(|| v["cwd"].as_str().map(PathBuf::from))?,
            title: named.unwrap_or_else(|| first.chars().take(60).collect()),
        });
    }
    None
}

/// The chats that can be brought in, the last used first. Those already here and those whose
/// folder is gone are left out.
/// shortcut: Codex's packed files (`.jsonl.zst`) are left out, read them if people miss old ones.
pub fn scan(db: &Db, home: &Path) -> Result<Vec<OldChat>, StorageError> {
    let mut known: HashSet<String> = db.with(|c| {
        c.prepare(
            "SELECT cli_session_id FROM sessions WHERE cli_session_id IS NOT NULL
             UNION SELECT cli_session_id FROM rewind_points WHERE cli_session_id IS NOT NULL",
        )?
        .query_map([], |r| r.get(0))?
        .collect()
    })?;
    let real = |p: &Path| p.canonicalize().ok();
    let homes: Vec<(PathBuf, Uuid)> = projects::list(db)?
        .into_iter()
        .filter_map(|p| Some((real(p.path.as_deref()?)?, p.id)))
        .collect();
    let mut found = Vec::new();
    for account in accounts::list(db)? {
        let Some(dir) = history_dir(&account, home).filter(|_| account.host().is_none()) else {
            continue;
        };
        let depth = if account.client == ClientKind::Codex {
            3
        } else {
            1
        };
        for file in files(&dir, depth) {
            let Some(at) = std::fs::metadata(&file)
                .and_then(|m| m.modified())
                .ok()
                .filter(|_| file.extension().is_some_and(|e| e == "jsonl"))
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            else {
                continue;
            };
            // Two accounts may share a folder.
            let Some(s) = start(account.client, &file).filter(|s| known.insert(s.id.clone()))
            else {
                continue;
            };
            let Some(folder) = real(&s.folder).filter(|f| f.is_dir()) else {
                continue;
            };
            found.push(OldChat {
                id: s.id,
                account_id: account.id,
                client: account.client,
                title: s.title,
                project_id: homes.iter().find(|(p, _)| *p == folder).map(|(_, id)| *id),
                folder: s.folder,
                at: at.as_millis() as f64,
            });
        }
    }
    found.sort_by(|a, b| b.at.total_cmp(&a.at));
    Ok(found)
}

/// Brings one chat in, with what was said and when. Its folder becomes a project if none has it.
/// Nothing happens for one that is no longer offered.
pub fn run(db: &Db, home: &Path, account_id: Uuid, id: &str) -> Result<(), StorageError> {
    let gone = || StorageError::Refused("session.not_found");
    let account = accounts::get(db, account_id)?.ok_or_else(gone)?;
    let dir = history_dir(&account, home)
        .filter(|_| account.host().is_none())
        .ok_or_else(gone)?;
    let here: bool = db.with(|c| {
        c.query_row(
            "SELECT EXISTS (SELECT 1 FROM sessions WHERE cli_session_id = ?1)",
            [id],
            |r| r.get(0),
        )
    })?;
    if here {
        return Ok(());
    }
    let file = dir.join(find(&dir, id).ok_or_else(gone)?);
    let s = start(account.client, &file).ok_or_else(gone)?;
    let said = talk::said(account.client, &tail(&file, MOST)?, 0);
    let first = said.first().map(|s| s.at).ok_or_else(gone)?;
    let folder = s.folder.canonicalize()?;
    let project = projects::list(db)?.into_iter().find(|p| {
        let own = p.path.as_deref().and_then(|p| p.canonicalize().ok());
        own.is_some_and(|p| p == folder)
    });
    let project = match project {
        Some(p) => p,
        None => projects::add(db, &s.folder)?,
    };
    let session = sessions::create(
        db,
        sessions::NewSession {
            repos: Vec::new(),
            project_id: project.id,
            account_id,
            client: account.client,
            title: s.title,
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
    )?;
    let stored = db.tx(|c| {
        for s in said {
            let at = s.at;
            let (role, event) = s.event();
            messages::append_in(c, session.id, role, &event, at)?;
        }
        c.execute(
            "UPDATE sessions SET cli_session_id = ?2, created_at = ?3 WHERE id = ?1",
            params![session.id.to_string(), id, first],
        )
    });
    if let Err(e) = stored {
        // Half a chat would never be offered again.
        sessions::delete(db, session.id)?;
        return Err(e);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::test_db;

    /// A home where Claude Code kept `lines` as conversation `id`, in a folder that exists.
    fn kept(home: &Path, id: &str, entry: &str) -> PathBuf {
        let folder = home.join("web-shop");
        std::fs::create_dir_all(&folder).unwrap();
        let folder = folder.canonicalize().unwrap();
        let line = |n: u32, who: &str, text: &str| {
            serde_json::json!({
                "type": who, "uuid": format!("u{n}"),
                "parentUuid": (n > 1).then(|| format!("u{}", n - 1)),
                "timestamp": format!("2026-12-03T10:0{n}:00Z"),
                "cwd": folder, "entrypoint": entry,
                "message": {"role": who, "content": text},
            })
            .to_string()
        };
        let dir = home.join(".claude/projects/-web-shop");
        std::fs::create_dir_all(&dir).unwrap();
        let text = [
            r#"{"type":"mode","mode":"normal"}"#.to_string(),
            line(1, "user", "<command-name>/model</command-name>"),
            line(2, "user", "Add a dark theme\nwith a switch"),
            line(3, "assistant", "Done."),
        ];
        std::fs::write(dir.join(format!("{id}.jsonl")), text.join("\n")).unwrap();
        folder
    }

    #[test]
    fn a_chat_comes_in_once_with_its_folder_its_words_and_their_times() {
        let (d, db) = test_db();
        let home = d.path();
        accounts::create(&db, ClientKind::Claude, "W", "#fff", None).unwrap();
        let folder = kept(home, "c1", "cli");
        // This app's own, and one of a folder that is gone.
        kept(home, "c2", "sdk-cli");
        let gone = home.join(".claude/projects/-web-shop/c1.jsonl");
        let text = std::fs::read_to_string(&gone).unwrap();
        let away = text.replace("web-shop", "deleted");
        std::fs::write(gone.with_file_name("c3.jsonl"), away).unwrap();

        let found = scan(&db, home).unwrap();
        assert_eq!(found.len(), 1, "{found:?}");
        let chat = &found[0];
        assert_eq!(
            (chat.title.as_str(), chat.project_id),
            ("Add a dark theme", None)
        );
        run(&db, home, chat.account_id, &chat.id).unwrap();
        run(&db, home, chat.account_id, &chat.id).unwrap();

        assert!(scan(&db, home).unwrap().is_empty());
        let all = projects::list(&db).unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].path.as_deref(), Some(folder.as_path()));
        let chats = sessions::list(&db, all[0].id).unwrap();
        assert_eq!(chats.len(), 1);
        assert_eq!(chats[0].cli_session_id.as_deref(), Some("c1"));
        let said = messages::list(&db, chats[0].id).unwrap();
        assert_eq!(said.len(), 2);
        assert_eq!(said[0].created_at, chats[0].created_at);
        assert!(said[0].created_at < said[1].created_at);
        assert!(std::fs::read_to_string(gone).unwrap() == text);
    }

    #[test]
    fn codex_chats_a_person_had_are_offered() {
        let (d, db) = test_db();
        let folder = d.path().join("notes");
        std::fs::create_dir_all(&folder).unwrap();
        let config = d.path().join("codex");
        let day = config.join("sessions/2026/11/28");
        std::fs::create_dir_all(&day).unwrap();
        for (id, source) in [
            ("a1", serde_json::json!("cli")),
            ("a2", serde_json::json!({"subagent": "review"})),
        ] {
            let meta = serde_json::json!({"timestamp": "2026-11-28T10:00:00Z", "type": "session_meta",
                "payload": {"id": id, "cwd": folder, "originator": "codex_cli_rs", "source": source}});
            let ask = r#"{"timestamp":"2026-11-28T10:01:00Z","type":"event_msg","payload":{"type":"user_message","message":"Why is the build slow?"}}"#;
            std::fs::write(
                day.join(format!("rollout-x-{id}.jsonl")),
                format!("{meta}\n{ask}\n"),
            )
            .unwrap();
        }
        let a = accounts::create(&db, ClientKind::Codex, "C", "#fff", Some(config)).unwrap();
        let p = projects::add(&db, &folder).unwrap();
        let found = scan(&db, d.path()).unwrap();
        assert_eq!(found.len(), 1, "{found:?}");
        assert_eq!(
            (found[0].id.as_str(), found[0].project_id),
            ("a1", Some(p.id))
        );
        run(&db, d.path(), a.id, "a1").unwrap();
        assert_eq!(
            sessions::list(&db, p.id).unwrap()[0].title,
            "Why is the build slow?"
        );
    }
}
