//! Follow-ups: messages written while the agent works, waiting in their chat's
//! queue until the turn ends (Phase 4 §6.2.2). Kept in the database, so they
//! survive a restart, and only on this device. `src/stores/followUps.ts` sends
//! them; a paused queue waits for the user.

use crate::attachments::AttachmentRef;
use crate::storage::{Db, StorageError, now_ms, uuid_from};
use rusqlite::params;
use serde::Serialize;
use uuid::Uuid;

/// One waiting message.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FollowUp {
    pub id: Uuid,
    pub session_id: Uuid,
    pub text: String,
    /// Files sent with it (copies in Nexum's data folder).
    pub attachments: Vec<AttachmentRef>,
    /// Held until the user resumes the queue.
    pub paused: bool,
}

/// Maps a row of `SELECT id, session_id, text, attachments, paused`.
fn row(r: &rusqlite::Row) -> rusqlite::Result<FollowUp> {
    Ok(FollowUp {
        id: uuid_from(&r.get::<_, String>(0)?)?,
        session_id: uuid_from(&r.get::<_, String>(1)?)?,
        text: r.get(2)?,
        attachments: serde_json::from_str(&r.get::<_, String>(3)?).unwrap_or_default(),
        paused: r.get(4)?,
    })
}

/// The attachments column.
fn json(attachments: &[AttachmentRef]) -> String {
    serde_json::to_string(attachments).expect("attachments are plain data")
}

/// Every waiting message, in each chat's order.
pub fn list(db: &Db) -> Result<Vec<FollowUp>, StorageError> {
    db.with(|c| {
        c.prepare(
            "SELECT id, session_id, text, attachments, paused FROM follow_ups ORDER BY pos, id",
        )?
        .query_map([], row)?
        .collect()
    })
}

/// One waiting message.
pub fn get(db: &Db, id: Uuid) -> Result<Option<FollowUp>, StorageError> {
    Ok(list(db)?.into_iter().find(|f| f.id == id))
}

/// Adds a message at the end of the chat's queue. A paused queue stays paused.
pub fn add(
    db: &Db,
    session_id: Uuid,
    text: &str,
    attachments: Vec<AttachmentRef>,
) -> Result<FollowUp, StorageError> {
    let id = Uuid::now_v7();
    let paused = db.with(|c| {
        c.query_row(
            "INSERT INTO follow_ups (id, session_id, pos, text, attachments, paused, created_at)
             SELECT ?1, ?2, coalesce(max(pos), 0) + 1, ?3, ?4, coalesce(max(paused), 0), ?5
             FROM follow_ups WHERE session_id = ?2 RETURNING paused",
            params![
                id.to_string(),
                session_id.to_string(),
                text,
                json(&attachments),
                now_ms()
            ],
            |r| r.get(0),
        )
    })?;
    Ok(FollowUp {
        id,
        session_id,
        text: text.into(),
        attachments,
        paused,
    })
}

/// Puts messages the agent never read back at the front of the chat's queue, which then waits
/// for the user.
pub fn put_back(
    db: &Db,
    session_id: Uuid,
    unread: &[(String, Vec<AttachmentRef>)],
) -> Result<(), StorageError> {
    let session = session_id.to_string();
    db.tx(|c| {
        c.execute(
            "UPDATE follow_ups SET pos = pos + ?2, paused = 1 WHERE session_id = ?1",
            params![session, unread.len() as i64],
        )?;
        for (i, (text, attachments)) in unread.iter().enumerate() {
            c.execute(
                "INSERT INTO follow_ups (id, session_id, pos, text, attachments, paused, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6)",
                params![
                    Uuid::now_v7().to_string(),
                    session,
                    i as i64 + 1,
                    text,
                    json(attachments),
                    now_ms()
                ],
            )?;
        }
        Ok(())
    })
}

/// Changes a waiting message.
pub fn update(
    db: &Db,
    id: Uuid,
    text: &str,
    attachments: &[AttachmentRef],
) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "UPDATE follow_ups SET text = ?2, attachments = ?3 WHERE id = ?1",
            params![id.to_string(), text, json(attachments)],
        )
    })?;
    Ok(())
}

/// Drops waiting messages (sent or deleted).
pub fn remove(db: &Db, ids: &[Uuid]) -> Result<(), StorageError> {
    db.tx(|c| {
        for id in ids {
            c.execute("DELETE FROM follow_ups WHERE id = ?1", [id.to_string()])?;
        }
        Ok(())
    })
}

/// Puts a chat's messages in the order of `ids`; one not named keeps its place.
pub fn reorder(db: &Db, session_id: Uuid, ids: &[Uuid]) -> Result<(), StorageError> {
    db.tx(|c| {
        for (pos, id) in ids.iter().enumerate() {
            c.execute(
                "UPDATE follow_ups SET pos = ?3 WHERE id = ?1 AND session_id = ?2",
                params![id.to_string(), session_id.to_string(), pos as i64 + 1],
            )?;
        }
        Ok(())
    })
}

/// Holds or releases one chat's queue, or (`None`) every chat's: after a
/// restart nothing is sent before the user, or a chat that goes on, says so. The queue of a
/// chat whose agent may have gone on without the app stays as it is.
pub fn set_paused(db: &Db, session_id: Option<Uuid>, paused: bool) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "UPDATE follow_ups SET paused = ?1 WHERE session_id = ?2 OR (?2 IS NULL
                 AND session_id NOT IN (SELECT id FROM sessions WHERE kept IS NOT NULL))",
            params![paused, session_id.map(|s| s.to_string())],
        )
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sessions::fixture::session;
    use crate::storage::test_db;

    /// The waiting texts, in order.
    fn texts(db: &Db) -> Vec<String> {
        list(db).unwrap().into_iter().map(|f| f.text).collect()
    }

    #[test]
    fn messages_keep_their_order_and_can_be_moved_changed_and_dropped() {
        let (_d, db) = test_db();
        let s = session(&db);
        let a = add(&db, s.id, "a", vec![]).unwrap();
        let b = add(&db, s.id, "b", vec![]).unwrap();
        let c = add(&db, s.id, "c", vec![]).unwrap();
        assert_eq!(texts(&db), ["a", "b", "c"]);
        reorder(&db, s.id, &[c.id, a.id, b.id]).unwrap();
        assert_eq!(texts(&db), ["c", "a", "b"]);
        let file = AttachmentRef {
            name: "x.png".into(),
            mime: "image/png".into(),
            path: Some("/x.png".into()),
        };
        update(&db, a.id, "a2", std::slice::from_ref(&file)).unwrap();
        assert_eq!(get(&db, a.id).unwrap().unwrap().attachments, [file]);
        remove(&db, &[c.id, b.id]).unwrap();
        assert_eq!(texts(&db), ["a2"]);
    }

    #[test]
    fn unread_messages_go_back_to_the_front_and_the_queue_waits() {
        let (_d, db) = test_db();
        let s = session(&db);
        add(&db, s.id, "c", vec![]).unwrap();
        put_back(&db, s.id, &[("a".into(), vec![]), ("b".into(), vec![])]).unwrap();
        assert_eq!(texts(&db), ["a", "b", "c"]);
        assert!(list(&db).unwrap().iter().all(|f| f.paused));
    }

    #[test]
    fn a_paused_queue_stays_paused_for_new_messages_of_that_chat_only() {
        let (_d, db) = test_db();
        let (s, other) = (session(&db), session(&db));
        add(&db, s.id, "a", vec![]).unwrap();
        set_paused(&db, Some(s.id), true).unwrap();
        assert!(add(&db, s.id, "b", vec![]).unwrap().paused);
        assert!(!add(&db, other.id, "c", vec![]).unwrap().paused);
        set_paused(&db, None, true).unwrap();
        assert!(list(&db).unwrap().iter().all(|f| f.paused));
        set_paused(&db, Some(s.id), false).unwrap();
        assert_eq!(list(&db).unwrap().iter().filter(|f| f.paused).count(), 1);
    }
}
