//! The saved logins, in Nexum's encrypted database: which site, profile and name each password
//! belongs to, the sites the user never wants to be asked about, and what goes to the user's
//! other devices (nothing, until they turn it on).

use crate::storage::{Db, StorageError, next_stamp, now_ms};
use crate::sync::SyncError;
use crate::sync::outbox::{self, RecordKind};
use crate::sync::records::{self, Applied};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::fmt;
use tauri::Url;
use uuid::Uuid;

/// The site that stands for all of them in the list of sites left alone.
pub const EVERYWHERE: &str = "";
/// `sync_state` key holding "1" while logins go to the user's other devices.
const SYNC_KEY: &str = "logins_sync";
/// The longest address, and the longest name or password.
const URL_MAX: usize = 2048;
pub const TEXT_MAX: usize = 1000;

/// A saved login as the interface lists it: never its password.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename = "BrowserLogin")] // The UI's name for it; never reaches the JSON.
pub struct Login {
    pub id: String,
    pub profile: String,
    /// Scheme, host and port: the only place it fills.
    pub origin: String,
    /// Empty when the site asked for none.
    pub username: String,
}

/// A login to save, or a change to `id`.
#[derive(Clone, Deserialize, specta::Type)]
#[serde(rename = "BrowserLoginInput", deny_unknown_fields)]
pub struct Input {
    pub id: Option<String>,
    pub profile: String,
    pub url: String,
    pub username: String,
    /// None leaves the one it has.
    pub password: Option<String>,
}

/// A login with its password.
#[derive(Clone, PartialEq, Eq)]
pub struct Kept {
    pub id: String,
    pub username: String,
    pub password: String,
}

/// Never the password: it must not reach a log.
impl fmt::Debug for Kept {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Kept({} {})", self.id, self.username)
    }
}

/// A login read from a file or written to one.
#[derive(Clone)]
pub struct Row {
    pub url: String,
    pub username: String,
    pub password: String,
}

/// What an import did: conflicts have another password here, which stays.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename = "LoginsImported")]
pub struct Merged {
    pub imported: u32,
    pub duplicates: u32,
    pub conflicts: u32,
    pub invalid: u32,
}

/// A login's body in sync. The profile goes by name: its id is this device's own.
#[derive(Serialize, Deserialize, specta::Type)]
pub(crate) struct LoginFields {
    profile_name: String,
    origin: String,
    username: String,
    password: String,
    created_at: i64,
}

/// `https://host[:port]` of a web address, also one typed without `https://`; none for the rest.
pub fn origin_of(url: &str) -> Option<String> {
    let url = url.trim();
    let bare = !url.contains("://");
    if url.len() > URL_MAX || (bare && url.contains('@')) {
        return None;
    }
    let parsed = if bare {
        Url::parse(&format!("https://{url}"))
    } else {
        Url::parse(url)
    };
    let parsed = parsed
        .ok()
        .filter(|u| matches!(u.scheme(), "http" | "https"))?;
    let host = parsed.host_str()?;
    // Several addresses joined by commas would make one site that doesn't exist.
    if host.contains(',') || (bare && !host.contains('.') && host != "localhost") {
        return None;
    }
    Some(parsed.origin().ascii_serialization())
}

/// Every saved login, by site and name.
pub fn list(db: &Db) -> Result<Vec<Login>, StorageError> {
    db.with(|c| {
        c.prepare(
            "SELECT id, profile_id, origin, username FROM browser_logins
             ORDER BY origin, username COLLATE NOCASE",
        )?
        .query_map([], |r| {
            Ok(Login {
                id: r.get(0)?,
                profile: r.get(1)?,
                origin: r.get(2)?,
                username: r.get(3)?,
            })
        })?
        .collect()
    })
}

/// The logins that fill on a page of `origin` in `profile`.
pub fn for_page(db: &Db, profile: &str, origin: &str) -> Result<Vec<Kept>, StorageError> {
    db.with(|c| {
        c.prepare(
            "SELECT id, username, password FROM browser_logins
             WHERE profile_id = ?1 AND origin = ?2",
        )?
        .query_map([profile, origin], |r| {
            Ok(Kept {
                id: r.get(0)?,
                username: r.get(1)?,
                password: r.get(2)?,
            })
        })?
        .collect()
    })
}

/// The password of login `id`.
pub fn password(db: &Db, id: &str) -> Result<Option<String>, StorageError> {
    db.with(|c| {
        c.query_row(
            "SELECT password FROM browser_logins WHERE id = ?1",
            [id],
            |r| r.get(0),
        )
        .optional()
    })
}

/// Every login with its password, to write them to a file.
pub fn rows(db: &Db) -> Result<Vec<Row>, StorageError> {
    db.with(|c| {
        c.prepare(
            "SELECT origin, username, password FROM browser_logins ORDER BY origin, username",
        )?
        .query_map([], |r| {
            Ok(Row {
                url: r.get(0)?,
                username: r.get(1)?,
                password: r.get(2)?,
            })
        })?
        .collect()
    })
}

/// The login of `profile` for `origin` called `username`, with its password.
fn find(
    c: &Connection,
    profile: &str,
    origin: &str,
    username: &str,
) -> rusqlite::Result<Option<(String, String)>> {
    c.query_row(
        "SELECT id, password FROM browser_logins
         WHERE profile_id = ?1 AND origin = ?2 AND username = ?3",
        [profile, origin, username],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
}

/// Adds a login and queues it for the other devices.
fn insert(
    c: &Connection,
    profile: &str,
    origin: &str,
    username: &str,
    password: &str,
) -> rusqlite::Result<String> {
    let id = Uuid::now_v7();
    c.execute(
        "INSERT INTO browser_logins
             (id, profile_id, origin, username, password, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
        params![
            id.to_string(),
            profile,
            origin,
            username,
            password,
            now_ms()
        ],
    )?;
    queue(c, id, false)?;
    Ok(id.to_string())
}

/// Queues login `id` for the other devices, if they get any.
fn queue(c: &Connection, id: Uuid, deleted: bool) -> rusqlite::Result<()> {
    if syncs_in(c)? {
        outbox::enqueue(c, id, RecordKind::Login, deleted)?;
    }
    Ok(())
}

/// Saves a new login, or changes one, and returns its id.
pub fn save(db: &Db, new: &Input) -> Result<String, StorageError> {
    let refused = |code| Err(StorageError::Refused(code));
    let Some(origin) = origin_of(&new.url) else {
        return refused("browser.login_site");
    };
    let password = new.password.as_deref().filter(|p| !p.is_empty());
    let long = |text: &str| text.chars().count() > TEXT_MAX;
    if (new.id.is_none() && password.is_none()) || password.is_some_and(long) {
        return refused("browser.login_password");
    }
    if long(&new.username) {
        return refused("browser.login_name");
    }
    let id = new.id.as_deref();
    let saved = db.tx(|c| {
        let twin = find(c, &new.profile, &origin, &new.username)?;
        if twin.is_some_and(|(other, _)| Some(other.as_str()) != id) {
            return Ok(None);
        }
        let Some(id) = id else {
            let password = password.unwrap_or_default();
            return insert(c, &new.profile, &origin, &new.username, password).map(Some);
        };
        c.execute(
            "UPDATE browser_logins SET origin = ?2, username = ?3,
                 password = COALESCE(?4, password), updated_at = ?5 WHERE id = ?1",
            params![
                id,
                origin,
                new.username,
                password,
                next_stamp(c, "browser_logins", "id", id)?
            ],
        )?;
        if let Ok(uuid) = Uuid::parse_str(id) {
            queue(c, uuid, false)?;
        }
        Ok(Some(id.to_string()))
    })?;
    saved.ok_or(StorageError::Refused("browser.login_exists"))
}

/// Deletes logins, also on the other devices when they are synced.
pub fn remove(db: &Db, ids: &[String]) -> Result<(), StorageError> {
    db.tx(|c| {
        for id in ids {
            if let Ok(uuid) = Uuid::parse_str(id) {
                // Before the DELETE: the marker's stamp builds on the row's version.
                queue(c, uuid, true)?;
            }
            c.execute("DELETE FROM browser_logins WHERE id = ?1", [id])?;
        }
        Ok(())
    })
}

/// Adds the logins `profile` doesn't have. One with another password here is left as it is.
pub fn merge(db: &Db, profile: &str, rows: &[Row]) -> Result<Merged, StorageError> {
    db.tx(|c| {
        let mut done = Merged::default();
        for row in rows {
            let origin = origin_of(&row.url).filter(|_| !row.password.is_empty());
            let Some(origin) = origin else {
                done.invalid += 1;
                continue;
            };
            match find(c, profile, &origin, &row.username)? {
                Some((_, password)) if password == row.password => done.duplicates += 1,
                Some(_) => done.conflicts += 1,
                None => {
                    insert(c, profile, &origin, &row.username, &row.password)?;
                    done.imported += 1;
                }
            }
        }
        Ok(done)
    })
}

/// Whether to offer saving a login of `origin`.
pub fn offers(db: &Db, origin: &str) -> Result<bool, StorageError> {
    db.with(|c| {
        c.query_row(
            "SELECT NOT EXISTS (SELECT 1 FROM browser_never WHERE origin IN ('', ?1))",
            [origin],
            |r| r.get(0),
        )
    })
}

/// Offers to save logins of `origin` (or `EVERYWHERE`) again, or no more.
pub fn set_offers(db: &Db, origin: &str, on: bool) -> Result<(), StorageError> {
    let sql = if on {
        "DELETE FROM browser_never WHERE origin = ?1"
    } else {
        "INSERT OR IGNORE INTO browser_never (origin) VALUES (?1)"
    };
    db.with(|c| c.execute(sql, [origin]))?;
    Ok(())
}

/// The sites left alone, `EVERYWHERE` first.
pub fn never(db: &Db) -> Result<Vec<String>, StorageError> {
    db.with(|c| {
        c.prepare("SELECT origin FROM browser_never ORDER BY origin")?
            .query_map([], |r| r.get(0))?
            .collect()
    })
}

/// `syncs` inside a transaction.
pub(crate) fn syncs_in(c: &Connection) -> rusqlite::Result<bool> {
    let on: Option<String> = c
        .query_row(
            "SELECT value FROM sync_state WHERE key = ?1",
            [SYNC_KEY],
            |r| r.get(0),
        )
        .optional()?;
    Ok(on.as_deref() == Some("1"))
}

/// Whether logins go to the user's other devices.
pub fn syncs(db: &Db) -> Result<bool, StorageError> {
    db.with(syncs_in)
}

/// Turns that on or off. On sends what is here and takes what the other devices sent before;
/// off leaves every device what it has.
pub fn set_syncs(db: &Db, on: bool) -> Result<(), StorageError> {
    db.tx(|c| {
        c.execute(
            "INSERT INTO sync_state (key, value) VALUES (?1, ?2)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            [SYNC_KEY, if on { "1" } else { "0" }],
        )?;
        if !on {
            c.execute("DELETE FROM sync_outbox WHERE kind = 'login'", [])?;
            return Ok(());
        }
        let ids: Vec<String> = c
            .prepare("SELECT id FROM browser_logins")?
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        for id in ids.iter().filter_map(|id| Uuid::parse_str(id).ok()) {
            queue(c, id, false)?;
        }
        // Parked by `receive`: the next round of sync tries these again.
        c.execute(
            "UPDATE OR IGNORE sync_state SET key = 'orphan:' || substr(key, 9)
             WHERE key LIKE 'unknown:%' AND json_valid(value)
               AND json_extract(value, '$.body.kind') = 'login'",
            [],
        )?;
        Ok(())
    })
}

/// Login `id` as sync sends it.
pub(crate) fn fields(c: &Connection, id: &str) -> rusqlite::Result<Option<LoginFields>> {
    c.query_row(
        "SELECT p.name, l.origin, l.username, l.password, l.created_at
         FROM browser_logins l JOIN browser_profiles p ON p.id = l.profile_id WHERE l.id = ?1",
        [id],
        |r| {
            Ok(LoginFields {
                profile_name: r.get(0)?,
                origin: r.get(1)?,
                username: r.get(2)?,
                password: r.get(3)?,
                created_at: r.get(4)?,
            })
        },
    )
    .optional()
}

/// Takes login `id`, changed at `t` on another device. Waits (parked) while logins aren't
/// synced here. Two devices may have saved the same login: the newer one stays, everywhere.
pub(crate) fn receive(
    c: &Connection,
    id: Uuid,
    t: i64,
    f: LoginFields,
) -> Result<Applied, SyncError> {
    if !syncs_in(c)? || origin_of(&f.origin).as_ref() != Some(&f.origin) {
        return Ok(Applied::Unknown);
    }
    let key = id.to_string();
    let here: Option<(String, i64)> = c
        .query_row(
            "SELECT profile_id, updated_at FROM browser_logins WHERE id = ?1",
            [&key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let profile = match here {
        Some((_, stamp)) if stamp >= t => return Ok(Applied::Unchanged),
        Some((profile, _)) => profile,
        None => c.query_row(
            "SELECT id FROM browser_profiles WHERE name = ?1 OR id = 'default'
             ORDER BY name != ?1, created_at LIMIT 1",
            [&f.profile_name],
            |r| r.get(0),
        )?,
    };
    if let Some((twin, _)) = find(c, &profile, &f.origin, &f.username)?.filter(|(o, _)| *o != key) {
        let other = Uuid::parse_str(&twin).map_err(|e| SyncError::Invalid(e.to_string()))?;
        let stamp = records::version(c, other, RecordKind::Login)?.unwrap_or(0);
        if (stamp, &twin) >= (t, &key) {
            return Ok(Applied::Unchanged);
        }
        queue(c, other, true)?;
        c.execute("DELETE FROM browser_logins WHERE id = ?1", [&twin])?;
    }
    c.execute(
        "INSERT INTO browser_logins
             (id, profile_id, origin, username, password, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT (id) DO UPDATE SET origin = excluded.origin, username = excluded.username,
             password = excluded.password, updated_at = excluded.updated_at",
        params![
            key,
            profile,
            f.origin,
            f.username,
            f.password,
            f.created_at,
            t
        ],
    )?;
    Ok(Applied::Written)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::test_db;
    use crate::sync::records::{self, Applied, Body, RemoteRecord};

    /// Saves a login of a.com in the default profile and returns its id.
    fn add(db: &Db, username: &str, password: &str) -> String {
        let new = Input {
            id: None,
            profile: "default".into(),
            url: "https://a.com/login?x=1".into(),
            username: username.into(),
            password: Some(password.into()),
        };
        save(db, &new).unwrap()
    }

    /// The usernames and passwords for https://a.com in the default profile.
    fn saved(db: &Db) -> Vec<(String, String)> {
        let all = for_page(db, "default", "https://a.com").unwrap();
        all.into_iter().map(|k| (k.username, k.password)).collect()
    }

    /// Adds a profile and returns its id.
    fn profile(db: &Db, name: &str) -> String {
        let id = Uuid::now_v7().to_string();
        db.with(|c| {
            c.execute(
                "INSERT INTO browser_profiles (id, name, created_at) VALUES (?1, ?2, 1)",
                [&id, name],
            )
        })
        .unwrap();
        id
    }

    /// `id` as another device receives it.
    fn sent(db: &Db, id: &str) -> (RemoteRecord, Body) {
        let id = Uuid::parse_str(id).unwrap();
        let body = db
            .with(|c| Ok(records::encode(c, id, RecordKind::Login, Uuid::nil())))
            .unwrap()
            .unwrap();
        let remote = RemoteRecord {
            id,
            epoch: 1,
            updated_at: body.updated_at,
            deleted: false,
            sealed: vec![],
        };
        (remote, body)
    }

    /// Applies a record another device sent.
    fn receive(db: &Db, (remote, body): (RemoteRecord, Body)) -> Applied {
        db.tx(|c| Ok(records::apply(c, std::path::Path::new("."), remote, body)))
            .unwrap()
            .unwrap()
    }

    /// The records waiting to be sent: id and whether it is a deletion.
    fn queued(db: &Db) -> Vec<(String, bool)> {
        db.with(|c| {
            c.prepare("SELECT record_id, deleted FROM sync_outbox ORDER BY record_id")?
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect()
        })
        .unwrap()
    }

    #[test]
    fn a_login_belongs_to_the_exact_site_and_profile_it_was_saved_for() {
        let (_d, db) = test_db();
        add(&db, "lucia", "one");
        assert_eq!(list(&db).unwrap()[0].origin, "https://a.com");
        assert_eq!(saved(&db), [("lucia".to_string(), "one".to_string())]);
        for other in [
            "http://a.com",
            "https://a.com:8443",
            "https://www.a.com",
            "https://a.com.evil.com",
        ] {
            assert!(for_page(&db, "default", other).unwrap().is_empty());
        }
        assert!(for_page(&db, "w1", "https://a.com").unwrap().is_empty());
    }

    #[test]
    fn only_web_addresses_have_an_origin() {
        assert_eq!(origin_of("https://A.com:443/x").unwrap(), "https://a.com");
        assert_eq!(origin_of("http://a.com:80").unwrap(), "http://a.com");
        assert_eq!(origin_of("a.com/login").unwrap(), "https://a.com");
        assert_eq!(
            origin_of("localhost:3000").unwrap(),
            "https://localhost:3000"
        );
        for bad in [
            "",
            " ",
            "android://x@app",
            "file:///etc",
            "javascript:1",
            "a b",
        ] {
            assert_eq!(origin_of(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_login_can_be_changed_but_not_into_another_one() {
        let (_d, db) = test_db();
        let id = add(&db, "lucia", "one");
        add(&db, "work", "two");
        let mut change = Input {
            id: Some(id.clone()),
            profile: "default".into(),
            url: "https://a.com".into(),
            username: "lucia2".into(),
            password: None,
        };
        assert_eq!(save(&db, &change).unwrap(), id);
        // Without a new password the old one stays.
        assert_eq!(password(&db, &id).unwrap().as_deref(), Some("one"));
        change.username = "work".into();
        assert_eq!(
            save(&db, &change).unwrap_err().code(),
            "browser.login_exists"
        );
        change.id = None;
        change.username = "new".into();
        assert_eq!(
            save(&db, &change).unwrap_err().code(),
            "browser.login_password"
        );
        change.url = "ftp://a.com".into();
        assert_eq!(save(&db, &change).unwrap_err().code(), "browser.login_site");
        assert_eq!(saved(&db).len(), 2);
    }

    #[test]
    fn an_import_adds_what_is_new_and_never_replaces_a_password() {
        let (_d, db) = test_db();
        add(&db, "lucia", "one");
        let row = |url: &str, username: &str, password: &str| Row {
            url: url.into(),
            username: username.into(),
            password: password.into(),
        };
        let rows = [
            row("https://a.com/x", "lucia", "one"),
            row("https://a.com", "lucia", "other"),
            row("https://b.com", "", "pw"),
            row("https://b.com", "", "pw"),
            row("android://x@app", "x", "pw"),
            row("https://c.com", "x", ""),
        ];
        let done = merge(&db, "default", &rows).unwrap();
        let want = Merged {
            imported: 1,
            duplicates: 2,
            conflicts: 1,
            invalid: 2,
        };
        assert_eq!(done, want);
        assert_eq!(saved(&db), [("lucia".to_string(), "one".to_string())]);
    }

    #[test]
    fn a_site_or_every_site_can_be_left_alone() {
        let (_d, db) = test_db();
        assert!(offers(&db, "https://a.com").unwrap());
        set_offers(&db, "https://a.com", false).unwrap();
        assert!(!offers(&db, "https://a.com").unwrap());
        assert!(offers(&db, "https://b.com").unwrap());
        set_offers(&db, EVERYWHERE, false).unwrap();
        assert!(!offers(&db, "https://b.com").unwrap());
        assert_eq!(never(&db).unwrap(), ["", "https://a.com"]);
        set_offers(&db, EVERYWHERE, true).unwrap();
        set_offers(&db, "https://a.com", true).unwrap();
        assert!(offers(&db, "https://a.com").unwrap());
    }

    #[test]
    fn nothing_is_sent_to_other_devices_until_the_user_asks() {
        let (_d, db) = test_db();
        db.with(|c| outbox::set_enabled(c, true)).unwrap();
        let id = add(&db, "lucia", "one");
        db.with(crate::sync::merge::enqueue_existing).unwrap();
        assert!(!syncs(&db).unwrap());
        assert_eq!(queued(&db), []);
        // Turned on, what is here goes out, and so does each change.
        set_syncs(&db, true).unwrap();
        assert_eq!(queued(&db), [(id.clone(), false)]);
        remove(&db, std::slice::from_ref(&id)).unwrap();
        assert_eq!(queued(&db), [(id, true)]);
        // Off again: what stays on the other devices is theirs.
        set_syncs(&db, false).unwrap();
        let id = add(&db, "work", "two");
        remove(&db, &[id]).unwrap();
        assert_eq!(queued(&db), []);
    }

    #[test]
    fn a_login_reaches_another_device_only_where_it_is_wanted_there_too() {
        let ((_d1, a), (_d2, b)) = (test_db(), test_db());
        let id = add(&a, "lucia", "one");
        assert_eq!(receive(&b, sent(&a, &id)), Applied::Unknown);
        assert!(list(&b).unwrap().is_empty());
        set_syncs(&b, true).unwrap();
        // What waited is taken with the next round of sync.
        b.tx(|c| Ok(records::retry_orphans(c, std::path::Path::new("."))))
            .unwrap()
            .unwrap();
        assert_eq!(saved(&b), [("lucia".to_string(), "one".to_string())]);
    }

    #[test]
    fn a_device_that_does_not_sync_logins_keeps_its_own() {
        let ((_d1, a), (_d2, b)) = (test_db(), test_db());
        set_syncs(&b, true).unwrap();
        let id = add(&a, "lucia", "one");
        receive(&b, sent(&a, &id));
        set_syncs(&b, false).unwrap();
        let (mut remote, _) = sent(&a, &id);
        remote.updated_at += 10;
        remote.deleted = true;
        let gone = records::encode_deleted(RecordKind::Login, remote.updated_at);
        assert_eq!(
            receive(&b, (remote.clone(), gone.clone())),
            Applied::Unchanged
        );
        assert_eq!(saved(&b).len(), 1);
        set_syncs(&b, true).unwrap();
        assert_eq!(receive(&b, (remote, gone)), Applied::Deleted);
    }

    #[test]
    fn the_same_login_made_on_two_devices_becomes_one_with_the_newest_password() {
        let ((_d1, a), (_d2, b)) = (test_db(), test_db());
        for db in [&a, &b] {
            db.with(|c| outbox::set_enabled(c, true)).unwrap();
            set_syncs(db, true).unwrap();
        }
        let old = add(&a, "lucia", "old");
        std::thread::sleep(std::time::Duration::from_millis(3));
        let new = add(&b, "lucia", "new");
        assert_eq!(receive(&b, sent(&a, &old)), Applied::Unchanged);
        assert_eq!(receive(&a, sent(&b, &new)), Applied::Written);
        for db in [&a, &b] {
            assert_eq!(saved(db), [("lucia".to_string(), "new".to_string())]);
            assert_eq!(list(db).unwrap()[0].id, new);
        }
        // The older one is taken off the server by the device that had it.
        assert!(queued(&a).contains(&(old, true)));
    }

    #[test]
    fn a_login_goes_to_the_profile_of_the_same_name_or_the_default_one() {
        let ((_d1, a), (_d2, b), (_d3, c)) = (test_db(), test_db(), test_db());
        let mut ids = Vec::new();
        for db in [&a, &b, &c] {
            set_syncs(db, true).unwrap();
        }
        for db in [&a, &b] {
            ids.push(profile(db, "Work"));
        }
        let new = Input {
            id: None,
            profile: ids[0].clone(),
            url: "https://a.com".into(),
            username: "lucia".into(),
            password: Some("one".into()),
        };
        let id = save(&a, &new).unwrap();
        receive(&b, sent(&a, &id));
        receive(&c, sent(&a, &id));
        assert_eq!(list(&b).unwrap()[0].profile, ids[1]);
        assert_eq!(list(&c).unwrap()[0].profile, "default");
    }

    #[test]
    fn a_profile_takes_its_logins_with_it_on_this_device_only() {
        let (_d, db) = test_db();
        db.with(|c| outbox::set_enabled(c, true)).unwrap();
        set_syncs(&db, true).unwrap();
        let id = profile(&db, "Work");
        let new = Input {
            id: None,
            profile: id.clone(),
            url: "https://a.com".into(),
            username: "lucia".into(),
            password: Some("one".into()),
        };
        save(&db, &new).unwrap();
        db.with(|c| c.execute("DELETE FROM browser_profiles WHERE id = ?1", [&id]))
            .unwrap();
        assert!(list(&db).unwrap().is_empty());
        assert!(queued(&db).iter().all(|(_, deleted)| !deleted));
    }

    #[test]
    fn a_password_never_shows_in_a_log() {
        let kept = Kept {
            id: "1".into(),
            username: "lucia".into(),
            password: "hunter2".into(),
        };
        assert!(!format!("{kept:?}").contains("hunter2"));
    }
}
