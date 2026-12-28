//! Nexum's own encrypted database (SQLCipher). Holds accounts, projects,
//! sessions, chat history, rules and usage; never any CLI credential.

pub mod key;
pub mod migrations;

use rusqlite::Connection;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicI64, Ordering};

/// Errors from the database layer. `code()` is what the UI translates.
#[derive(Debug, thiserror::Error)]
pub enum StorageError {
    #[error("database key unavailable: {0}")]
    KeyUnavailable(String),
    #[error("database key does not match")]
    WrongKey,
    /// A newer version of the app has changed it.
    #[error("the database has version {0}, and this app knows up to {latest}", latest = migrations::LATEST)]
    Newer(i64),
    #[error("still in use: {0}")]
    InUse(&'static str),
    /// A change the data model does not allow; the code says which.
    #[error("refused: {0}")]
    Refused(&'static str),
    #[error(transparent)]
    Sql(#[from] rusqlite::Error),
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

impl StorageError {
    /// Stable code for the frontend's translated error text.
    pub fn code(&self) -> &'static str {
        match self {
            Self::KeyUnavailable(_) => "storage.key_unavailable",
            Self::WrongKey => "storage.wrong_key",
            Self::Newer(_) => "storage.newer",
            Self::InUse(what) | Self::Refused(what) => what,
            Self::Sql(e) if e.sqlite_error_code() == Some(rusqlite::ErrorCode::DiskFull) => {
                "storage.full"
            }
            Self::Io(e) if e.kind() == std::io::ErrorKind::StorageFull => "storage.full",
            Self::Sql(_) => "storage.sql",
            Self::Io(_) => "storage.io",
        }
    }
}

/// An open, migrated database. One connection behind a mutex: Nexum's writes
/// are small and few, and SQLite serializes writers anyway.
pub struct Db {
    conn: Mutex<Connection>,
}

/// How long the copy made before an update stays.
const COPY_KEPT: std::time::Duration = std::time::Duration::from_secs(30 * 24 * 60 * 60);

impl Db {
    /// Opens (or creates) the database at `path` with `key` and migrates it.
    pub fn open(path: &Path, key: &[u8; 32]) -> Result<Db, StorageError> {
        let mut conn = Connection::open(path)?;
        // Raw-key form: the key is already 32 random bytes, so SQLCipher's
        // password KDF is skipped.
        conn.execute_batch(&format!("PRAGMA key = \"x'{}'\";", hex::encode(key)))?;
        // The first real read is where a wrong key shows up (SQLITE_NOTADB).
        if let Err(e) = conn.query_row("SELECT count(*) FROM sqlite_master", [], |r| {
            r.get::<_, i64>(0)
        }) {
            return Err(match e.sqlite_error_code() {
                Some(rusqlite::ErrorCode::NotADatabase) => StorageError::WrongKey,
                _ => e.into(),
            });
        }
        // Before anything is written: this version could spoil what it does not know.
        let version = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if version > migrations::LATEST {
            return Err(StorageError::Newer(version));
        }
        conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;")?;
        remove_old_copies(path);
        copy_before_update(&conn, path)?;
        migrate(&mut conn)?;
        Ok(Db {
            conn: Mutex::new(conn),
        })
    }

    /// Runs `f` with the connection.
    pub fn with<T>(
        &self,
        f: impl FnOnce(&Connection) -> rusqlite::Result<T>,
    ) -> Result<T, StorageError> {
        let conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        Ok(f(&conn)?)
    }
}

/// `path` with `suffix` after its whole name: `nexum.db` gives `nexum.db.v12`.
fn beside(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    name.into()
}

/// Copies a database that is about to be migrated to `<name>.v<its version>`,
/// encrypted with the same key, so the version before can be put back by hand.
/// When it can't be copied (a full disk), nothing is migrated.
fn copy_before_update(conn: &Connection, path: &Path) -> Result<(), StorageError> {
    let current: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if current == 0 || current >= migrations::LATEST {
        return Ok(());
    }
    // Under another name until it is whole: a copy that was cut off never looks like a good one.
    let part = beside(path, &format!(".v{current}.part"));
    conn.execute("VACUUM INTO ?1", [path_text(&part)?])?;
    std::fs::rename(&part, beside(path, &format!(".v{current}")))?;
    Ok(())
}

/// Removes the copies older than `COPY_KEPT` (they still hold chats deleted since) and those that
/// were cut off.
/// One that can't be removed now is tried again the next time.
fn remove_old_copies(path: &Path) {
    for version in 1..migrations::LATEST {
        let _ = std::fs::remove_file(beside(path, &format!(".v{version}.part")));
        let copy = beside(path, &format!(".v{version}"));
        let age = std::fs::metadata(&copy)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|at| at.elapsed().ok());
        if age.is_some_and(|age| age > COPY_KEPT) {
            let _ = std::fs::remove_file(&copy);
        }
    }
}

/// Applies every migration newer than the database's `user_version`, each in
/// its own transaction, following SQLite's table-rebuild procedure
/// (sqlite.org/lang_altertable.html#otheralter): foreign keys off while a
/// migration runs, so rebuilding a parent table doesn't cascade-delete its
/// children; `foreign_key_check` before each commit; foreign keys on again.
fn migrate(conn: &mut Connection) -> rusqlite::Result<()> {
    let current: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if current as usize >= migrations::MIGRATIONS.len() {
        return Ok(());
    }
    // The pragma is ignored inside a transaction, so it is set out here.
    conn.pragma_update(None, "foreign_keys", false)?;
    let result = (|| {
        for (i, sql) in migrations::MIGRATIONS
            .iter()
            .enumerate()
            .skip(current as usize)
        {
            let tx = conn.transaction()?;
            tx.execute_batch(sql)?;
            let broken: i64 =
                tx.query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| {
                    r.get(0)
                })?;
            if broken > 0 {
                // Dropping `tx` rolls this migration back.
                return Err(rusqlite::Error::SqliteFailure(
                    rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CONSTRAINT_FOREIGNKEY),
                    Some(format!("migration {} broke {broken} foreign keys", i + 1)),
                ));
            }
            tx.pragma_update(None, "user_version", i as i64 + 1)?;
            tx.commit()?;
        }
        Ok(())
    })();
    conn.pragma_update(None, "foreign_keys", true)?;
    result
}

impl Db {
    /// Runs `f` inside one transaction: committed if `f` succeeds, rolled
    /// back otherwise. Synced writes use it so the row change and its outbox
    /// entry land together.
    pub fn tx<T>(
        &self,
        f: impl FnOnce(&Connection) -> rusqlite::Result<T>,
    ) -> Result<T, StorageError> {
        let mut conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        let tx = conn.transaction()?;
        let v = f(&tx)?;
        tx.commit()?;
        Ok(v)
    }
}

/// Stores a path as text. Non-UTF-8 paths are refused rather than stored
/// lossily, which would point at a different folder later.
pub(crate) fn path_text(p: &std::path::Path) -> rusqlite::Result<&str> {
    p.to_str().ok_or_else(|| {
        rusqlite::Error::ToSqlConversionFailure(
            format!("path is not UTF-8: {}", p.display()).into(),
        )
    })
}

/// A serde unit enum (e.g. `ClientKind::Claude`) as its snake_case text.
pub(crate) fn enum_text<T: serde::Serialize>(v: &T) -> String {
    match serde_json::to_value(v) {
        Ok(serde_json::Value::String(s)) => s,
        other => panic!("not a unit enum: {other:?}"),
    }
}

/// Reads a serde unit enum back from its text.
pub(crate) fn enum_from<T: serde::de::DeserializeOwned>(s: &str) -> rusqlite::Result<T> {
    serde_json::from_value(serde_json::Value::String(s.to_string())).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))
    })
}

/// Reads a UUID stored as text.
pub(crate) fn uuid_from(s: &str) -> rusqlite::Result<uuid::Uuid> {
    uuid::Uuid::parse_str(s).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))
    })
}

/// How far the sync server's clock is ahead of this one, in milliseconds:
/// the latest skew the sync engine measured, or 0 when that is within 5
/// minutes or the server is behind.
static CLOCK_OFFSET_MS: AtomicI64 = AtomicI64::new(0);

/// Current time in Unix milliseconds, the unit every table uses. Includes the
/// sync clock offset, so a device whose clock runs behind doesn't stamp its
/// changes older than they are and lose every last-writer-wins race.
pub(crate) fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis() + CLOCK_OFFSET_MS.load(Ordering::Relaxed)
}

/// Sets the clock offset to the latest measured skew (negative counts as 0).
/// It can go down again (say, after NTP fixes the clock); stamps still never
/// go backwards per record, because `stamp_after` builds on the stored one.
pub(crate) fn set_clock_offset(ms: i64) {
    CLOCK_OFFSET_MS.store(ms.max(0), Ordering::Relaxed);
}

/// The stamp for a new version of a record whose stored version is `stored`:
/// now, but always after the stored one. A copy pulled from a device whose
/// clock runs ahead would otherwise outrank every local edit, and the server
/// would refuse them as older.
pub(crate) fn stamp_after(stored: Option<i64>) -> i64 {
    let now = now_ms();
    stored.map_or(now, |s| now.max(s + 1))
}

/// `stamp_after` the stored `updated_at` of the row of `table` whose
/// `key_col` is `key` (now, if there is no such row). `table` and `key_col`
/// are always literals from the store modules. Every enqueuing update uses it.
pub(crate) fn next_stamp(
    conn: &Connection,
    table: &str,
    key_col: &str,
    key: &str,
) -> rusqlite::Result<i64> {
    use rusqlite::OptionalExtension;
    let stored = conn
        .query_row(
            &format!("SELECT updated_at FROM {table} WHERE {key_col} = ?1"),
            [key],
            |r| r.get(0),
        )
        .optional()?;
    Ok(stamp_after(stored))
}

/// A fresh database in a temporary folder, for tests.
#[cfg(test)]
pub(crate) fn test_db() -> (tempfile::TempDir, Db) {
    let d = tempfile::tempdir().unwrap();
    let db = Db::open(&d.path().join("n.db"), &[7; 32]).unwrap();
    (d, db)
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: [u8; 32] = [7; 32];

    fn tables(db: &Db) -> Vec<String> {
        db.with(|c| {
            let mut st =
                c.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")?;
            st.query_map([], |r| r.get(0))?.collect()
        })
        .unwrap()
    }

    fn version(db: &Db) -> i64 {
        db.with(|c| c.query_row("PRAGMA user_version", [], |r| r.get(0)))
            .unwrap()
    }

    #[test]
    fn open_creates_schema() {
        let d = tempfile::tempdir().unwrap();
        let db = Db::open(&d.path().join("n.db"), &KEY).unwrap();
        for t in [
            "accounts",
            "layouts",
            "messages",
            "permission_rules",
            "projects",
            "queue_items",
            "sessions",
            "usage_snapshots",
        ] {
            assert!(tables(&db).contains(&t.to_string()), "missing {t}");
        }
        assert_eq!(version(&db), migrations::LATEST);
    }

    #[test]
    fn reopen_is_idempotent() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("n.db");
        drop(Db::open(&p, &KEY).unwrap());
        let db = Db::open(&p, &KEY).unwrap();
        assert_eq!(version(&db), migrations::LATEST);
    }

    #[test]
    fn file_is_encrypted() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("n.db");
        drop(Db::open(&p, &KEY).unwrap());
        let bytes = std::fs::read(&p).unwrap();
        assert!(bytes.len() >= 16);
        assert_ne!(&bytes[..16], b"SQLite format 3\0");
    }

    #[test]
    fn wrong_key_is_reported() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("n.db");
        drop(Db::open(&p, &KEY).unwrap());
        assert!(matches!(
            Db::open(&p, &[8; 32]),
            Err(StorageError::WrongKey)
        ));
    }

    #[test]
    fn existing_sessions_have_no_parent_after_migrating() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("n.db");
        {
            // A database from before side chats: migrated to 8, with one session.
            let mut c = Connection::open(&p).unwrap();
            c.execute_batch(&format!("PRAGMA key = \"x'{}'\";", hex::encode(KEY)))
                .unwrap();
            let tx = c.transaction().unwrap();
            for sql in &migrations::MIGRATIONS[..8] {
                tx.execute_batch(sql).unwrap();
            }
            tx.execute_batch(
                "INSERT INTO projects (id, name, path, created_at) VALUES ('p','p','/p',0);
                 INSERT INTO accounts (id, client, name, color, created_at) VALUES ('a','claude','a','#fff',0);
                 INSERT INTO sessions (id, project_id, account_id, client, title, mode, status, created_at)
                     VALUES ('s','p','a','claude','t','chat','idle',0);
                 PRAGMA user_version = 8;",
            )
            .unwrap();
            tx.commit().unwrap();
        }
        let db = Db::open(&p, &KEY).unwrap();
        let parent: Option<String> = db
            .with(|c| c.query_row("SELECT parent_session_id FROM sessions", [], |r| r.get(0)))
            .unwrap();
        assert_eq!(parent, None);
    }

    /// A database as version 12 left it (0.3.0), with one project.
    fn version_12(p: &Path) {
        let c = Connection::open(p).unwrap();
        c.execute_batch(&format!("PRAGMA key = \"x'{}'\";", hex::encode(KEY)))
            .unwrap();
        for sql in &migrations::MIGRATIONS[..12] {
            c.execute_batch(sql).unwrap();
        }
        c.execute_batch(
            "INSERT INTO projects (id, name, path, created_at) VALUES ('p','p','/p',0);
             PRAGMA user_version = 12;",
        )
        .unwrap();
    }

    #[test]
    fn an_older_database_is_copied_before_it_changes() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("n.db");
        version_12(&p);
        // What a copy that was cut off, and an earlier one, leave behind.
        std::fs::write(d.path().join("n.db.v12.part"), "cut").unwrap();
        std::fs::write(d.path().join("n.db.v12"), "old").unwrap();
        assert_eq!(version(&Db::open(&p, &KEY).unwrap()), migrations::LATEST);

        let copy = d.path().join("n.db.v12");
        assert_ne!(&std::fs::read(&copy).unwrap()[..16], b"SQLite format 3\0");
        let c = Connection::open(&copy).unwrap();
        c.execute_batch(&format!("PRAGMA key = \"x'{}'\";", hex::encode(KEY)))
            .unwrap();
        let kept: (i64, String) = c
            .query_row(
                "SELECT (SELECT user_version FROM pragma_user_version), name FROM projects",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(kept, (12, "p".into()));
        assert!(!d.path().join("n.db.v12.part").exists());
    }

    #[test]
    fn a_database_of_a_newer_version_is_refused_and_not_touched() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("n.db");
        version_12(&p);
        let c = Connection::open(&p).unwrap();
        c.execute_batch(&format!(
            "PRAGMA key = \"x'{}'\"; PRAGMA user_version = {};",
            hex::encode(KEY),
            migrations::LATEST + 1
        ))
        .unwrap();
        drop(c);
        let before = std::fs::read(&p).unwrap();
        let e = Db::open(&p, &KEY).err().unwrap();
        assert_eq!(e.code(), "storage.newer");
        assert_eq!(std::fs::read(&p).unwrap(), before);
        assert_eq!(std::fs::read_dir(d.path()).unwrap().count(), 1);
    }

    #[test]
    fn a_full_disk_is_named() {
        let sql = rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_FULL),
            None,
        );
        assert_eq!(StorageError::from(sql).code(), "storage.full");
        let io = std::io::Error::from(std::io::ErrorKind::StorageFull);
        assert_eq!(StorageError::from(io).code(), "storage.full");
    }

    #[test]
    fn a_new_or_current_database_is_not_copied() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("n.db");
        drop(Db::open(&p, &KEY).unwrap());
        drop(Db::open(&p, &KEY).unwrap());
        let names: Vec<_> = std::fs::read_dir(d.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .filter(|n| n.starts_with("n.db.v"))
            .collect();
        assert_eq!(names, Vec::<String>::new());
    }

    #[test]
    fn a_copy_goes_after_a_month_and_nothing_else_does() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("n.db");
        let old = std::time::SystemTime::now() - COPY_KEPT - std::time::Duration::from_secs(60);
        for (name, aged) in [
            ("n.db.v12", true),
            ("n.db.v20", false),
            ("n.db.v21.part", false),
            ("n.db.vault", true),
        ] {
            let f = std::fs::File::create(d.path().join(name)).unwrap();
            if aged {
                f.set_modified(old).unwrap();
            }
        }
        drop(Db::open(&p, &KEY).unwrap());
        assert!(!d.path().join("n.db.v12").exists());
        assert!(d.path().join("n.db.v20").exists());
        // Cut off: never a whole copy, whatever its age.
        assert!(!d.path().join("n.db.v21.part").exists());
        assert!(d.path().join("n.db.vault").exists());
    }

    #[test]
    fn chat_menu_migration_keeps_existing_sessions() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("n.db");
        {
            // A database from before the chat menu: migrated to 9, with one session.
            let mut c = Connection::open(&p).unwrap();
            c.execute_batch(&format!("PRAGMA key = \"x'{}'\";", hex::encode(KEY)))
                .unwrap();
            let tx = c.transaction().unwrap();
            for sql in &migrations::MIGRATIONS[..9] {
                tx.execute_batch(sql).unwrap();
            }
            tx.execute_batch(
                "INSERT INTO projects (id, name, path, created_at) VALUES ('p','p','/p',0);
                 INSERT INTO accounts (id, client, name, color, created_at) VALUES ('a','claude','a','#fff',0);
                 INSERT INTO sessions (id, project_id, account_id, client, title, mode, status, created_at)
                     VALUES ('s','p','a','claude','t','chat','idle',0);
                 PRAGMA user_version = 9;",
            )
            .unwrap();
            tx.commit().unwrap();
        }
        let db = Db::open(&p, &KEY).unwrap();
        let row: (bool, bool, Option<i64>, Option<String>, bool) = db
            .with(|c| {
                c.query_row(
                    "SELECT pinned, unread, archived_at, section_id, keep_awake FROM sessions",
                    [],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
                )
            })
            .unwrap();
        assert_eq!(row, (false, false, None, None, false));
        assert!(tables(&db).contains(&"sidebar_sections".to_string()));
    }

    #[test]
    fn what_was_said_before_the_index_is_found_too() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("n.db");
        let id = "01890000-0000-7000-8000-000000000001";
        {
            // A database from before the search index: migrated to 44, with two messages.
            let mut c = Connection::open(&p).unwrap();
            c.execute_batch(&format!("PRAGMA key = \"x'{}'\";", hex::encode(KEY)))
                .unwrap();
            let tx = c.transaction().unwrap();
            for sql in &migrations::MIGRATIONS[..44] {
                tx.execute_batch(sql).unwrap();
            }
            tx.execute_batch(&format!(
                r#"INSERT INTO projects (id, name, path, created_at) VALUES ('{id}','p','/p',0);
                 INSERT INTO accounts (id, client, name, color, created_at) VALUES ('{id}','claude','a','#fff',0);
                 INSERT INTO sessions (id, project_id, account_id, client, title, mode, status, created_at)
                     VALUES ('{id}','{id}','{id}','claude','t','chat','idle',0);
                 INSERT INTO messages VALUES ('m1','{id}',1,'user','user_message','{{"type":"user_message","text":"an old question"}}',0);
                 INSERT INTO messages VALUES ('m2','{id}',2,'assistant','error','{{"type":"error","message":"old trouble"}}',0);
                 PRAGMA user_version = 44;"#
            ))
            .unwrap();
            tx.commit().unwrap();
        }
        let db = Db::open(&p, &KEY).unwrap();
        let hits = crate::sessions::messages::search(&db, "old").unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].seq, 1);
    }

    #[test]
    fn messages_seq_is_unique_per_session() {
        let d = tempfile::tempdir().unwrap();
        let db = Db::open(&d.path().join("n.db"), &KEY).unwrap();
        let r = db.with(|c| {
            c.execute_batch(
                "INSERT INTO projects (id, name, path, created_at) VALUES ('p','p','/p',0);
                 INSERT INTO accounts (id, client, name, color, created_at) VALUES ('a','claude','a','#fff',0);
                 INSERT INTO sessions (id, project_id, account_id, client, title, mode, status, created_at)
                     VALUES ('s','p','a','claude','t','chat','idle',0);
                 INSERT INTO messages VALUES ('m1','s',1,'assistant','text','{}',0);",
            )?;
            c.execute("INSERT INTO messages VALUES ('m2','s',1,'assistant','text','{}',0)", [])
        });
        assert!(r.is_err(), "duplicate seq accepted");
    }
}
