//! The Browser: one native view per browser tab in the main window, laid over the
//! tab's content area and drawn by an engine (spec step 2.22): the system's own
//! webview (`system.rs`), or Chromium (`chromium.rs`, the `cef` feature, macOS for
//! now). It shows any http or https page and no capability reaches it
//! (`tests/guard_browser_capability.rs`). What Nexum runs inside a page: back and
//! forward, `form_text.js`, once, before freeing a page that is out of view, `find.js`,
//! while the find bar is open, and `design.js`, while Design Mode is on.
//! What sites store is kept apart per profile, in memory; only cookies are kept, encrypted
//! (`profiles/`).
//! Whatever a page answers is untrusted: it is only compared with what Nexum expects, and
//! what Design Mode returns is cut to size and used as text (`design.rs`).

use crate::commands::ApiError;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager, Url};

#[cfg(all(feature = "cef", target_os = "macos"))]
mod chromium;
pub mod design;
pub mod downloads;
pub mod import;
pub mod logins;
mod native;
pub mod profiles;
mod system;
mod views;

pub use downloads::Downloads;
pub use profiles::Jars;
pub use views::Views;

/// Which engine draws the Browser's pages.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
#[serde(rename = "BrowserEngine")] // The UI's name for it; never reaches the JSON.
pub enum EngineKind {
    /// The system's own webview (WKWebView, WebView2, WebKitGTK).
    System,
    /// Chromium through CEF (beta).
    Chromium,
}

/// A device a page can be tried as (the page menu's Screen size): it gets that device's
/// browser introduction. Nothing else of the device is imitated.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
#[serde(rename = "BrowserDevice")] // The UI's name for it; never reaches the JSON.
pub enum Device {
    Iphone,
    Pixel,
    Ipad,
}

impl Device {
    /// The user agent of the device's own browser.
    // shortcut: fixed versions, update them with `SAFARI`.
    fn user_agent(self) -> &'static str {
        match self {
            Self::Iphone => {
                "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1"
            }
            Self::Ipad => {
                "Mozilla/5.0 (iPad; CPU OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1"
            }
            // Chrome on Android names every device "K", so sites can't tell models apart.
            Self::Pixel => {
                "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36"
            }
        }
    }
}

/// The user agent for a page tried as `device`, or for this computer's own browser; none
/// keeps the web view's.
fn introduction(device: Option<Device>) -> Option<String> {
    device.map_or_else(
        || user_agent(std::env::consts::OS, std::env::consts::ARCH),
        |d| Some(d.user_agent().to_string()),
    )
}

/// A Browser move the toolbar asks for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    Back,
    Forward,
    Reload,
    /// Reload without the cache.
    HardReload,
    Devtools,
}

/// Takes the JSON a script run in a page came back with.
pub type Answer = Box<dyn Fn(String) + Send>;

/// One way of drawing the Browser's pages, each known by its tab's id.
pub trait BrowserEngine: Send + Sync {
    /// Loads `url` in `tab`'s view, creating it over `rect` the first time, in `profile`
    /// (which is open) and tried as `device`.
    fn open(
        &self,
        app: &AppHandle,
        tab: &str,
        profile: &str,
        url: Url,
        rect: Rect,
        device: Option<Device>,
    ) -> Result<(), ApiError>;
    /// Loads `tab`'s page again as `device`'s browser, or as this computer's.
    fn device(&self, app: &AppHandle, tab: &str, device: Option<Device>) -> Result<(), ApiError>;
    /// Shows `tab`'s view over `rect`, if there is one.
    fn bounds(&self, app: &AppHandle, tab: &str, rect: Rect) -> Result<(), ApiError>;
    /// Hides `tab`'s view, if there is one.
    fn hide(&self, app: &AppHandle, tab: &str) -> Result<(), ApiError>;
    /// Back, forward, a reload, or the developer tools.
    fn go(&self, app: &AppHandle, tab: &str, action: Action) -> Result<(), ApiError>;
    /// Draws `tab`'s page `factor` times its normal size, on every page it goes to.
    fn zoom(&self, app: &AppHandle, tab: &str, factor: f64) -> Result<(), ApiError>;
    /// Closes `tab`'s view.
    fn close(&self, app: &AppHandle, tab: &str) -> Result<(), ApiError>;
    /// `tab`'s current address and whether it plays sound; none when it can't be told.
    fn status(&self, app: &AppHandle, tab: &str) -> Option<(Url, bool)>;
    /// Runs `js` in `tab`'s page and hands its result, as JSON, to `answer`.
    fn eval(&self, app: &AppHandle, tab: &str, js: &str, answer: Answer) -> Result<(), ApiError>;
    /// Hands `made` a PNG of what `tab`'s page shows now.
    fn picture(&self, app: &AppHandle, tab: &str, made: design::Picture) -> Result<(), ApiError>;
}

/// The engines this build has, the default first.
pub fn available() -> Vec<EngineKind> {
    [EngineKind::System, EngineKind::Chromium]
        .into_iter()
        .filter(|k| engine(*k).is_ok())
        .collect()
}

/// The engine for `kind`, or `browser.unavailable` when this build lacks it.
pub fn engine(kind: EngineKind) -> Result<&'static dyn BrowserEngine, ApiError> {
    match kind {
        EngineKind::System => Ok(&system::System),
        #[cfg(all(feature = "cef", target_os = "macos"))]
        EngineKind::Chromium => Ok(&chromium::Chromium),
        #[cfg(not(all(feature = "cef", target_os = "macos")))]
        EngineKind::Chromium => Err(ApiError::new(
            "browser.unavailable",
            "this build has no Chromium engine",
        )),
    }
}

/// Shuts the Chromium engine down on quit, if it started.
pub fn shutdown() {
    #[cfg(all(feature = "cef", target_os = "macos"))]
    chromium::shutdown();
}

/// What every page's webview label starts with; the tab's id follows. No capability may match one.
pub const LABEL: &str = "browser-";

/// The webview label of `tab`'s page.
pub(crate) fn label(tab: &str) -> String {
    format!("{LABEL}{tab}")
}

/// `tab` when it is a plain id (letters, digits, `-`), as every tab's is: it becomes part of a label.
fn checked_tab(tab: &str) -> Result<&str, ApiError> {
    let plain = tab.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
    if plain && !tab.is_empty() && tab.len() <= 64 {
        Ok(tab)
    } else {
        Err(ApiError::new("browser.failed", "not a tab id"))
    }
}

/// The engine drawing `tab`'s page, or none when it has no page open.
fn engine_of(app: &AppHandle, tab: &str) -> Option<&'static dyn BrowserEngine> {
    engine(app.state::<Views>().engine_of(tab)?).ok()
}

/// Whether the Browser may load `url`: http or https only, never Nexum's own
/// address (`app`, the main webview's) nor a host Tauri serves its own
/// protocols on (`*.localhost`, as `http://tauri.localhost` on Windows), where
/// a page would count as Nexum and could call its commands.
pub fn allowed(url: &Url, app: Option<&Url>) -> bool {
    let web = matches!(url.scheme(), "http" | "https");
    let tauri_host = url.host_str().is_some_and(|h| h.ends_with(".localhost"));
    let own = app.is_some_and(|a| a.origin() == url.origin());
    web && !tauri_host && !own
}

/// Whether a navigation inside the Browser may go on: what `allowed` loads,
/// plus the blank, `data:` and `blob:` frames pages make for themselves
/// (the check sees sub-frames too, and those carry no origin of Nexum's).
pub fn navigable(url: &Url, app: Option<&Url>) -> bool {
    match url.scheme() {
        "about" | "data" => true,
        // `blob:<origin>/<id>` belongs to the origin it was made on.
        "blob" => Url::parse(url.path()).is_ok_and(|inner| allowed(&inner, app)),
        _ => allowed(url, app),
    }
}

/// The Safari version the Browser's user agent names.
// shortcut: a fixed version, update it when Safari's next major release ships
// (sites that sniff versions start serving old-browser pages to stale ones).
pub(crate) const SAFARI: &str = "18.5";

/// The user agent of the platform's usual browser for `os` and `arch`
/// (`std::env::consts` values), or None to keep the webview's own. Without
/// Safari's tokens, the bare WKWebView user agent gets sites' no-JS fallback
/// pages (Google's basic HTML page, for one).
pub(crate) fn user_agent(os: &str, arch: &str) -> Option<String> {
    let platform = match os {
        // WebKit reports this frozen version on every macOS, Intel or Apple silicon.
        "macos" => "Macintosh; Intel Mac OS X 10_15_7".to_string(),
        "linux" => format!("X11; Linux {arch}"),
        // WebView2 already sends Edge's user agent, with `Edg/`.
        _ => return None,
    };
    Some(format!(
        "Mozilla/5.0 ({platform}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/{SAFARI} Safari/605.1.15"
    ))
}

/// Where the webview goes: the panel's content area in CSS pixels of the main
/// window, which are Tauri's logical pixels (the scale factor is applied for us).
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(deny_unknown_fields)] // A command input: a wrong key fails instead of being dropped.
pub struct Rect {
    pub(crate) x: f64,
    pub(crate) y: f64,
    pub(crate) width: f64,
    pub(crate) height: f64,
}

/// The main webview's address: Nexum's own, which the Browser never loads.
pub(crate) fn app_url(app: &AppHandle) -> Option<Url> {
    app.get_webview("main")?.url().ok()
}

/// An error a Browser command returns (shown in the error bar).
pub(crate) fn failed(e: impl std::fmt::Display) -> ApiError {
    ApiError::new("browser.failed", e.to_string())
}

/// `url` parsed and checked by `allowed`.
fn checked(app: &AppHandle, url: &str) -> Result<Url, ApiError> {
    Url::parse(url)
        .ok()
        .filter(|u| allowed(u, app_url(app).as_ref()))
        .ok_or_else(|| ApiError::new("browser.refused", "only http and https pages open here"))
}

/// Tells the pages which keys are Nexum's from now on (the user can change them).
#[tauri::command]
pub fn browser_keys(keys: Vec<native::PageKey>) {
    native::set_keys(&keys);
}

/// The engines this build has (Settings → Browser shows only when there is a choice).
#[tauri::command]
pub async fn browser_engines() -> Vec<EngineKind> {
    available()
}

/// Loads `url` in the page of `project`'s browser tab `tab` with `engine`, creating its view
/// over `rect` the first time, signed in as `profile` is (the default one when that is gone).
/// A view of the other engine or another profile closes first.
// Async: creating a webview from a command running on the main thread deadlocks on Windows.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn browser_open(
    app: AppHandle,
    url: String,
    rect: Rect,
    project: String,
    tab: String,
    profile: String,
    engine: EngineKind,
    device: Option<Device>,
) -> Result<(), ApiError> {
    let url = checked(&app, &url)?;
    let tab = checked_tab(&tab)?;
    let next = self::engine(engine)?;
    let profile = profiles::existing(&app, &profile)?;
    logins::ready(&app)?;
    if let Some(old) = app.state::<Views>().opened(&project, tab, engine, &profile) {
        self::engine(old)?.close(&app, tab)?;
    }
    // The Chromium engine keeps its own (`chromium.rs`).
    let ready = match engine {
        EngineKind::System => profiles::open(&app, &profile),
        EngineKind::Chromium => Ok(()),
    };
    if let Err(e) = ready.and_then(|_| next.open(&app, tab, &profile, url, rect, device)) {
        app.state::<Views>().closed(tab);
        return Err(e);
    }
    views::watch(&app);
    Ok(())
}

/// Shows `tab`'s page over `rect` (after a resize, or when it may show again).
#[tauri::command]
pub async fn browser_bounds(app: AppHandle, tab: String, rect: Rect) -> Result<(), ApiError> {
    engine_of(&app, &tab).map_or(Ok(()), |e| e.bounds(&app, &tab, rect))
}

/// Hides `tab`'s page (another tab shown, or something drawn on top).
#[tauri::command]
pub async fn browser_hide(app: AppHandle, tab: String) -> Result<(), ApiError> {
    engine_of(&app, &tab).map_or(Ok(()), |e| e.hide(&app, &tab))
}

/// Back, forward, a reload, or the developer tools, in `tab`'s page.
#[tauri::command]
pub async fn browser_go(app: AppHandle, tab: String, action: Action) -> Result<(), ApiError> {
    engine_of(&app, &tab).map_or(Ok(()), |e| e.go(&app, &tab, action))
}

/// Loads `tab`'s page again as `device`'s browser, or as this computer's.
#[tauri::command]
pub async fn browser_device(
    app: AppHandle,
    tab: String,
    device: Option<Device>,
) -> Result<(), ApiError> {
    engine_of(&app, &tab).map_or(Ok(()), |e| e.device(&app, &tab, device))
}

/// Zooms `tab`'s page to `percent`: up to Chrome's 500, and below its 25 for a large screen
/// drawn small enough to fit.
#[tauri::command]
pub async fn browser_zoom(app: AppHandle, tab: String, percent: f64) -> Result<(), ApiError> {
    let factor = percent.clamp(2.0, 500.0) / 100.0;
    engine_of(&app, &tab).map_or(Ok(()), |e| e.zoom(&app, &tab, factor))
}

/// Where find in a page stands: hit `at` (from 0) of `total`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename = "BrowserFound")] // The UI's name for it; never reaches the JSON.
pub struct Found {
    at: u32,
    total: u32,
}

/// The longest text looked for.
const FIND_MAX: usize = 200;

/// The script that looks for `query` in a page, at hit `at` or the first in view.
fn find_script(query: &str, at: Option<u32>) -> String {
    let query: String = query.chars().take(FIND_MAX).collect();
    // JSON is valid JavaScript, so nothing typed can end the string and run.
    let args = serde_json::json!([query, at]);
    format!("({})(...{args})", include_str!("find.js"))
}

/// What a page answered to `find_script`; no hits when it makes no sense.
fn found(answer: Option<String>) -> Found {
    answer
        .and_then(|json| serde_json::from_str::<Found>(&json).ok())
        .filter(|f| f.at < f.total)
        .unwrap_or_default()
}

/// Marks every `query` in `tab`'s page and goes to hit `at`, or the first in view; an
/// empty one removes the marks.
#[tauri::command]
pub async fn browser_find(
    app: AppHandle,
    tab: String,
    query: String,
    at: Option<u32>,
) -> Result<Found, ApiError> {
    Ok(found(ask(&app, &tab, &find_script(&query, at)).await))
}

/// Closes `tab`'s page (its tab closed).
#[tauri::command]
pub async fn browser_close(app: AppHandle, tab: String) -> Result<(), ApiError> {
    downloads::leave(&app, &tab);
    close(&app, &tab)
}

/// Closes `tab`'s page, if it is open.
fn close(app: &AppHandle, tab: &str) -> Result<(), ApiError> {
    logins::forget(app, tab);
    match app.state::<Views>().closed(tab) {
        Some(kind) => engine(kind)?.close(app, tab),
        None => Ok(()),
    }
}

/// Closes every page: the main webview starts over and no tab of its knows them any more.
pub fn close_all(app: &AppHandle) {
    for tab in app.state::<Views>().tabs() {
        downloads::leave(app, &tab);
        let _ = close(app, &tab);
    }
}

/// How long a page gets to answer a script.
const ANSWER: Duration = Duration::from_secs(2);

/// Runs `js` in `tab`'s page and returns its result as JSON; none when it fails or takes too long.
async fn ask(app: &AppHandle, tab: &str, js: &str) -> Option<String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let tx = Mutex::new(Some(tx));
    let answer: Answer = Box::new(move |json| {
        if let Some(tx) = tx.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let _ = tx.send(json);
        }
    });
    engine_of(app, tab)?.eval(app, tab, js, answer).ok()?;
    tokio::time::timeout(ANSWER, rx).await.ok()?.ok()
}

/// Frees `tab`'s page, which is out of view, and returns the address to load when it
/// comes back. Returns null and keeps the page when it plays sound, may hold text the
/// user typed, or doesn't answer.
#[tauri::command]
pub async fn browser_sleep(app: AppHandle, tab: String) -> Result<Option<String>, ApiError> {
    if app.state::<Downloads>().running(&tab) {
        return Ok(None);
    }
    let Some((url, false)) = engine_of(&app, &tab).and_then(|e| e.status(&app, &tab)) else {
        return Ok(None);
    };
    if ask(&app, &tab, include_str!("form_text.js"))
        .await
        .as_deref()
        != Some(r#""clean""#)
    {
        return Ok(None);
    }
    close(&app, &tab)?;
    Ok(Some(url.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ok(url: &str, app: &str) -> bool {
        allowed(&Url::parse(url).unwrap(), Some(&Url::parse(app).unwrap()))
    }

    #[test]
    fn loads_http_and_https_pages_anywhere() {
        let app = "tauri://localhost/";
        assert!(ok("https://example.com/a?b=1", app));
        assert!(ok("http://example.com", app));
        assert!(ok("http://localhost:5173/", app));
        assert!(ok("http://127.0.0.1:3000", app));
        assert!(ok("http://[::1]:6006/", app));
    }

    #[test]
    fn refuses_other_schemes_and_nexums_own_address() {
        let dev = "http://localhost:1420/";
        for url in [
            "javascript:alert(1)",
            "file:///etc/passwd",
            "data:text/html,hi",
            "tauri://localhost/",
            "ipc://localhost/x",
            "asset://localhost/x",
            "about:blank",
            "vscode://file/x",
            "http://localhost:1420/",
            "http://localhost:1420/settings",
            "http://tauri.localhost/",
            "http://ipc.localhost/cmd",
            "https://asset.localhost/x",
        ] {
            assert!(!ok(url, dev), "{url}");
        }
        assert!(!allowed(&Url::parse("tauri://localhost/").unwrap(), None));
    }

    #[test]
    fn a_page_may_still_make_its_own_blank_data_and_blob_frames() {
        let app = Url::parse("tauri://localhost/").unwrap();
        let nav = |u: &str| navigable(&Url::parse(u).unwrap(), Some(&app));
        // The navigation check sees sub-frames too; these carry no origin of Nexum's.
        assert!(nav("about:blank"));
        assert!(nav("about:srcdoc"));
        assert!(nav("data:text/html,hi"));
        assert!(nav("blob:https://example.com/0b6e"));
        assert!(nav("https://example.com/"));
        assert!(!nav("tauri://localhost/"));
        assert!(!nav("file:///etc/passwd"));
        assert!(!nav("http://tauri.localhost/"));
        // A blob takes the origin it was made on: never Nexum's.
        assert!(!nav("blob:tauri://localhost/0b6e"));
        assert!(!nav("blob:http://tauri.localhost/0b6e"));
    }

    #[test]
    fn the_browser_introduces_itself_as_the_platforms_usual_browser() {
        let mac = user_agent("macos", "aarch64").unwrap();
        // WebKit freezes the macOS version in its user agent; Safari's tokens are what sites look for.
        assert!(mac.starts_with("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)"));
        assert!(mac.ends_with(&format!(" Version/{SAFARI} Safari/605.1.15")));
        let linux = user_agent("linux", "x86_64").unwrap();
        assert!(linux.starts_with("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15"));
        assert!(linux.ends_with(" Safari/605.1.15"));
        assert!(
            user_agent("linux", "aarch64")
                .unwrap()
                .contains("Linux aarch64")
        );
        // WebView2 already sends Edge's (with `Edg/`).
        assert_eq!(user_agent("windows", "x86_64"), None);
    }

    #[test]
    fn a_phone_or_tablet_introduces_itself_as_one_on_every_system() {
        assert!(
            Device::Iphone
                .user_agent()
                .contains("(iPhone; CPU iPhone OS ")
        );
        assert!(Device::Iphone.user_agent().contains(" Mobile/"));
        assert!(Device::Ipad.user_agent().contains("(iPad; CPU OS "));
        let pixel = Device::Pixel.user_agent();
        assert!(pixel.contains("Android") && pixel.ends_with(" Mobile Safari/537.36"));
        assert_eq!(
            serde_json::from_value::<Device>("ipad".into()).unwrap(),
            Device::Ipad
        );
    }

    #[test]
    fn a_tab_id_becomes_a_label_only_when_it_is_a_plain_id() {
        let id = "0f8fad5b-d9cb-469f-a165-70867728950e";
        assert_eq!(label(checked_tab(id).unwrap()), format!("browser-{id}"));
        for bad in ["", "a b", "a/b", "main:x", "é", &"a".repeat(65)] {
            assert!(checked_tab(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn this_build_offers_the_system_engine_and_chromium_only_when_built_in() {
        let engines = available();
        assert_eq!(engines.first(), Some(&EngineKind::System));
        assert_eq!(
            engines.contains(&EngineKind::Chromium),
            engine(EngineKind::Chromium).is_ok()
        );
        assert!(engine(EngineKind::System).is_ok());
        if !engines.contains(&EngineKind::Chromium) {
            let err = engine(EngineKind::Chromium).err().unwrap();
            assert_eq!(err.code, "browser.unavailable");
        }
    }

    #[test]
    fn what_is_looked_for_stays_a_string_and_the_answer_must_make_sense() {
        let script = find_script("\"); alert(1); (\"", Some(2));
        assert!(
            script.ends_with(r#"(...["\"); alert(1); (\"",2])"#),
            "{script}"
        );
        assert!(find_script("a", None).ends_with(r#"(...["a",null])"#));
        assert!(find_script(&"a".repeat(9000), None).len() < include_str!("find.js").len() + 300);

        let some = |json: &str| found(Some(json.into()));
        assert_eq!(some(r#"{"at":1,"total":5}"#), Found { at: 1, total: 5 });
        for bad in [
            r#"{"at":5,"total":5}"#,
            r#"{"at":-1,"total":5}"#,
            r#""<b>""#,
            "null",
            "",
        ] {
            assert_eq!(some(bad), Found::default(), "{bad}");
        }
        assert_eq!(found(None), Found::default());
    }

    #[test]
    fn engine_names_and_actions_keep_their_json_spelling() {
        assert_eq!(
            serde_json::to_value([EngineKind::System, EngineKind::Chromium]).unwrap(),
            serde_json::json!(["system", "chromium"])
        );
        for (json, action) in [
            ("back", Action::Back),
            ("forward", Action::Forward),
            ("reload", Action::Reload),
            ("hard_reload", Action::HardReload),
            ("devtools", Action::Devtools),
        ] {
            assert_eq!(
                serde_json::from_value::<Action>(json.into()).unwrap(),
                action
            );
        }
        assert!(serde_json::from_value::<Action>("eval".into()).is_err());
    }
}
