//! The open profiles' stores: filled with the kept cookies before the first page loads, and
//! read again when a cookie changed, so that what is kept follows them. A store the system
//! emptied (its network process crashed) is told by a missing mark and filled again, never
//! taken for a sign-out.

use super::kept::{self, Cookie, DEFAULT, Key};
use super::native;
use crate::browser::failed;
use crate::commands::{ApiError, AppState};
use crate::storage::Db;
use std::collections::HashMap;
use std::sync::mpsc::{Sender, channel};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;
use tauri::webview::WebviewBuilder;
use tauri::{AppHandle, Manager, Wry};

/// Receives a store's cookies; none when they could not be read.
pub(super) type Got = Box<dyn FnOnce(Option<Vec<Cookie>>) + Send>;
/// Called once a store did what was asked.
pub(super) type Done = Box<dyn FnOnce() + Send>;

/// How long a store gets to answer.
const ANSWER: Duration = Duration::from_secs(5);
/// The mark's domain: `.invalid` is reserved, so no site can set or read it.
const MARK: &str = "nexum.invalid";
/// How long the mark lasts, in seconds: browsers cap a cookie's life at 400 days.
const MARK_LIFE: i64 = 300 * 24 * 3600;

/// An open profile's store.
#[derive(Default)]
struct Jar {
    /// A cookie may have changed since it was last read.
    dirty: bool,
    /// The cookies as the database has them.
    saved: HashMap<Key, Cookie>,
    /// The mark was put back and not seen since: a system that can't hold it is not asked again.
    refilled: bool,
}

/// The open profiles, by id.
#[derive(Default)]
pub struct Jars {
    open: Mutex<HashMap<String, Jar>>,
    /// Held while a store and the database are brought together, so that a clear or a removal
    /// can't have older cookies written back over it.
    work: Mutex<()>,
}

/// `m`, locked, also after a panic elsewhere.
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Seconds since 1970.
fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

/// The cookie that tells a filled store from one the system emptied.
fn mark() -> Cookie {
    Cookie {
        domain: MARK.into(),
        path: "/".into(),
        name: "nexum".into(),
        value: "1".into(),
        expires: Some(now() + MARK_LIFE),
        secure: false,
        http_only: true,
        same_site: None,
    }
}

/// What a store's cookies call for.
#[derive(Debug, PartialEq)]
enum Step {
    /// Keep these.
    Save(HashMap<Key, Cookie>),
    /// The store was emptied: put these back, beside what it has now.
    Fill(Vec<Cookie>),
}

/// What to do about `found`, the cookies now in `jar`'s store.
fn step(jar: &mut Jar, found: Vec<Cookie>) -> Step {
    let marked = found.iter().any(|k| k.domain == MARK);
    let found = kept::lasting(found.into_iter().filter(|k| k.domain != MARK).collect());
    if marked {
        // Seen: the next time it is missing, the store was emptied again.
        jar.refilled = false;
    }
    // A system that can't hold the mark: only an empty store then counts as emptied.
    if marked || (jar.refilled && !found.is_empty()) {
        return Step::Save(found);
    }
    let lost = jar
        .saved
        .iter()
        .filter(|(key, _)| !found.contains_key(*key));
    Step::Fill(lost.map(|(_, k)| k.clone()).collect())
}

/// Runs `ask` with where to send its answer, and waits for it.
fn wait<T>(ask: impl FnOnce(Sender<T>)) -> Option<T> {
    let (tx, rx) = channel();
    ask(tx);
    rx.recv_timeout(ANSWER).ok()
}

/// Puts `cookies` and the mark in `profile`'s store; false when it did not answer in time.
fn fill(app: &AppHandle, profile: &str, mut cookies: Vec<Cookie>) -> bool {
    // The last one in, so that a mark means everything is there.
    cookies.push(mark());
    let done = wait(|tx| {
        native::write(
            app,
            profile,
            cookies,
            Box::new(move || tx.send(()).unwrap_or_default()),
        )
    });
    if done.is_none() {
        eprintln!("browser: a profile's cookies were not put back in time");
    }
    done.is_some()
}

/// Adds `cookies` to `profile`, over the ones it has, for its open pages too. Those that end
/// with the app only live in its store, so it is opened.
pub fn import(
    app: &AppHandle,
    db: &Db,
    profile: &str,
    cookies: Vec<Cookie>,
) -> Result<(), ApiError> {
    if kept::existing(db, profile)? != profile {
        return Err(failed("no such profile"));
    }
    open(app, profile)?;
    let jars = app.state::<Jars>();
    let _work = lock(&jars.work);
    // First what its pages changed, and what a crash emptied: the mark says all is there.
    sync(app, &jars, profile);
    kept::merge(db, profile, &cookies)?;
    match lock(&jars.open).get_mut(profile) {
        Some(jar) => jar.saved.extend(kept::lasting(cookies.clone())),
        None => return Err(failed("the profile was removed")),
    }
    if fill(app, profile, cookies) {
        Ok(())
    } else {
        Err(failed("the cookies were not added in time"))
    }
}

/// Opens `profile`'s store, with its kept cookies in it, unless it is open.
/// Waits for the main thread: never call it there.
pub fn open(app: &AppHandle, profile: &str) -> Result<(), ApiError> {
    let jars = app.state::<Jars>();
    let _work = lock(&jars.work);
    if lock(&jars.open).contains_key(profile) {
        return Ok(());
    }
    let state = app.state::<AppState>();
    let db = &state.ready()?.db;
    if profile == DEFAULT {
        adopt(app, db);
    }
    let cookies = kept::cookies(db, profile, now())?;
    native::open(app, profile)?;
    fill(app, profile, cookies.clone());
    let jar = Jar {
        saved: kept::lasting(cookies),
        ..Default::default()
    };
    lock(&jars.open).insert(profile.to_string(), jar);
    Ok(())
}

/// Moves the cookies versions before profiles left on disk into the database, once they are
/// safely there.
fn adopt(app: &AppHandle, db: &Db) {
    let Some(old) = wait(|tx| native::old(app, Box::new(move |k| drop(tx.send(k))))).flatten()
    else {
        return;
    };
    if kept::merge(db, DEFAULT, &old).is_ok() {
        native::forget_old(app);
    }
}

/// `builder`'s page in `profile`, which is open.
pub fn attach(
    app: &AppHandle,
    profile: &str,
    builder: WebviewBuilder<Wry>,
) -> Result<WebviewBuilder<Wry>, ApiError> {
    native::attach(app, profile, builder)
}

/// A cookie of `profile` changed.
pub(super) fn touched(app: &AppHandle, profile: &str) {
    if let Some(jar) = lock(&app.state::<Jars>().open).get_mut(profile) {
        jar.dirty = true;
    }
}

/// Whether a change is waiting to be saved.
pub fn unsaved(app: &AppHandle) -> bool {
    lock(&app.state::<Jars>().open).values().any(|j| j.dirty)
}

/// Saves the cookies of the profiles where one changed, or with `all`, of every open one.
// shortcut: what changed in the last two seconds before Quit is lost, save on quit if someone notices.
pub fn keep(app: &AppHandle, all: bool) {
    let jars = app.state::<Jars>();
    let due: Vec<String> = lock(&jars.open)
        .iter()
        .filter(|(_, jar)| jar.dirty || all)
        .map(|(id, _)| id.clone())
        .collect();
    for profile in due {
        let _work = lock(&jars.work);
        match lock(&jars.open).get_mut(&profile) {
            Some(jar) => jar.dirty = false,
            None => continue,
        }
        if !sync(app, &jars, &profile) {
            touched(app, &profile);
        }
    }
}

/// Brings the database to what `profile`'s store holds; false when it has to be tried again.
fn sync(app: &AppHandle, jars: &Jars, profile: &str) -> bool {
    let read = wait(|tx| native::read(app, profile, Box::new(move |k| drop(tx.send(k)))));
    let Some(found) = read.flatten() else {
        return false;
    };
    let next = match lock(&jars.open).get_mut(profile) {
        Some(jar) => step(jar, found),
        None => return true,
    };
    match next {
        Step::Fill(cookies) => {
            // One that did not answer in time is looked at again, two seconds later at the
            // earliest (`views::watch`), and not taken for one that can't hold the mark.
            if fill(app, profile, cookies)
                && let Some(jar) = lock(&jars.open).get_mut(profile)
            {
                jar.refilled = true;
            }
            false
        }
        Step::Save(cookies) => {
            let state = app.state::<AppState>();
            let Ok(ready) = state.ready() else {
                return true;
            };
            let mut open = lock(&jars.open);
            let Some(jar) = open.get_mut(profile) else {
                return true;
            };
            if let Err(e) = kept::save(&ready.db, profile, &jar.saved, &cookies) {
                eprintln!("browser: cookies not saved: {e}");
                return false;
            }
            jar.saved = cookies;
            true
        }
    }
}

/// Empties `profile`: what is kept of it, and its store when it is open.
pub fn clear(app: &AppHandle, db: &Db, profile: &str) -> Result<(), ApiError> {
    let jars = app.state::<Jars>();
    let _work = lock(&jars.work);
    if profile == DEFAULT {
        // What an earlier version left on disk must not come back when it next opens.
        native::forget_old(app);
    }
    kept::clear(db, profile)?;
    match lock(&jars.open).get_mut(profile) {
        Some(jar) => jar.saved.clear(),
        None => return Ok(()),
    }
    let done = wait(|tx| {
        native::clear(
            app,
            profile,
            Box::new(move || tx.send(()).unwrap_or_default()),
        )
    });
    fill(app, profile, Vec::new());
    done.ok_or_else(|| failed("the sites' data was not cleared in time"))
}

/// Removes `profile`: its kept cookies, then its pages (`close_pages`) and its store.
pub fn remove(
    app: &AppHandle,
    db: &Db,
    profile: &str,
    close_pages: impl FnOnce(),
) -> Result<(), ApiError> {
    let jars = app.state::<Jars>();
    let _work = lock(&jars.work);
    kept::remove(db, profile)?;
    close_pages();
    if lock(&jars.open).remove(profile).is_some() {
        native::close(app, profile);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A lasting cookie of a.com called `name`.
    fn cookie(name: &str, value: &str) -> Cookie {
        Cookie {
            domain: "a.com".into(),
            path: "/".into(),
            name: name.into(),
            value: value.into(),
            expires: Some(i64::MAX),
            secure: true,
            http_only: true,
            same_site: None,
        }
    }

    /// A store whose kept cookies are `saved`.
    fn jar(saved: &[Cookie]) -> Jar {
        Jar {
            saved: kept::lasting(saved.to_vec()),
            ..Default::default()
        }
    }

    #[test]
    fn a_marked_store_is_saved_as_it_is_a_sign_out_included() {
        let mut jar = jar(&[cookie("sid", "1")]);
        let now = vec![cookie("theme", "dark"), mark()];
        let saved = kept::lasting(vec![cookie("theme", "dark")]);
        assert_eq!(step(&mut jar, now), Step::Save(saved));
        assert_eq!(step(&mut jar, vec![mark()]), Step::Save(HashMap::new()));
    }

    #[test]
    fn a_store_the_system_emptied_gets_its_cookies_back_beside_newer_ones() {
        let mut jar = jar(&[cookie("sid", "1"), cookie("theme", "dark")]);
        // The page already set a new `theme` after the crash: that one stays.
        let next = step(&mut jar, vec![cookie("theme", "light")]);
        assert_eq!(next, Step::Fill(vec![cookie("sid", "1")]));
    }

    #[test]
    fn a_system_that_can_not_hold_the_mark_still_saves() {
        let mut jar = jar(&[cookie("sid", "1")]);
        jar.refilled = true;
        let now = vec![cookie("sid", "2")];
        assert_eq!(step(&mut jar, now.clone()), Step::Save(kept::lasting(now)));
        assert_eq!(step(&mut jar, vec![]), Step::Fill(vec![cookie("sid", "1")]));
    }

    #[test]
    fn a_store_emptied_a_second_time_is_filled_again() {
        let mut jar = jar(&[cookie("sid", "1")]);
        jar.refilled = true;
        // The mark holds here, so a store without it was emptied.
        step(&mut jar, vec![cookie("sid", "1"), mark()]);
        let next = step(&mut jar, vec![cookie("theme", "light")]);
        assert_eq!(next, Step::Fill(vec![cookie("sid", "1")]));
    }
}
