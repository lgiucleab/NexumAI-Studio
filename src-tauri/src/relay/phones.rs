//! The paired phones, one row each. A phone has its own key, so its own relay channel: removing it
//! cuts off that phone and no other. A row starts `open` (its code is on screen), turns `waiting`
//! when a phone says hello with that key, and `allowed` once the user agreed on this computer.
//! `shared` is the one key every phone had before that; `gone` is a removed phone whose channel
//! the server has still to forget (its key is already deleted).

use rusqlite::{OptionalExtension, params};

use super::crypto::RelayKey;
use crate::storage::{Db, StorageError};

/// Most phones at once: each keeps its own connection to the relay.
pub const MAX: usize = 5;

/// A row of `phones`, without the ones that are gone.
#[derive(Debug, Clone, PartialEq)]
pub struct Row {
    pub id: i64,
    pub key: String,
    pub state: String,
    pub name: String,
    /// Time of the newest frame opened, in Unix ms.
    pub newest: i64,
    /// Where its alerts go, as JSON.
    pub push: Option<String>,
}

impl Row {
    /// Whether this phone may read and drive the chats.
    pub fn trusted(&self) -> bool {
        matches!(self.state.as_str(), "allowed" | "shared")
    }

    /// Its key; `None` only if the row was damaged.
    pub fn relay_key(&self) -> Option<RelayKey> {
        RelayKey::from_b64(&self.key)
    }
}

/// Reads one row, in the order of `COLUMNS`.
fn row(r: &rusqlite::Row) -> rusqlite::Result<Row> {
    Ok(Row {
        id: r.get(0)?,
        key: r.get(1)?,
        state: r.get(2)?,
        name: r.get(3)?,
        newest: r.get(4)?,
        push: r.get(5)?,
    })
}

const COLUMNS: &str = "id, key, state, name, newest, push";

/// Every phone that was not removed, in the order they were added.
pub fn list(db: &Db) -> Result<Vec<Row>, StorageError> {
    db.with(|c| {
        c.prepare(&format!(
            "SELECT {COLUMNS} FROM phones WHERE state <> 'gone' ORDER BY id"
        ))?
        .query_map([], row)?
        .collect()
    })
}

/// The phone `id`, unless it was removed.
pub fn get(db: &Db, id: i64) -> Result<Option<Row>, StorageError> {
    db.with(|c| {
        c.query_row(
            &format!("SELECT {COLUMNS} FROM phones WHERE id = ?1 AND state <> 'gone'"),
            [id],
            row,
        )
        .optional()
    })
}

/// A row for the next phone to pair with `key`. Returns its id.
pub fn add(db: &Db, key: &RelayKey) -> Result<i64, StorageError> {
    db.with(|c| {
        c.execute(
            "INSERT INTO phones (key, state) VALUES (?1, 'open')",
            [key.to_b64()],
        )?;
        Ok(c.last_insert_rowid())
    })
}

/// A phone that calls itself `phone` said hello with this row's key. Returns whether it is
/// trusted: a first phone, or another one than the user allowed, waits for their word.
pub fn greet(db: &Db, id: i64, phone: &str, name: Option<&str>) -> Result<bool, StorageError> {
    // A phone-chosen label: keep it short and on one line.
    let name: Option<String> =
        name.map(|n| n.chars().filter(|c| !c.is_control()).take(40).collect());
    db.with(|c| {
        c.execute(
            "UPDATE phones SET
                state = CASE WHEN state = 'shared' OR phone = ?2 AND state <> 'open'
                    THEN state ELSE 'waiting' END,
                push = CASE WHEN state = 'shared' OR phone = ?2 THEN push END,
                phone = ?2, name = coalesce(?3, name)
             WHERE id = ?1 AND state <> 'gone'",
            params![id, phone, name],
        )
    })?;
    Ok(get(db, id)?.is_some_and(|r| r.trusted()))
}

/// The user agreed to the phone that waits on this row.
pub fn allow(db: &Db, id: i64) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "UPDATE phones SET state = 'allowed' WHERE id = ?1 AND state = 'waiting'",
            [id],
        )
    })?;
    Ok(())
}

/// Keeps where phone `id` gets its alerts, as JSON; `None` ends them.
/// shortcut: the phones of a `shared` row have one place for all, so the last one that asked gets
/// the alerts; pairing them again gives each its own.
pub fn set_push(db: &Db, id: i64, push: Option<&str>) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "UPDATE phones SET push = ?2 WHERE id = ?1 AND state <> 'gone'",
            params![id, push],
        )
    })?;
    Ok(())
}

/// Keeps the time of the newest frame opened: after a restart, frames up to it stay refused
/// though their nonces are forgotten.
pub fn saw(db: &Db, id: i64, at: i64) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "UPDATE phones SET newest = max(newest, ?2) WHERE id = ?1",
            [id, at],
        )
    })?;
    Ok(())
}

/// Removes a phone: its key and alert address are deleted at once, and only the channel stays,
/// until the server has forgotten it too.
pub fn remove(db: &Db, id: i64) -> Result<(), StorageError> {
    let Some(row) = get(db, id)? else {
        return Ok(());
    };
    let channel = row.relay_key().map(|k| k.channel()).unwrap_or_default();
    db.with(|c| {
        c.execute(
            "UPDATE phones SET state = 'gone', key = ?2, phone = '', name = '', push = NULL
             WHERE id = ?1",
            params![id, channel],
        )
    })?;
    Ok(())
}

/// Removed phones whose channel the server has still to forget: id and channel.
pub fn gone(db: &Db) -> Result<Vec<(i64, String)>, StorageError> {
    db.with(|c| {
        c.prepare("SELECT id, key FROM phones WHERE state = 'gone'")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect()
    })
}

/// The server has forgotten this removed phone's channel: nothing of it is left.
pub fn forgotten(db: &Db, id: i64) -> Result<(), StorageError> {
    db.with(|c| c.execute("DELETE FROM phones WHERE id = ?1 AND state = 'gone'", [id]))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::test_db;

    /// A new row's id.
    fn added(db: &Db) -> i64 {
        add(db, &RelayKey::generate()).unwrap()
    }

    #[test]
    fn a_new_phone_waits_until_it_is_allowed() {
        let (_d, db) = test_db();
        let id = added(&db);
        assert!(!get(&db, id).unwrap().unwrap().trusted());
        // Nobody scanned the code yet: there is no phone to allow.
        allow(&db, id).unwrap();
        assert_eq!(get(&db, id).unwrap().unwrap().state, "open");
        assert!(!greet(&db, id, "a", Some("Pixel\n· Chrome")).unwrap());
        let row = get(&db, id).unwrap().unwrap();
        assert_eq!(
            (row.state.as_str(), row.name.as_str()),
            ("waiting", "Pixel· Chrome")
        );
        allow(&db, id).unwrap();
        assert!(greet(&db, id, "a", None).unwrap());
        assert_eq!(get(&db, id).unwrap().unwrap().name, "Pixel· Chrome");
    }

    /// A photo of the code on screen must not let a second phone in.
    #[test]
    fn a_second_phone_with_the_same_code_has_to_be_allowed_again() {
        let (_d, db) = test_db();
        let id = added(&db);
        greet(&db, id, "a", Some("iPhone")).unwrap();
        allow(&db, id).unwrap();
        set_push(&db, id, Some("{}")).unwrap();
        assert!(!greet(&db, id, "b", Some("Android")).unwrap());
        let row = get(&db, id).unwrap().unwrap();
        assert_eq!((row.trusted(), row.name.as_str()), (false, "Android"));
        assert_eq!(row.push, None);
    }

    #[test]
    fn removing_a_phone_deletes_its_key_and_keeps_only_the_channel_to_forget() {
        let (_d, db) = test_db();
        let (a, b) = (added(&db), added(&db));
        let row = get(&db, a).unwrap().unwrap();
        let channel = row.relay_key().unwrap().channel();
        remove(&db, a).unwrap();
        assert!(get(&db, a).unwrap().is_none());
        assert_eq!(
            list(&db).unwrap().iter().map(|r| r.id).collect::<Vec<_>>(),
            [b]
        );
        assert_eq!(gone(&db).unwrap(), [(a, channel)]);
        let left: String = db
            .with(|c| c.query_row("SELECT group_concat(key) FROM phones", [], |r| r.get(0)))
            .unwrap();
        assert!(!left.contains(&row.key));
        forgotten(&db, a).unwrap();
        assert!(gone(&db).unwrap().is_empty());
    }

    #[test]
    fn the_newest_frame_time_never_goes_back() {
        let (_d, db) = test_db();
        let id = added(&db);
        saw(&db, id, 9).unwrap();
        saw(&db, id, 5).unwrap();
        assert_eq!(get(&db, id).unwrap().unwrap().newest, 9);
    }

    /// The phones that shared one key go on working after the update.
    #[test]
    fn the_key_all_phones_shared_stays_as_one_trusted_row() {
        let c = rusqlite::Connection::open_in_memory().unwrap();
        for sql in &crate::storage::migrations::MIGRATIONS[..42] {
            c.execute_batch(sql).unwrap();
        }
        let key = RelayKey::generate().to_b64();
        c.execute(
            "INSERT INTO sync_secrets (name, value) VALUES ('relay_key', ?1)",
            [key.as_bytes()],
        )
        .unwrap();
        c.execute_batch(crate::storage::migrations::MIGRATIONS[42])
            .unwrap();
        let got: (String, String) = c
            .query_row("SELECT key, state FROM phones", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(got, (key, "shared".into()));
        let left: i64 = c
            .query_row("SELECT count(*) FROM sync_secrets", [], |r| r.get(0))
            .unwrap();
        assert_eq!(left, 0);
    }
}
