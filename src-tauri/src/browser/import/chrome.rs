//! Chrome's cookies, read from a copy of its database: Chrome keeps the real one locked while it
//! runs. The copy is as locked as the original and is deleted at once.
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

use super::key::Secret;
use super::{ChromeProfile, Cookie, sites, sound};
use crate::browser::profiles::SameSite;
use crate::commands::ApiError;
use aws_lc_rs::cipher::{AES_128, DecryptionContext, PaddedBlockDecryptingKey, UnboundCipherKey};
use aws_lc_rs::digest::{SHA256, digest};
use aws_lc_rs::pbkdf2;
use rusqlite::{Connection, OpenFlags, Row};
use std::fs;
use std::num::NonZeroU32;
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::SystemTime;
use zeroize::Zeroizing;

/// Seconds from 1601, where Chrome's times start, to 1970.
const EPOCH: i64 = 11_644_473_600;
/// From this database version on, a value starts with the hash of its host.
const HASHED: i64 = 24;
/// How often a copy is tried while Chrome is writing.
const TRIES: usize = 5;

/// Chrome's own folder; none where it isn't, or where it can't be read.
pub fn root() -> Option<PathBuf> {
    let home = crate::commands::home_dir();
    let root = if cfg!(target_os = "macos") {
        home.join("Library/Application Support/Google/Chrome")
    } else if cfg!(target_os = "linux") {
        std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .unwrap_or_else(|| home.join(".config"))
            .join("google-chrome")
    } else {
        return None;
    };
    root.is_dir().then_some(root)
}

/// [`root`], which must be there.
pub fn found() -> Result<PathBuf, ApiError> {
    root().ok_or_else(|| unreadable("Chrome is not here"))
}

/// Chrome's files could not be read.
fn unreadable(e: impl std::fmt::Display) -> ApiError {
    ApiError::new("browser.import_failed", e)
}

/// The profiles in Chrome's folder `root` that have cookies, as Chrome names them.
pub fn profiles(root: &Path) -> Vec<ChromeProfile> {
    let state = fs::read(root.join("Local State")).unwrap_or_default();
    let state: serde_json::Value = serde_json::from_slice(&state).unwrap_or_default();
    let named = state["profile"]["info_cache"].as_object();
    let mut list: Vec<ChromeProfile> = named
        .into_iter()
        .flatten()
        .map(|(dir, info)| ChromeProfile {
            dir: dir.clone(),
            name: match info["name"].as_str().map(str::trim) {
                Some(name) if !name.is_empty() => name.to_string(),
                _ => dir.clone(),
            },
        })
        .collect();
    if list.is_empty() {
        list.push(ChromeProfile {
            dir: "Default".into(),
            name: "Default".into(),
        });
    }
    list.retain(|p| database(root, &p.dir).is_some());
    list
}

/// The profile in `dir`, which must be one of Chrome's.
pub fn profile(root: &Path, dir: &str) -> Result<ChromeProfile, ApiError> {
    let found = profiles(root).into_iter().find(|p| p.dir == dir);
    found.ok_or_else(|| unreadable("no such profile"))
}

/// The cookie database of profile `dir`. A name that is not a plain folder has none.
fn database(root: &Path, dir: &str) -> Option<PathBuf> {
    let mut parts = Path::new(dir).components();
    let plain = matches!(parts.next(), Some(Component::Normal(p)) if p == dir);
    if !plain || parts.next().is_some() {
        return None;
    }
    ["Network/Cookies", "Cookies"]
        .map(|p| root.join(dir).join(p))
        .into_iter()
        .find(|p| p.is_file())
}

/// A copy of Chrome's database, in a folder of its own that goes when this is dropped.
struct Copy {
    folder: PathBuf,
    /// One import at a time uses the folder.
    _alone: MutexGuard<'static, ()>,
}

impl Drop for Copy {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.folder);
    }
}

/// What tells whether a file changed.
fn seen(path: &Path) -> Option<(u64, Option<SystemTime>)> {
    let meta = fs::metadata(path).ok()?;
    Some((meta.len(), meta.modified().ok()))
}

impl Copy {
    /// Copies the database at `from`, and what Chrome has not merged into it yet, under `data`.
    fn of(from: &Path, data: &Path) -> Result<Self, ApiError> {
        static ALONE: Mutex<()> = Mutex::new(());
        let copy = Self {
            folder: data.join("cookie-import"),
            _alone: ALONE.lock().unwrap_or_else(|e| e.into_inner()),
        };
        // One a crash left behind.
        let _ = fs::remove_dir_all(&copy.folder);
        fs::create_dir_all(&copy.folder)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&copy.folder, fs::Permissions::from_mode(0o700))?;
        }
        let mut wal = from.as_os_str().to_owned();
        wal.push("-wal");
        let wal = PathBuf::from(wal);
        for _ in 0..TRIES {
            let before = (seen(from), seen(&wal));
            fs::copy(from, copy.path()).map_err(unreadable)?;
            let _ = fs::remove_file(copy.folder.join("Cookies-wal"));
            if before.1.is_some() {
                let _ = fs::copy(&wal, copy.folder.join("Cookies-wal"));
            }
            if before == (seen(from), seen(&wal)) {
                return Ok(copy);
            }
        }
        Err(unreadable("Chrome kept writing its cookies"))
    }

    /// The copied database.
    fn path(&self) -> PathBuf {
        self.folder.join("Cookies")
    }

    /// Opens it.
    fn open(&self) -> Result<Connection, ApiError> {
        let flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX;
        Connection::open_with_flags(self.path(), flags).map_err(unreadable)
    }
}

/// Chrome's `time` in seconds since 1970; none when it says the cookie ends with the browser.
fn unix(time: i64) -> Option<i64> {
    (time > 0).then(|| time / 1_000_000 - EPOCH)
}

/// The hosts of the cookies profile `dir` has at `now`, one for each cookie.
pub fn hosts(root: &Path, dir: &str, data: &Path, now: i64) -> Result<Vec<String>, ApiError> {
    let from = database(root, dir).ok_or_else(|| unreadable("no cookies there"))?;
    let copy = Copy::of(&from, data)?;
    let c = copy.open()?;
    let read = || -> rusqlite::Result<Vec<String>> {
        c.prepare(
            "SELECT host_key FROM cookies
             WHERE top_frame_site_key = '' AND (expires_utc = 0 OR expires_utc > ?1)",
        )?
        .query_map([(now + EPOCH) * 1_000_000], |r| r.get(0))?
        .collect()
    };
    read().map_err(unreadable)
}

/// A row of Chrome's cookies: the cookie without its value, that value in the clear, and locked.
type Locked = (Cookie, Vec<u8>, Vec<u8>);

/// Reads a row.
fn row(r: &Row<'_>) -> rusqlite::Result<Locked> {
    // Text or bytes, by Chrome's version.
    let bytes = |i: usize| -> rusqlite::Result<Vec<u8>> {
        Ok(match r.get_ref(i)? {
            rusqlite::types::ValueRef::Text(b) | rusqlite::types::ValueRef::Blob(b) => b.to_vec(),
            _ => Vec::new(),
        })
    };
    let cookie = Cookie {
        domain: r.get(0)?,
        path: r.get(1)?,
        name: r.get(2)?,
        value: String::new(),
        expires: unix(r.get(5)?),
        secure: r.get(6)?,
        http_only: r.get(7)?,
        same_site: match r.get(8)? {
            0i64 => Some(SameSite::None),
            1 => Some(SameSite::Lax),
            2 => Some(SameSite::Strict),
            _ => None,
        },
    };
    Ok((cookie, bytes(3)?, bytes(4)?))
}

/// The cookies of `sites` in profile `dir` that are good at `now`, and how many could not be
/// unlocked. `key` is asked for only when one is locked.
// shortcut: cookies kept apart per embedding site (CHIPS) are left out, as the profiles do.
pub fn read(
    root: &Path,
    dir: &str,
    data: &Path,
    sites: &[String],
    now: i64,
    key: impl FnOnce() -> Result<Secret, ApiError>,
) -> Result<(Vec<Cookie>, u32), ApiError> {
    let from = database(root, dir).ok_or_else(|| unreadable("no cookies there"))?;
    let copy = Copy::of(&from, data)?;
    let c = copy.open()?;
    let load = || -> rusqlite::Result<(i64, Vec<Locked>)> {
        let version = c.query_row(
            "SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'version'",
            [],
            |r| r.get(0),
        )?;
        let rows = c
            .prepare(
                "SELECT host_key, path, name, value, encrypted_value, expires_utc, is_secure,
                        is_httponly, samesite
                 FROM cookies WHERE top_frame_site_key = ''",
            )?
            .query_map([], row)?
            .collect::<rusqlite::Result<_>>()?;
        Ok((version, rows))
    };
    let (version, mut rows) = load().map_err(unreadable)?;
    drop(c);
    drop(copy);
    rows.retain(|(k, ..)| sites::of(&k.domain).is_some_and(|s| sites.contains(&s)));
    let keys = if rows.iter().any(|(.., locked)| !locked.is_empty()) {
        keys(&key()?)
    } else {
        Vec::new()
    };
    let mut unread = 0;
    let mut cookies = Vec::new();
    for (mut cookie, clear, locked) in rows {
        let value = if locked.is_empty() {
            Some(clear)
        } else {
            unlock(
                &keys,
                &locked,
                (version >= HASHED).then_some(&cookie.domain),
            )
        };
        match value.and_then(|v| String::from_utf8(v).ok()) {
            Some(value) => cookie.value = value,
            None => {
                unread += 1;
                continue;
            }
        }
        if sound(&cookie, now) {
            cookies.push(cookie);
        }
    }
    Ok((cookies, unread))
}

/// A key and the version mark of the values it opens.
type Key = (&'static [u8; 3], Zeroizing<[u8; 16]>);

/// The keys `secret` makes.
fn keys(secret: &Secret) -> Vec<Key> {
    let rounds = NonZeroU32::new(secret.rounds).unwrap_or(NonZeroU32::MIN);
    let make = |(mark, password): &(&'static [u8; 3], Zeroizing<Vec<u8>>)| {
        let mut key = Zeroizing::new([0; 16]);
        pbkdf2::derive(
            pbkdf2::PBKDF2_HMAC_SHA1,
            rounds,
            b"saltysalt",
            password,
            &mut *key,
        );
        (*mark, key)
    };
    secret.passwords.iter().map(make).collect()
}

/// The value locked in `locked`; `host` when it must start with that host's hash, which proves
/// the key was right.
fn unlock(keys: &[Key], locked: &[u8], host: Option<&String>) -> Option<Vec<u8>> {
    let (mark, rest) = locked.split_first_chunk::<3>()?;
    let (_, key) = keys.iter().find(|(m, _)| *m == mark)?;
    let mut data = rest.to_vec();
    let key = UnboundCipherKey::new(&AES_128, &**key).ok()?;
    let key = PaddedBlockDecryptingKey::cbc_pkcs7(key).ok()?;
    let start = DecryptionContext::Iv128([b' '; 16].into());
    let value = key.decrypt(&mut data, start).ok()?;
    match host {
        Some(host) => value
            .strip_prefix(digest(&SHA256, host.as_bytes()).as_ref())
            .map(<[u8]>::to_vec),
        None => Some(value.to_vec()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use aws_lc_rs::cipher::{EncryptionContext, PaddedBlockEncryptingKey};

    /// A key made as on macOS, from a made-up password.
    fn secret() -> Result<Secret, ApiError> {
        Ok(Secret {
            passwords: vec![(b"v10", Zeroizing::new(b"made up".to_vec()))],
            rounds: 1003,
        })
    }

    /// `value` as Chrome would lock it for `host`.
    fn lock(host: &str, value: &str) -> Vec<u8> {
        let key = keys(&secret().unwrap()).remove(0).1;
        let key = UnboundCipherKey::new(&AES_128, &*key).unwrap();
        let key = PaddedBlockEncryptingKey::cbc_pkcs7(key).unwrap();
        let mut data = digest(&SHA256, host.as_bytes()).as_ref().to_vec();
        data.extend(value.as_bytes());
        let start = EncryptionContext::Iv128([b' '; 16].into());
        key.less_safe_encrypt(&mut data, start).unwrap();
        [b"v10".to_vec(), data].concat()
    }

    /// A folder like Chrome's, with one profile that has `rows` of (host, name, locked value).
    fn chrome(rows: &[(&str, &str, Vec<u8>)]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let network = dir.path().join("Profile 1/Network");
        fs::create_dir_all(&network).unwrap();
        let state = r#"{"profile":{"info_cache":{"Profile 1":{"name":"Personal"},"Gone":{},"../x":{"name":"Out"}}}}"#;
        fs::write(dir.path().join("Local State"), state).unwrap();
        let c = Connection::open(network.join("Cookies")).unwrap();
        c.execute_batch(
            "CREATE TABLE meta (key TEXT, value TEXT); INSERT INTO meta VALUES ('version', '24');
             CREATE TABLE cookies (host_key TEXT, top_frame_site_key TEXT, name TEXT, value TEXT,
               encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER,
               is_httponly INTEGER, samesite INTEGER);",
        )
        .unwrap();
        let end = (5000 + EPOCH) * 1_000_000;
        for (host, name, locked) in rows {
            c.execute(
                "INSERT INTO cookies VALUES (?1, '', ?2, '', ?3, '/', ?4, 1, 1, 1)",
                rusqlite::params![host, name, locked, end],
            )
            .unwrap();
        }
        c.execute(
            "INSERT INTO cookies VALUES ('.a.com', 'https://b.com', 'apart', 'x', '', '/', 0, 1, 1, 1)",
            [],
        )
        .unwrap();
        dir
    }

    #[test]
    fn only_real_profiles_with_cookies_are_listed() {
        let dir = chrome(&[]);
        let list = profiles(dir.path());
        assert_eq!(list.len(), 1);
        assert_eq!(
            (list[0].dir.as_str(), list[0].name.as_str()),
            ("Profile 1", "Personal")
        );
        assert!(profile(dir.path(), "../x").is_err());
        for bad in ["../Profile 1", "Profile 1/..", "", "/", "."] {
            assert!(database(dir.path(), bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn only_the_picked_sites_are_unlocked_and_no_copy_stays() {
        let dir = chrome(&[
            (".a.com", "sid", lock(".a.com", "top secret")),
            (".b.com", "sid", lock(".b.com", "not asked for")),
            ("www.a.com", "moved", lock(".b.com", "of another host")),
            (".a.com", "app", b"v20locked to Chrome".to_vec()),
        ]);
        let data = tempfile::tempdir().unwrap();
        let (root, picked) = (dir.path(), ["a.com".to_string()]);
        assert_eq!(
            hosts(root, "Profile 1", data.path(), 1000).unwrap().len(),
            4
        );
        assert!(
            hosts(root, "Profile 1", data.path(), 6000)
                .unwrap()
                .is_empty()
        );
        let (all, unread) = read(root, "Profile 1", data.path(), &picked, 1000, secret).unwrap();
        assert_eq!((all.len(), unread), (1, 2));
        let sid = &all[0];
        assert_eq!(
            (sid.domain.as_str(), sid.value.as_str()),
            (".a.com", "top secret")
        );
        assert_eq!(
            (sid.expires, sid.same_site),
            (Some(5000), Some(SameSite::Lax))
        );
        assert_eq!(fs::read_dir(data.path()).unwrap().count(), 0);
    }

    #[test]
    fn a_refused_key_imports_nothing_and_leaves_no_copy() {
        let dir = chrome(&[(".a.com", "sid", lock(".a.com", "x"))]);
        let data = tempfile::tempdir().unwrap();
        let no = || Err(ApiError::new("browser.import_denied", "no"));
        let picked = ["a.com".to_string()];
        let e = read(dir.path(), "Profile 1", data.path(), &picked, 1000, no).unwrap_err();
        assert_eq!(e.code, "browser.import_denied");
        assert_eq!(fs::read_dir(data.path()).unwrap().count(), 0);
        // Nothing locked among the picked sites: nobody is asked.
        let none = ["c.com".to_string()];
        let no = || panic!("asked for the key");
        let (all, _) = read(dir.path(), "Profile 1", data.path(), &none, 1000, no).unwrap();
        assert!(all.is_empty());
    }

    #[test]
    fn what_chrome_has_not_merged_yet_is_read_too() {
        let dir = chrome(&[]);
        let path = dir.path().join("Profile 1/Network/Cookies");
        let c = Connection::open(path).unwrap();
        c.pragma_update(None, "journal_mode", "wal").unwrap();
        c.execute(
            "INSERT INTO cookies VALUES ('new.com', '', 'n', 'v', '', '/', 0, 0, 0, -1)",
            [],
        )
        .unwrap();
        let data = tempfile::tempdir().unwrap();
        assert_eq!(
            hosts(dir.path(), "Profile 1", data.path(), 0).unwrap(),
            ["new.com"]
        );
    }
}
