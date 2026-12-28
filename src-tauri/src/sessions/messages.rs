//! Chat history: every normalized event of a session, in order. Append-only
//! (sync groundwork): rows are never updated or renumbered; "Rewind to here"
//! (`rewind`) only removes them, and their numbers are not used again.

use crate::events::AgentEvent;
use crate::storage::{Db, StorageError, now_ms};
use crate::sync::outbox::{self, RecordKind};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// One stored event.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StoredMessage {
    pub seq: i64,
    /// `user`, `assistant` or `system`.
    pub role: String,
    pub event: AgentEvent,
    pub created_at: i64,
}

/// Appends `event` and returns its `seq` (1, 2, 3… per session).
pub fn append(
    db: &Db,
    session_id: Uuid,
    role: &str,
    event: &AgentEvent,
) -> Result<i64, StorageError> {
    append_at(db, session_id, role, event, now_ms())
}

/// [`append`] for something said at `at` (Unix ms), before it could be stored.
pub fn append_at(
    db: &Db,
    session_id: Uuid,
    role: &str,
    event: &AgentEvent,
    at: i64,
) -> Result<i64, StorageError> {
    db.tx(|c| append_in(c, session_id, role, event, at))
}

/// [`append_at`] as part of a larger change.
pub(super) fn append_in(
    c: &rusqlite::Connection,
    session_id: Uuid,
    role: &str,
    event: &AgentEvent,
    at: i64,
) -> rusqlite::Result<i64> {
    let payload = serde_json::to_value(event).expect("AgentEvent serializes");
    let kind = payload["type"].as_str().unwrap_or("unknown").to_string();
    let id = Uuid::now_v7();
    // One statement, so the next seq is computed and taken atomically.
    let seq = c.query_row(
        "INSERT INTO messages (id, session_id, seq, role, kind, payload_json, created_at)
             SELECT ?1, ?2, MAX(COALESCE(MAX(seq), 0),
                 COALESCE((SELECT last_seq FROM sessions WHERE id = ?2), 0)) + 1, ?3, ?4, ?5, ?6
             FROM messages WHERE session_id = ?2
             RETURNING seq",
        params![
            id.to_string(),
            session_id.to_string(),
            role,
            kind,
            payload.to_string(),
            at
        ],
        |r| r.get(0),
    )?;
    outbox::enqueue(c, id, RecordKind::Message, false)?;
    Ok(seq)
}

/// Since when the session is open as a terminal (Unix ms); `None` once that was closed, or the
/// chat went on.
pub fn terminal_since(db: &Db, session_id: Uuid) -> Result<Option<i64>, StorageError> {
    db.with(|c| {
        c.query_row(
            "SELECT MIN(created_at) FROM messages
             WHERE session_id = ?1 AND kind = 'cli_view'
               AND seq > COALESCE((SELECT MAX(seq) FROM messages WHERE session_id = ?1 AND kind IN ('cli_closed', 'user_message')), 0)",
            [session_id.to_string()],
            |r| r.get(0),
        )
    })
}

/// A session's whole history, in order.
pub fn list(db: &Db, session_id: Uuid) -> Result<Vec<StoredMessage>, StorageError> {
    db.with(|c| {
        let mut st = c.prepare(
            "SELECT seq, role, payload_json, created_at FROM messages WHERE session_id = ?1 ORDER BY seq",
        )?;
        st.query_map([session_id.to_string()], |r| {
            let json: String = r.get(2)?;
            Ok(StoredMessage {
                seq: r.get(0)?,
                role: r.get(1)?,
                // A newer version's, synced here: one message must not close the whole chat.
                event: serde_json::from_str(&json).unwrap_or(AgentEvent::Unknown { raw: json }),
                created_at: r.get(3)?,
            })
        })?
        .collect()
    })
}

/// Copies every stored message of `from` into `to` under new ids (a fork's
/// transcript), keeping their order and times; only those before seq `before`,
/// if given. Each copy is synced.
pub fn copy(db: &Db, from: Uuid, to: Uuid, before: Option<i64>) -> Result<(), StorageError> {
    db.tx(|c| {
        let rows: Vec<(i64, String, String, String, i64)> = c
            .prepare(
                "SELECT seq, role, kind, payload_json, created_at FROM messages
                 WHERE session_id = ?1 AND seq < ?2 ORDER BY seq",
            )?
            .query_map(params![from.to_string(), before.unwrap_or(i64::MAX)], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
            })?
            .collect::<rusqlite::Result<_>>()?;
        for (seq, role, kind, payload, created_at) in rows {
            let id = Uuid::now_v7();
            c.execute(
                "INSERT INTO messages (id, session_id, seq, role, kind, payload_json, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    id.to_string(),
                    to.to_string(),
                    seq,
                    role,
                    kind,
                    payload,
                    created_at
                ],
            )?;
            outbox::enqueue(c, id, RecordKind::Message, false)?;
        }
        Ok(())
    })
}

/// The newest conversation text of a session (what the user or the CLI
/// wrote) and when it was stored, for the phone's session list.
pub fn last_text(db: &Db, session_id: Uuid) -> Result<Option<(String, i64)>, StorageError> {
    db.with(|c| {
        let mut st = c.prepare(
            "SELECT json_extract(payload_json, '$.text'), created_at FROM messages
             WHERE session_id = ?1 AND kind IN ('user_message', 'text_delta')
             ORDER BY seq DESC LIMIT 1",
        )?;
        let mut rows = st.query_map([session_id.to_string()], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.next().transpose()
    })
}

/// What the CLI wrote in the session's latest turn: every text after the
/// last user message, joined. Empty when it wrote nothing.
pub fn turn_reply(db: &Db, session_id: Uuid) -> Result<String, StorageError> {
    db.with(|c| {
        let mut st = c.prepare(
            "SELECT json_extract(payload_json, '$.text') FROM messages
             WHERE session_id = ?1 AND kind = 'text_delta'
               AND seq > COALESCE((SELECT MAX(seq) FROM messages WHERE session_id = ?1 AND kind = 'user_message'), -1)
             ORDER BY seq",
        )?;
        let parts = st.query_map([session_id.to_string()], |r| r.get::<_, String>(0))?;
        parts.collect::<rusqlite::Result<String>>()
    })
}

/// How the session's latest turn went wrong, if it did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Trouble {
    /// The account reached its usage limit.
    Limit,
    Error,
}

/// What went wrong in the session's latest turn: a limit, or an end the CLI calls an error.
pub fn turn_trouble(db: &Db, session_id: Uuid) -> Result<Option<Trouble>, StorageError> {
    let kinds = db.with(|c| {
        let mut st = c.prepare(
            "SELECT kind FROM messages
             WHERE session_id = ?1
               AND (kind = 'limit' OR kind = 'turn_end' AND json_extract(payload_json, '$.is_error'))
               AND seq > COALESCE((SELECT MAX(seq) FROM messages WHERE session_id = ?1 AND kind = 'user_message'), -1)",
        )?;
        let kinds = st.query_map([session_id.to_string()], |r| r.get::<_, String>(0))?;
        kinds.collect::<rusqlite::Result<Vec<_>>>()
    })?;
    Ok(match kinds.as_slice() {
        [] => None,
        all if all.iter().any(|k| k == "limit") => Some(Trouble::Limit),
        _ => Some(Trouble::Error),
    })
}

/// Most sessions one search returns.
const SEARCH_LIMIT: usize = 50;

/// A session whose conversation mentions the searched text.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub session_id: Uuid,
    pub project_id: Uuid,
    pub account_id: Uuid,
    pub title: String,
    pub client: String,
    /// The text around the most recent match, on one line.
    pub snippet: String,
    /// That message's place in the session (to jump to it).
    pub seq: i64,
}

/// Sessions whose conversation text (what the user and the CLI wrote, not
/// tool output) contains `query`, ignoring case; newest match first,
/// one hit per session.
pub fn search(db: &Db, query: &str) -> Result<Vec<SearchHit>, StorageError> {
    // The index knows groups of three characters; a shorter text is looked for in every message.
    let (found, pattern) = if query.chars().count() < 3 {
        // `%` and `_` are searched as text, not as LIKE wildcards.
        let escaped = query
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_");
        (
            "messages m WHERE m.kind IN ('user_message', 'text_delta')
               AND json_extract(m.payload_json, '$.text') LIKE ?1 ESCAPE '\\'",
            format!("%{escaped}%"),
        )
    } else {
        // In quotes, so that nothing in it is read as a search command.
        (
            "message_text t JOIN message_rows r ON r.n = t.rowid
             JOIN messages m ON m.id = r.message_id WHERE message_text MATCH ?1",
            format!("\"{}\"", query.replace('"', "\"\"")),
        )
    };
    let rows = db.with(|c| {
        // The newest match of each chat, then the newest of those.
        let mut st = c.prepare(&format!(
            "SELECT f.session_id, s.project_id, s.account_id, s.title, s.client,
                 json_extract(m.payload_json, '$.text'), f.seq
             FROM (SELECT m.session_id, MAX(m.seq) AS seq FROM {found} GROUP BY m.session_id) f
             JOIN messages m ON m.session_id = f.session_id AND m.seq = f.seq
             JOIN sessions s ON s.id = f.session_id
             ORDER BY m.created_at DESC, f.seq DESC LIMIT {SEARCH_LIMIT}"
        ))?;
        st.query_map([&pattern], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, String>(5)?,
                r.get::<_, i64>(6)?,
            ))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()
    })?;
    let mut hits: Vec<SearchHit> = Vec::new();
    for (session, project, account, title, client, text, seq) in rows {
        let (Ok(session_id), Ok(project_id), Ok(account_id)) = (
            Uuid::parse_str(&session),
            Uuid::parse_str(&project),
            Uuid::parse_str(&account),
        ) else {
            continue;
        };
        hits.push(SearchHit {
            session_id,
            project_id,
            account_id,
            title,
            client,
            snippet: snippet(&text, query),
            seq,
        });
    }
    Ok(hits)
}

/// `c` as a small letter, as one character: places in the text must stay the same.
fn lower_case(c: char) -> char {
    c.to_lowercase().next().unwrap_or(c)
}

/// About 80 characters of `text` around the first match of `query`, on one
/// line, with `…` where it was cut.
fn snippet(text: &str, query: &str) -> String {
    let chars: Vec<char> = text
        .chars()
        .map(|c| if c.is_whitespace() { ' ' } else { c })
        .collect();
    let lower: Vec<char> = chars.iter().copied().map(lower_case).collect();
    let q: Vec<char> = query.chars().map(lower_case).collect();
    let at = (0..=lower.len().saturating_sub(q.len()))
        .find(|&i| lower[i..].starts_with(&q))
        .unwrap_or(0);
    let start = at.saturating_sub(30);
    let end = (at + q.len() + 45).min(chars.len());
    let mut out: String = chars[start..end].iter().collect();
    if start > 0 {
        out = format!("…{}", out.trim_start());
    }
    if end < chars.len() {
        out = format!("{}…", out.trim_end());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sessions::fixture;
    use crate::storage::test_db;
    use std::sync::Arc;

    fn text(t: &str) -> AgentEvent {
        AgentEvent::TextDelta { text: t.into() }
    }

    fn seqs(db: &Db, id: Uuid) -> Vec<i64> {
        list(db, id).unwrap().iter().map(|m| m.seq).collect()
    }

    #[test]
    fn a_message_of_a_kind_this_version_does_not_know_leaves_the_others() {
        let (_d, db) = test_db();
        let id = fixture::session(&db).id;
        append(&db, id, "assistant", &text("one")).unwrap();
        append(&db, id, "assistant", &text("two")).unwrap();
        // As a newer version on another device stored it.
        let new = r#"{"type":"future","what":1}"#;
        db.with(|c| {
            c.execute(
                "UPDATE messages SET kind = 'future', payload_json = ?1
                 WHERE seq = (SELECT MIN(seq) FROM messages)",
                [new],
            )
        })
        .unwrap();
        let events: Vec<_> = list(&db, id)
            .unwrap()
            .into_iter()
            .map(|m| m.event)
            .collect();
        assert_eq!(
            events,
            [AgentEvent::Unknown { raw: new.into() }, text("two")]
        );
    }

    #[test]
    fn only_the_latest_turn_tells_what_went_wrong() {
        let (_d, db) = test_db();
        let id = fixture::session(&db).id;
        let add = |event: serde_json::Value| {
            append(&db, id, "x", &serde_json::from_value(event).unwrap()).unwrap();
        };
        let ask = || add(serde_json::json!({"type": "user_message", "text": "go"}));
        ask();
        assert_eq!(turn_trouble(&db, id).unwrap(), None);
        add(serde_json::json!({"type": "turn_end", "cost_usd": null, "is_error": true}));
        assert_eq!(turn_trouble(&db, id).unwrap(), Some(Trouble::Error));
        ask();
        add(serde_json::json!({"type": "turn_end", "cost_usd": null, "is_error": false}));
        assert_eq!(turn_trouble(&db, id).unwrap(), None);
        add(serde_json::json!({"type": "limit", "message": "used up"}));
        assert_eq!(turn_trouble(&db, id).unwrap(), Some(Trouble::Limit));
    }

    #[test]
    fn last_text_is_the_newest_conversation_text() {
        let (_d, db) = test_db();
        let s = fixture::session(&db);
        assert_eq!(last_text(&db, s.id).unwrap(), None);
        append(&db, s.id, "assistant", &text("first")).unwrap();
        append(&db, s.id, "assistant", &text("second")).unwrap();
        let tool = AgentEvent::ToolResult {
            id: "t".into(),
            output: "out".into(),
            is_error: false,
        };
        append(&db, s.id, "assistant", &tool).unwrap();
        let (t, at) = last_text(&db, s.id).unwrap().unwrap();
        assert_eq!(t, "second");
        assert!(at > 0);
    }

    #[test]
    fn search_finds_message_text_once_per_session() {
        let (_d, db) = test_db();
        let (a, b, c) = (
            fixture::session(&db),
            fixture::session(&db),
            fixture::session(&db),
        );
        let user = |t: &str| AgentEvent::UserMessage {
            text: t.into(),
            attachments: vec![],
            from: None,
        };
        append(&db, a.id, "user", &user("Why can't the app find node?")).unwrap();
        append(
            &db,
            a.id,
            "assistant",
            &text("Finder gives a bare PATH to every app."),
        )
        .unwrap();
        append(
            &db,
            a.id,
            "assistant",
            &text("The login shell's path is read at start."),
        )
        .unwrap();
        append(&db, b.id, "assistant", &text("Set Path before running.")).unwrap();
        // Tool output and key names are not conversation text.
        let tool = AgentEvent::ToolResult {
            id: "t".into(),
            output: "PATH=/usr/bin".into(),
            is_error: false,
        };
        append(&db, c.id, "assistant", &tool).unwrap();
        let hits = search(&db, "path").unwrap();
        let ids: Vec<Uuid> = hits.iter().map(|h| h.session_id).collect();
        assert_eq!(ids.len(), 2, "{hits:?}");
        assert!(ids.contains(&a.id) && ids.contains(&b.id));
        let first = hits.iter().find(|h| h.session_id == a.id).unwrap();
        // The newest matching message gives the snippet and the place to jump to.
        assert_eq!(first.seq, 3);
        assert!(first.snippet.contains("shell's path"), "{}", first.snippet);
        assert_eq!(first.title, a.title);
        // Matching JSON key names ("text") must not find every message.
        assert!(search(&db, "type").unwrap().is_empty());
    }

    #[test]
    fn search_treats_wildcards_as_text_and_keeps_snippets_short() {
        let (_d, db) = test_db();
        let s = fixture::session(&db);
        let long = format!("{} 100% done {}", "a ".repeat(200), "b ".repeat(200));
        append(&db, s.id, "assistant", &text(&long)).unwrap();
        append(&db, s.id, "assistant", &text("nothing here")).unwrap();
        assert!(search(&db, "_").unwrap().is_empty());
        let hits = search(&db, "100%").unwrap();
        assert_eq!(hits.len(), 1);
        assert!(hits[0].snippet.contains("100% done"));
        assert!(hits[0].snippet.chars().count() <= 90, "{}", hits[0].snippet);
    }

    #[test]
    fn the_index_follows_what_is_said_and_deleted() {
        let (_d, db) = test_db();
        let (a, b) = (fixture::session(&db), fixture::session(&db));
        append(&db, a.id, "assistant", &text("Say \"hello*\" (OR not)")).unwrap();
        for q in ["\"hello*\"", "HELLO", "(OR", "lo*\" (or"] {
            assert_eq!(search(&db, q).unwrap().len(), 1, "{q}");
        }
        append(&db, a.id, "assistant", &text("Mañana SEGUIMOS")).unwrap();
        assert!(
            search(&db, "MAÑANA").unwrap()[0]
                .snippet
                .starts_with("Mañana")
        );
        // Many matches in one chat do not hide the other.
        append(&db, b.id, "assistant", &text("needle")).unwrap();
        for _ in 0..60 {
            append(&db, a.id, "assistant", &text("needle")).unwrap();
        }
        assert_eq!(search(&db, "needle").unwrap().len(), 2);
        copy(&db, a.id, fixture::session(&db).id, None).unwrap();
        assert_eq!(search(&db, "needle").unwrap().len(), 3);
        // With its chat, a message leaves the index too.
        db.with(|c| c.execute("DELETE FROM sessions WHERE id = ?1", [a.id.to_string()]))
            .unwrap();
        assert_eq!(search(&db, "needle").unwrap().len(), 2);
        let left = |t: &str| {
            db.with(|c| c.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0)))
                .unwrap()
        };
        let said: i64 = left("messages");
        assert_eq!((left("message_rows"), left("message_text")), (said, said));
    }

    #[test]
    fn turn_reply_is_only_the_latest_turns_text() {
        let (_d, db) = test_db();
        let s = fixture::session(&db);
        let user = |t: &str| AgentEvent::UserMessage {
            text: t.into(),
            attachments: vec![],
            from: None,
        };
        let said = |t: &str| AgentEvent::TextDelta { text: t.into() };
        assert_eq!(turn_reply(&db, s.id).unwrap(), "");
        for (role, e) in [("user", user("plan it")), ("assistant", said("old"))] {
            append(&db, s.id, role, &e).unwrap();
        }
        for (role, e) in [
            ("user", user("again")),
            ("assistant", said("Step 1. ")),
            ("assistant", said("Step 2.")),
        ] {
            append(&db, s.id, role, &e).unwrap();
        }
        assert_eq!(turn_reply(&db, s.id).unwrap(), "Step 1. Step 2.");
    }

    #[test]
    fn append_assigns_increasing_seq() {
        let (_d, db) = test_db();
        let (a, b) = (fixture::session(&db), fixture::session(&db));
        for _ in 0..3 {
            append(&db, a.id, "assistant", &text("x")).unwrap();
        }
        assert_eq!(append(&db, b.id, "assistant", &text("y")).unwrap(), 1);
        assert_eq!(seqs(&db, a.id), [1, 2, 3]);
    }

    #[test]
    fn append_continues_seq_after_reopen() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("n.db");
        let db = Db::open(&p, &[7; 32]).unwrap();
        let s = fixture::session(&db);
        append(&db, s.id, "assistant", &text("a")).unwrap();
        append(&db, s.id, "assistant", &text("b")).unwrap();
        drop(db);
        let db = Db::open(&p, &[7; 32]).unwrap();
        assert_eq!(append(&db, s.id, "assistant", &text("c")).unwrap(), 3);
    }

    #[test]
    fn concurrent_appends_keep_seq_per_session() {
        let (_d, db) = test_db();
        let db = Arc::new(db);
        let ids = [fixture::session(&db).id, fixture::session(&db).id];
        let threads: Vec<_> = (0..2)
            .map(|_| {
                let db = db.clone();
                std::thread::spawn(move || {
                    for i in 0..50 {
                        for id in ids {
                            append(&db, id, "assistant", &text(&i.to_string())).unwrap();
                        }
                    }
                })
            })
            .collect();
        for t in threads {
            t.join().unwrap();
        }
        for id in ids {
            assert_eq!(seqs(&db, id), (1..=100).collect::<Vec<_>>());
        }
    }

    #[test]
    fn messages_round_trip_events() {
        let (_d, db) = test_db();
        let s = fixture::session(&db);
        let events = vec![
            text("hi"),
            AgentEvent::PermissionRequest {
                id: "r1".into(),
                tool: "Bash".into(),
                input: serde_json::json!({"command": "ls"}),
            },
            AgentEvent::TurnEnd {
                cost_usd: Some(0.04),
                is_error: false,
                duration_ms: None,
                context_tokens: None,
                context_window: None,
            },
        ];
        for e in &events {
            append(&db, s.id, "assistant", e).unwrap();
        }
        let got: Vec<_> = list(&db, s.id)
            .unwrap()
            .into_iter()
            .map(|m| m.event)
            .collect();
        assert_eq!(got, events);
    }
}
