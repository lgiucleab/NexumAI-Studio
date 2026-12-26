//! What is kept of the Browser's profiles, in Nexum's encrypted database: their names and the
//! cookies that outlive the app. Everything else a site stores stays in memory.

use crate::storage::{Db, StorageError};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fmt;

/// The profile every install has. It can't be removed.
pub const DEFAULT: &str = "default";
/// The longest profile name, in characters.
const NAME_MAX: usize = 60;

/// A profile: a set of sign-ins of its own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename = "BrowserProfile")] // The UI's name for it; never reaches the JSON.
pub struct Profile {
    pub id: String,
    /// Empty for the default one, which the interface names.
    pub name: String,
    /// What was last imported into it.
    pub imported: Option<Imported>,
}

/// Where cookies were last imported from, and which sites'.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename = "BrowserImported")]
pub struct Imported {
    /// The Chrome profile's folder; none for a file.
    pub chrome: Option<String>,
    /// The Chrome profile's or the file's name.
    pub name: String,
    pub sites: Vec<String>,
    /// When, in milliseconds since 1970.
    #[specta(type = i32)]
    pub at: i64,
}

/// Which requests from other sites carry a cookie.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SameSite {
    Lax,
    Strict,
    None,
}

impl SameSite {
    /// The word it is stored as.
    pub fn word(self) -> &'static str {
        match self {
            Self::Lax => "lax",
            Self::Strict => "strict",
            Self::None => "none",
        }
    }

    /// The one `word` stands for; none for anything else.
    pub fn from_word(word: &str) -> Option<Self> {
        [Self::Lax, Self::Strict, Self::None]
            .into_iter()
            .find(|s| s.word() == word)
    }
}

/// A site's cookie, the same on every system.
#[derive(Clone, PartialEq, Eq)]
pub struct Cookie {
    /// With a leading dot, its subdomains get it too.
    pub domain: String,
    pub path: String,
    pub name: String,
    pub value: String,
    /// Seconds since 1970; none ends with the app, and is never kept.
    pub expires: Option<i64>,
    pub secure: bool,
    pub http_only: bool,
    pub same_site: Option<SameSite>,
}

/// Never the value: a cookie is often a sign-in, and must not reach a log.
impl fmt::Debug for Cookie {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Cookie({} {} {})", self.domain, self.path, self.name)
    }
}

/// What tells one cookie from another: domain, path and name.
pub type Key = (String, String, String);

impl Cookie {
    /// Its key.
    pub fn key(&self) -> Key {
        (self.domain.clone(), self.path.clone(), self.name.clone())
    }
}

/// Every profile, the default first, then the oldest.
pub fn list(db: &Db) -> Result<Vec<Profile>, StorageError> {
    db.with(|c| {
        c.prepare(
            "SELECT id, name, imported FROM browser_profiles ORDER BY id != 'default', created_at, rowid",
        )?
        .query_map([], |r| {
            Ok(Profile {
                id: r.get(0)?,
                name: r.get(1)?,
                imported: r
                    .get::<_, Option<String>>(2)?
                    .and_then(|json| serde_json::from_str(&json).ok()),
            })
        })?
        .collect()
    })
}

/// Adds a profile called `name`.
pub fn add(db: &Db, name: &str) -> Result<Profile, StorageError> {
    let name: String = name.trim().chars().take(NAME_MAX).collect();
    if name.is_empty() {
        return Err(StorageError::Refused("browser.profile_name"));
    }
    let profile = Profile {
        id: uuid::Uuid::now_v7().to_string(),
        name,
        imported: None,
    };
    db.with(|c| {
        c.execute(
            "INSERT INTO browser_profiles (id, name, created_at) VALUES (?1, ?2, ?3)",
            params![
                profile.id,
                profile.name,
                chrono::Utc::now().timestamp_millis()
            ],
        )
    })?;
    Ok(profile)
}

/// Removes profile `id` and its cookies.
pub fn remove(db: &Db, id: &str) -> Result<(), StorageError> {
    if id == DEFAULT {
        return Err(StorageError::Refused("browser.profile_default"));
    }
    db.with(|c| c.execute("DELETE FROM browser_profiles WHERE id = ?1", [id]))?;
    Ok(())
}

/// `id`, or the default when that profile is gone.
pub fn existing(db: &Db, id: &str) -> Result<String, StorageError> {
    let found = db.with(|c| {
        c.query_row("SELECT id FROM browser_profiles WHERE id = ?1", [id], |r| {
            r.get(0)
        })
        .optional()
    })?;
    Ok(found.unwrap_or_else(|| DEFAULT.to_string()))
}

/// The cookies kept for `profile` that have not expired at `now`.
pub fn cookies(db: &Db, profile: &str, now: i64) -> Result<Vec<Cookie>, StorageError> {
    db.with(|c| {
        c.prepare_cached(
            "SELECT domain, path, name, value, expires, secure, http_only, same_site
             FROM browser_cookies WHERE profile_id = ?1 AND expires > ?2",
        )?
        .query_map(params![profile, now], |r| {
            Ok(Cookie {
                domain: r.get(0)?,
                path: r.get(1)?,
                name: r.get(2)?,
                value: r.get(3)?,
                expires: r.get(4)?,
                secure: r.get(5)?,
                http_only: r.get(6)?,
                same_site: r
                    .get::<_, Option<String>>(7)?
                    .and_then(|w| SameSite::from_word(&w)),
            })
        })?
        .collect()
    })
}

/// Writes `cookies` over the ones `profile` has; those without an end are left out.
fn put(c: &Connection, profile: &str, cookies: &[&Cookie]) -> rusqlite::Result<()> {
    let mut insert = c.prepare_cached(
        "INSERT OR REPLACE INTO browser_cookies
         (profile_id, domain, path, name, value, expires, secure, http_only, same_site)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
    )?;
    for k in cookies.iter().filter(|k| k.expires.is_some()) {
        insert.execute(params![
            profile,
            k.domain,
            k.path,
            k.name,
            k.value,
            k.expires,
            k.secure,
            k.http_only,
            k.same_site.map(SameSite::word)
        ])?;
    }
    Ok(())
}

/// Keeps `cookies` for `profile` beside the ones it has.
pub fn merge(db: &Db, profile: &str, cookies: &[Cookie]) -> Result<(), StorageError> {
    db.tx(|c| put(c, profile, &cookies.iter().collect::<Vec<_>>()))
}

/// Records what was imported into `profile`. More sites of the same Chrome profile join the
/// ones it has, so that Refresh covers them all.
pub fn set_imported(db: &Db, profile: &str, mut new: Imported) -> Result<(), StorageError> {
    let before = list(db)?.into_iter().find(|p| p.id == profile);
    if let Some(old) = before.and_then(|p| p.imported)
        && new.chrome.is_some()
        && old.chrome == new.chrome
    {
        new.sites.extend(old.sites);
    }
    new.sites.sort();
    new.sites.dedup();
    let json = serde_json::json!(new).to_string();
    db.with(|c| {
        c.execute(
            "UPDATE browser_profiles SET imported = ?2 WHERE id = ?1",
            [profile, &json],
        )
    })?;
    Ok(())
}

/// Forgets every cookie of `profile`, and that some were imported.
pub fn clear(db: &Db, profile: &str) -> Result<(), StorageError> {
    db.tx(|c| {
        c.execute(
            "DELETE FROM browser_cookies WHERE profile_id = ?1",
            [profile],
        )?;
        c.execute(
            "UPDATE browser_profiles SET imported = NULL WHERE id = ?1",
            [profile],
        )?;
        Ok(())
    })
}

/// `cookies` that outlive the app, by key.
pub fn lasting(cookies: Vec<Cookie>) -> HashMap<Key, Cookie> {
    cookies
        .into_iter()
        .filter(|k| k.expires.is_some())
        .map(|k| (k.key(), k))
        .collect()
}

/// Makes what is kept for `profile` go from `before` to `after`, writing only what changed.
pub fn save(
    db: &Db,
    profile: &str,
    before: &HashMap<Key, Cookie>,
    after: &HashMap<Key, Cookie>,
) -> Result<(), StorageError> {
    let changed: Vec<&Cookie> = after
        .iter()
        .filter(|(key, k)| before.get(*key) != Some(*k))
        .map(|(_, k)| k)
        .collect();
    let gone: Vec<&Key> = before.keys().filter(|k| !after.contains_key(*k)).collect();
    if changed.is_empty() && gone.is_empty() {
        return Ok(());
    }
    db.tx(|c| {
        put(c, profile, &changed)?;
        let mut delete = c.prepare_cached(
            "DELETE FROM browser_cookies
             WHERE profile_id = ?1 AND domain = ?2 AND path = ?3 AND name = ?4",
        )?;
        for (domain, path, name) in gone {
            delete.execute(params![profile, domain, path, name])?;
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An empty database; its folder goes with it.
    fn db() -> (tempfile::TempDir, Db) {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(&dir.path().join("n.db"), &[7; 32]).unwrap();
        (dir, db)
    }

    /// A cookie of `domain` called `name` that ends at `expires`.
    fn cookie(domain: &str, name: &str, value: &str, expires: Option<i64>) -> Cookie {
        Cookie {
            domain: domain.into(),
            path: "/".into(),
            name: name.into(),
            value: value.into(),
            expires,
            secure: true,
            http_only: true,
            same_site: Some(SameSite::Lax),
        }
    }

    #[test]
    fn there_is_always_a_default_profile_and_others_come_after_it() {
        let (_dir, db) = db();
        let work = add(&db, "  Work ").unwrap();
        assert_eq!(work.name, "Work");
        let names: Vec<_> = list(&db).unwrap().into_iter().map(|p| p.id).collect();
        assert_eq!(names, [DEFAULT.to_string(), work.id.clone()]);
        assert_eq!(add(&db, " ").unwrap_err().code(), "browser.profile_name");
        assert_eq!(
            remove(&db, DEFAULT).unwrap_err().code(),
            "browser.profile_default"
        );
        assert_eq!(existing(&db, &work.id).unwrap(), work.id);
        remove(&db, &work.id).unwrap();
        // A tab of a removed profile shows its page in the default one.
        assert_eq!(existing(&db, &work.id).unwrap(), DEFAULT);
    }

    #[test]
    fn cookies_come_back_as_they_were_and_only_to_their_profile() {
        let (_dir, db) = db();
        let work = add(&db, "Work").unwrap().id;
        let mut other = cookie("a.com", "b", "2", Some(2000));
        other.same_site = None;
        other.secure = false;
        let all = [cookie(".a.com", "sid", "s=1; é", Some(2000)), other];
        merge(&db, &work, &all).unwrap();
        assert_eq!(
            lasting(cookies(&db, &work, 1000).unwrap()),
            lasting(all.to_vec())
        );
        assert!(cookies(&db, DEFAULT, 1000).unwrap().is_empty());
        // Expired ones don't.
        assert!(cookies(&db, &work, 2000).unwrap().is_empty());
        // Removing the profile removes them.
        remove(&db, &work).unwrap();
        let left = db.with(|c| {
            c.query_row("SELECT count(*) FROM browser_cookies", [], |r| {
                r.get::<_, i64>(0)
            })
        });
        assert_eq!(left.unwrap(), 0);
    }

    #[test]
    fn saving_follows_what_changed_and_never_keeps_a_cookie_that_ends_with_the_app() {
        let (_dir, db) = db();
        let before = lasting(vec![
            cookie("a.com", "old", "1", Some(2000)),
            cookie("a.com", "same", "1", Some(2000)),
            cookie("a.com", "sid", "1", Some(2000)),
        ]);
        save(&db, DEFAULT, &HashMap::new(), &before).unwrap();
        let after = lasting(vec![
            cookie("a.com", "same", "1", Some(2000)),
            cookie("a.com", "sid", "2", Some(3000)),
            cookie("a.com", "tab", "1", None),
        ]);
        save(&db, DEFAULT, &before, &after).unwrap();
        assert_eq!(lasting(cookies(&db, DEFAULT, 0).unwrap()), after);
        assert_eq!(after.len(), 2);
        clear(&db, DEFAULT).unwrap();
        assert!(cookies(&db, DEFAULT, 0).unwrap().is_empty());
    }

    #[test]
    fn an_import_is_remembered_until_the_profile_is_cleared() {
        let (_dir, db) = db();
        let import = |chrome: Option<&str>, site: &str, at| {
            let new = Imported {
                chrome: chrome.map(String::from),
                name: "Personal".into(),
                sites: vec![site.into()],
                at,
            };
            set_imported(&db, DEFAULT, new).unwrap();
            let kept = list(&db).unwrap().remove(0).imported.unwrap();
            (kept.sites.join(" "), kept.at)
        };
        assert_eq!(import(Some("Default"), "b.com", 1), ("b.com".into(), 1));
        let both = ("a.com b.com".to_string(), 2);
        assert_eq!(import(Some("Default"), "a.com", 2), both);
        assert_eq!(import(Some("Profile 1"), "c.com", 3).0, "c.com");
        // A file can't be read again, so nothing joins it.
        import(None, "d.com", 4);
        assert_eq!(import(None, "e.com", 5).0, "e.com");
        clear(&db, DEFAULT).unwrap();
        assert_eq!(list(&db).unwrap()[0].imported, None);
    }

    #[test]
    fn a_cookie_never_shows_its_value_in_a_log() {
        let text = format!("{:?}", cookie("a.com", "sid", "SECRET", None));
        assert!(text.contains("sid") && !text.contains("SECRET"), "{text}");
    }
}
