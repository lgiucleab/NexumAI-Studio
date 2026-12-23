//! Saved logins for the Browser's pages. While offering to save is on, each page is asked every
//! few seconds which sign-in forms it shows and what the user sent with one (`page.js`); once a
//! login worked (`tracker.rs`) the interface asks whether to save it. A login fills only when the
//! user picks it, and only on the exact site it was saved for. Passwords live in Nexum's encrypted
//! database (`vault.rs`): the interface gets one only when the user asks to see or copy it.
//!
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

mod csv;
mod tracker;
pub(crate) mod vault;

use super::views::{self, Tag};
use super::{Answer, Views, ask, engine_of, failed};
use crate::commands::{ApiError, AppState};
use crate::storage::Db;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;
use tauri::{AppHandle, Manager, State, Url};
use tauri_plugin_dialog::DialogExt;
use tracker::{Kind, Names, Offer, Tab, Worked, decide};
use vault::{EVERYWHERE, Input, Login, Merged};

/// The event that asks the main webview whether to save a login that worked.
const OFFER_EVENT: &str = "browser://login";
/// The largest file read.
const FILE_MAX: u64 = 5 * 1024 * 1024;

/// A login that worked, until the user says whether to save it.
#[derive(Clone)]
struct Offered {
    profile: String,
    origin: String,
    password: String,
}

/// What is known of the open pages' logins.
#[derive(Default)]
struct Known {
    tabs: HashMap<String, Tab>,
    names: Names,
    offers: HashMap<String, Offered>,
}

/// The logins under way, by browser tab.
#[derive(Default)]
pub struct Logins {
    /// Whether pages are looked at: off while the user doesn't want to be asked.
    looking: AtomicBool,
    known: Mutex<Known>,
}

impl Logins {
    /// What is known, locked. Never held across a call into a webview (see `Views`).
    fn lock(&self) -> std::sync::MutexGuard<'_, Known> {
        self.known.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// The question to the interface: save this login?
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename = "LoginOffer")] // The UI's name for it; never reaches the JSON.
struct OfferReport {
    origin: String,
    username: String,
    profile: String,
    /// Whether it is saved already, with another password.
    update: bool,
    #[serde(flatten)]
    tag: Tag,
}

/// The user's answer to that question.
#[derive(Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum LoginAnswer {
    Save {
        username: String,
    },
    /// Not on this site, now or later.
    Never,
    NotNow,
}

/// How much of a login went into the page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum Filled {
    All,
    /// Only the name: the page asks for the password on its next step.
    Username,
    /// There is no form to fill, or the user can't see it.
    None,
}

/// The settings of saved logins.
#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct LoginSettings {
    /// Whether to offer saving at all.
    offer: bool,
    /// The sites left alone.
    never: Vec<String>,
    /// Whether logins go to the user's other devices.
    sync: bool,
}

/// The script that asks a page of `origin` about its logins. The next page may be there by the
/// time it runs, and must not answer for this one.
fn look_script(origin: &str) -> String {
    format!(
        "location.origin === {} ? ({})('look') : null",
        serde_json::Value::from(origin),
        include_str!("page.js")
    )
}

/// The script that fills a login on `origin`. The address is asked first, in the page itself: it
/// may have gone elsewhere, and there not even the page's own code may see the login. A page
/// can't replace `location.origin`.
fn fill_script(origin: &str, username: &str, password: &str) -> String {
    // JSON is valid JavaScript, so nothing saved can end a string and run.
    let text = |text: &str| serde_json::Value::from(text).to_string();
    format!(
        "location.origin === {} ? ({})('fill', {}, {}) : 'none'",
        text(origin),
        include_str!("page.js"),
        text(username),
        text(password)
    )
}

/// Reads whether pages are to be looked at.
pub(super) fn ready(app: &AppHandle) -> Result<(), ApiError> {
    let on = vault::offers(&app.state::<AppState>().ready()?.db, EVERYWHERE)?;
    app.state::<Logins>().looking.store(on, Ordering::Relaxed);
    Ok(())
}

/// Asks `tab`'s page about its logins; the answer comes later.
pub(super) fn look(app: &AppHandle, tab: &str) {
    let state = app.state::<Logins>();
    if !state.looking.load(Ordering::Relaxed) {
        return;
    }
    let Some(asked) = state.lock().tabs.get(tab).and_then(Tab::ask) else {
        return;
    };
    let js = look_script(&asked.origin);
    let (to, of) = (app.clone(), tab.to_string());
    let answer: Answer = Box::new(move |json| answered(&to, &of, asked.clone(), &json));
    if let Some(engine) = engine_of(app, tab) {
        let _ = engine.eval(app, tab, &js, answer);
    }
}

/// `tab`'s page answered.
fn answered(app: &AppHandle, tab: &str, asked: tracker::Asked, json: &str) {
    let Some(look) = tracker::read(json) else {
        return;
    };
    let (state, now) = (app.state::<Logins>(), Instant::now());
    let mut known = state.lock();
    if let Some(sent) = look.sent.as_ref().filter(|s| s.kind == Kind::Name) {
        known.names.note(&asked.origin, &sent.username, now);
    }
    let Some(page) = known.tabs.get_mut(tab) else {
        return;
    };
    let Some(mut login) = page.looked(asked, look, now) else {
        return;
    };
    if login.sent.username.is_empty() {
        login.sent.username = known.names.take(&login.origin, now).unwrap_or_default();
    }
    drop(known);
    // Off the main thread, which engines answer on: it reads the database.
    let (app, tab) = (app.clone(), tab.to_string());
    tauri::async_runtime::spawn_blocking(move || offer(&app, &tab, login));
}

/// Asks the user whether to save a login that worked, unless it is saved or they said never.
fn offer(app: &AppHandle, tab: &str, login: Worked) -> Option<()> {
    let state = app.state::<AppState>();
    let db = &state.ready().ok()?.db;
    let views = app.state::<Views>();
    let (tag, profile) = (views.place(tab)?.0, views.profile_of(tab)?);
    let Worked { origin, sent } = login;
    if !vault::offers(db, &origin).ok()? {
        return None;
    }
    let saved = vault::for_page(db, &profile, &origin).ok()?;
    let (username, update) = match decide(&saved, &sent.username, &sent.password, sent.kind) {
        Offer::Nothing => return None,
        Offer::New => (sent.username, false),
        Offer::Change(id) => (saved.into_iter().find(|k| k.id == id)?.username, true),
    };
    let offered = Offered {
        profile: profile.clone(),
        origin: origin.clone(),
        password: sent.password,
    };
    app.state::<Logins>()
        .lock()
        .offers
        .insert(tab.to_string(), offered);
    let report = OfferReport {
        origin,
        username,
        profile,
        update,
        tag,
    };
    views::tell(app, OFFER_EVENT, Some(report));
    Some(())
}

/// Another page came in place of `tab`'s, and still loads.
pub(super) fn started(app: &AppHandle, tab: &str) {
    let state = app.state::<Logins>();
    if let Some(page) = state.lock().tabs.get_mut(tab) {
        page.started();
    }
}

/// `tab`'s page at `url` is there.
pub(super) fn finished(app: &AppHandle, tab: &str, url: &Url) {
    let origin = vault::origin_of(url.as_str());
    let state = app.state::<Logins>();
    let mut known = state.lock();
    let page = known.tabs.entry(tab.to_string()).or_default();
    page.finished(origin, Instant::now());
    drop(known);
    look(app, tab);
}

/// Forgets what is known of `tab`: its page closed.
pub(super) fn forget(app: &AppHandle, tab: &str) {
    let state = app.state::<Logins>();
    let mut known = state.lock();
    known.tabs.remove(tab);
    known.offers.remove(tab);
}

/// Every saved login, without its password.
#[tauri::command]
pub async fn browser_logins(state: State<'_, AppState>) -> Result<Vec<Login>, ApiError> {
    Ok(vault::list(&state.ready()?.db)?)
}

/// The password of login `id`, which the user asked to see or copy.
#[tauri::command]
pub async fn browser_login_password(
    state: State<'_, AppState>,
    id: String,
) -> Result<String, ApiError> {
    vault::password(&state.ready()?.db, &id)?.ok_or_else(|| failed("no such login"))
}

/// Saves a login the user typed in Settings, or changes one.
#[tauri::command]
pub async fn browser_login_save(
    state: State<'_, AppState>,
    login: Input,
) -> Result<String, ApiError> {
    Ok(vault::save(&state.ready()?.db, &login)?)
}

/// Deletes logins.
#[tauri::command]
pub async fn browser_logins_remove(
    state: State<'_, AppState>,
    ids: Vec<String>,
) -> Result<(), ApiError> {
    Ok(vault::remove(&state.ready()?.db, &ids)?)
}

/// Fills login `id`, which the user picked, into `tab`'s page.
#[tauri::command]
pub async fn browser_login_fill(
    app: AppHandle,
    tab: String,
    id: String,
) -> Result<Filled, ApiError> {
    let profile = app.state::<Views>().profile_of(&tab);
    let page = engine_of(&app, &tab)
        .and_then(|e| e.status(&app, &tab))
        .and_then(|(url, _)| vault::origin_of(url.as_str()));
    let (Some(profile), Some(origin)) = (profile, page) else {
        return Ok(Filled::None);
    };
    let kept = vault::for_page(&app.state::<AppState>().ready()?.db, &profile, &origin)?;
    let Some(login) = kept.into_iter().find(|k| k.id == id) else {
        return Ok(Filled::None);
    };
    let js = fill_script(&origin, &login.username, &login.password);
    let answer = ask(&app, &tab, &js).await;
    Ok(answer
        .and_then(|json| serde_json::from_str(&json).ok())
        .unwrap_or(Filled::None))
}

/// The password `tab`'s question is about, which the user asked to see.
#[tauri::command]
pub async fn browser_login_offered(
    logins: State<'_, Logins>,
    tab: String,
) -> Result<String, ApiError> {
    let known = logins.lock();
    let offered = known.offers.get(&tab);
    offered
        .map(|o| o.password.clone())
        .ok_or_else(|| failed("nothing is offered"))
}

/// Does what the user answered to `tab`'s question.
#[tauri::command]
pub async fn browser_login_answer(
    state: State<'_, AppState>,
    logins: State<'_, Logins>,
    tab: String,
    answer: LoginAnswer,
) -> Result<(), ApiError> {
    let offered = logins.lock().offers.get(&tab).cloned();
    let Some(offered) = offered else {
        return Ok(());
    };
    let db = &state.ready()?.db;
    match answer {
        LoginAnswer::Save { username } => keep(db, offered, username)?,
        LoginAnswer::Never => vault::set_offers(db, &offered.origin, false)?,
        LoginAnswer::NotNow => {}
    }
    // Only now: a login that could not be saved can be tried again.
    logins.lock().offers.remove(&tab);
    Ok(())
}

/// Saves an offered login under `username`, over the one of that name if there is one.
fn keep(db: &Db, offered: Offered, username: String) -> Result<(), ApiError> {
    let saved = vault::for_page(db, &offered.profile, &offered.origin)?;
    let login = Input {
        id: saved
            .into_iter()
            .find(|k| k.username == username)
            .map(|k| k.id),
        profile: offered.profile,
        url: offered.origin,
        username,
        password: Some(offered.password),
    };
    vault::save(db, &login)?;
    Ok(())
}

/// Lets the user pick a CSV file and adds its logins to `profile`. None: they cancelled.
#[tauri::command]
pub async fn browser_logins_import(
    app: AppHandle,
    profile: String,
) -> Result<Option<Merged>, ApiError> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let files = app.dialog().file().add_filter("CSV", &["csv"]);
    files.pick_file(move |f| {
        let _ = tx.send(f);
    });
    let Some(path) = rx.await.ok().flatten().and_then(|f| f.into_path().ok()) else {
        return Ok(None);
    };
    let profile = super::profiles::existing(&app, &profile)?;
    let state = app.state::<AppState>();
    import(&state.ready()?.db, &profile, &path).map(Some)
}

/// Adds the logins of the CSV file at `path` to `profile`.
fn import(db: &Db, profile: &str, path: &Path) -> Result<Merged, ApiError> {
    let refused = |code: &'static str| ApiError::new(code, "not a file of logins");
    let size = std::fs::metadata(path).map_err(failed)?.len();
    if size > FILE_MAX {
        return Err(refused("browser.logins_many"));
    }
    let bytes = std::fs::read(path).map_err(failed)?;
    let text = String::from_utf8(bytes).map_err(|_| refused("browser.logins_file"))?;
    let (rows, unread) = csv::read(&text).map_err(refused)?;
    let mut done = vault::merge(db, profile, &rows)?;
    done.invalid += unread;
    Ok(done)
}

/// Lets the user pick where every login goes as a CSV file, passwords readable. False: they
/// cancelled.
#[tauri::command]
pub async fn browser_logins_export(app: AppHandle) -> Result<bool, ApiError> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let files = app.dialog().file().add_filter("CSV", &["csv"]);
    files.set_file_name("logins.csv").save_file(move |f| {
        let _ = tx.send(f);
    });
    let Some(path) = rx.await.ok().flatten().and_then(|f| f.into_path().ok()) else {
        return Ok(false);
    };
    let rows = vault::rows(&app.state::<AppState>().ready()?.db)?;
    export(&path, &rows).map_err(failed)?;
    Ok(true)
}

/// Writes `rows` to `path`, which only the user can read.
fn export(path: &PathBuf, rows: &[vault::Row]) -> std::io::Result<()> {
    use std::io::Write;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(path)?;
    // A file that was there keeps its own mode.
    #[cfg(unix)]
    file.set_permissions(std::os::unix::fs::PermissionsExt::from_mode(0o600))?;
    file.write_all(csv::write(rows).as_bytes())
}

/// The settings of saved logins.
#[tauri::command]
pub async fn browser_login_settings(state: State<'_, AppState>) -> Result<LoginSettings, ApiError> {
    let db = &state.ready()?.db;
    let mut never = vault::never(db)?;
    let offer = !never.iter().any(|site| site == EVERYWHERE);
    never.retain(|site| site != EVERYWHERE);
    Ok(LoginSettings {
        offer,
        never,
        sync: vault::syncs(db)?,
    })
}

/// Offers to save the logins of `site` (none: of any site), or no more.
#[tauri::command]
pub async fn browser_logins_offer(
    app: AppHandle,
    site: Option<String>,
    on: bool,
) -> Result<(), ApiError> {
    let site = site.as_deref().unwrap_or(EVERYWHERE);
    vault::set_offers(&app.state::<AppState>().ready()?.db, site, on)?;
    ready(&app)
}

/// Turns sending logins to the user's other devices on or off.
#[tauri::command]
pub async fn browser_logins_sync(state: State<'_, AppState>, on: bool) -> Result<(), ApiError> {
    Ok(vault::set_syncs(&state.ready()?.db, on)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_answers_only_for_the_site_that_is_asked() {
        let js = look_script("https://a.com");
        assert!(js.starts_with("location.origin === \"https://a.com\" ? ("));
        assert!(js.ends_with(")('look') : null"), "{js}");
    }

    #[test]
    fn a_login_is_never_named_before_the_address_is_checked() {
        let js = fill_script("https://a.com", "lu\"cia", "');alert(1)//\"");
        assert!(js.starts_with("location.origin === \"https://a.com\" ? ("));
        assert!(
            js.ends_with(r#")('fill', "lu\"cia", "');alert(1)//\"") : 'none'"#),
            "{js}"
        );
    }

    #[test]
    fn an_offered_login_goes_over_the_one_of_its_name() {
        let (_d, db) = crate::storage::test_db();
        let offered = |password: &str| Offered {
            profile: "default".into(),
            origin: "https://a.com".into(),
            password: password.into(),
        };
        keep(&db, offered("one"), "lucia".into()).unwrap();
        keep(&db, offered("two"), "lucia".into()).unwrap();
        keep(&db, offered("three"), "work".into()).unwrap();
        let rows = vault::rows(&db).unwrap();
        let all: Vec<_> = rows.iter().map(|r| (&*r.username, &*r.password)).collect();
        assert_eq!(all, [("lucia", "two"), ("work", "three")]);
    }

    #[test]
    fn what_is_exported_can_be_imported_and_only_the_user_can_read_it() {
        let (d, db) = crate::storage::test_db();
        let path = d.path().join("logins.csv");
        std::fs::write(&path, "url,username,password\nhttps://a.com,me,pw\nx\n").unwrap();
        let done = import(&db, "default", &path).unwrap();
        assert_eq!((done.imported, done.invalid), (1, 1));
        export(&path, &vault::rows(&db).unwrap()).unwrap();
        assert_eq!(import(&db, "default", &path).unwrap().duplicates, 1);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        std::fs::write(&path, [0xff, 0xfe]).unwrap();
        let refused = import(&db, "default", &path).unwrap_err();
        assert_eq!(refused.code, "browser.logins_file");
    }
}
