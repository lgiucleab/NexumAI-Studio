//! The right panel's Browser: one native view in the main window, laid over
//! the panel's content area, drawn by an engine (spec step 2.22): the system's
//! own webview (`system.rs`), or Chromium (`chromium.rs`, the `cef` feature,
//! macOS for now). It shows any http or https page; no capability reaches it
//! (`tests/guard_browser_capability.rs`), and Nexum injects nothing but back,
//! forward and reload.

use crate::commands::ApiError;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, Url};

#[cfg(all(feature = "cef", target_os = "macos"))]
mod chromium;
mod system;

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

/// A Browser move the toolbar asks for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Back,
    Forward,
    Reload,
}

/// One way of drawing the Browser's view. Each engine keeps at most one view,
/// which the commands below open, place, hide and close.
pub trait BrowserEngine: Send + Sync {
    /// Loads `url`, creating the view over `rect` the first time.
    fn open(&self, app: &AppHandle, url: Url, rect: Rect) -> Result<(), ApiError>;
    /// Shows the view over `rect`, if there is one.
    fn bounds(&self, app: &AppHandle, rect: Rect) -> Result<(), ApiError>;
    /// Hides the view, if there is one.
    fn hide(&self, app: &AppHandle) -> Result<(), ApiError>;
    /// Back, forward or reload.
    fn go(&self, app: &AppHandle, action: Action) -> Result<(), ApiError>;
    /// Closes the view (the user switched to the other engine).
    fn close(&self, app: &AppHandle) -> Result<(), ApiError>;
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

/// The engine whose view is open now, so a switch closes the other one first.
#[derive(Default)]
pub struct Current(Mutex<Option<EngineKind>>);

/// The engine the last command used (the System one before any open).
fn current(app: &AppHandle) -> Result<&'static dyn BrowserEngine, ApiError> {
    let kind = *app
        .state::<Current>()
        .0
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    engine(kind.unwrap_or(EngineKind::System))
}

/// The Browser webview's label. No capability may match it.
pub const LABEL: &str = "browser";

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

/// The event that tells the main webview the page's current address.
pub(crate) const URL_EVENT: &str = "browser://url";
/// The event that tells the main webview the page's title (it names the tab).
pub(crate) const TITLE_EVENT: &str = "browser://title";

/// The project and right panel tab a load was started for.
#[derive(Debug, Clone, Default, Serialize, specta::Type)]
#[serde(rename = "BrowserTag")] // The UI's name for it; never reaches the JSON.
struct Tag {
    project: String,
    tab: String,
}

/// The project and tab the Browser's current load was started for. A report
/// is tagged with them when it is sent, so one still in flight after the
/// focused project or the shown browser tab changed is recognised (and
/// dropped) by the frontend: the one webview serves every browser tab.
#[derive(Default)]
pub struct LoadTag(Mutex<Tag>);

impl LoadTag {
    /// Marks the loads from now on as `project`'s tab `tab`'s.
    fn set(&self, project: &str, tab: &str) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = Tag {
            project: project.to_string(),
            tab: tab.to_string(),
        };
    }

    /// The current tag.
    fn get(&self) -> Tag {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }
}

/// The page's address as the main webview receives it.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename = "BrowserReport")] // The UI's name for it; never reaches the JSON.
pub(crate) struct Report {
    url: String,
    #[serde(flatten)]
    tag: Tag,
}

/// The page's title as the main webview receives it.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename = "BrowserTitle")] // The UI's name for it; never reaches the JSON.
pub(crate) struct TitleReport {
    title: String,
    #[serde(flatten)]
    tag: Tag,
}

/// The report for a page that started loading at `url`; none for a page's
/// own `about:blank` and the like (only web addresses reach the field).
pub(crate) fn report(url: &Url, tag: &LoadTag) -> Option<Report> {
    matches!(url.scheme(), "http" | "https").then(|| Report {
        url: url.to_string(),
        tag: tag.get(),
    })
}

/// The report for the page's new title.
pub(crate) fn title_report(title: &str, tag: &LoadTag) -> TitleReport {
    TitleReport {
        title: title.to_string(),
        tag: tag.get(),
    }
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

/// The engines this build has (Settings → Browser shows only when there is a choice).
#[tauri::command]
pub async fn browser_engines() -> Vec<EngineKind> {
    available()
}

/// Loads `url` in the Browser for `project`'s right panel tab `tab` with
/// `engine`, creating its view over `rect` the first time. A different engine
/// than last time closes the old view first.
// Async: creating a webview from a command running on the main thread deadlocks on Windows.
#[tauri::command]
pub async fn browser_open(
    app: AppHandle,
    url: String,
    rect: Rect,
    project: String,
    tab: String,
    engine: EngineKind,
) -> Result<(), ApiError> {
    let url = checked(&app, &url)?;
    let next = self::engine(engine)?;
    let previous = app
        .state::<Current>()
        .0
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .replace(engine);
    if let Some(old) = previous.filter(|k| *k != engine) {
        self::engine(old)?.close(&app)?;
    }
    app.state::<LoadTag>().set(&project, &tab);
    next.open(&app, url, rect)
}

/// Shows the Browser over `rect` (after a resize, or when it may show again).
#[tauri::command]
pub async fn browser_bounds(app: AppHandle, rect: Rect) -> Result<(), ApiError> {
    current(&app)?.bounds(&app, rect)
}

/// Hides the Browser (the panel closed, another item, or something drawn on top).
#[tauri::command]
pub async fn browser_hide(app: AppHandle) -> Result<(), ApiError> {
    current(&app)?.hide(&app)
}

/// Back, forward or reload in the Browser's page.
#[tauri::command]
pub async fn browser_go(app: AppHandle, action: Action) -> Result<(), ApiError> {
    current(&app)?.go(&app, action)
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
    fn a_report_carries_the_project_and_tab_its_load_was_started_for() {
        let tag = LoadTag::default();
        tag.set("p1", "b1");
        let page = Url::parse("http://localhost:5173/pricing").unwrap();
        let r = report(&page, &tag).unwrap();
        assert_eq!(
            serde_json::to_value(&r).unwrap(),
            serde_json::json!({ "url": "http://localhost:5173/pricing", "project": "p1", "tab": "b1" })
        );
        // Another tab of the same project takes the webview: its loads are told apart.
        tag.set("p1", "b2");
        assert_eq!(report(&page, &tag).unwrap().tag.tab, "b2");
        tag.set("p2", "b3");
        assert_eq!(report(&page, &tag).unwrap().tag.project, "p2");
        // A page's own `about:blank` never reaches the field.
        assert!(report(&Url::parse("about:blank").unwrap(), &tag).is_none());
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
    fn engine_names_and_actions_keep_their_json_spelling() {
        assert_eq!(
            serde_json::to_value([EngineKind::System, EngineKind::Chromium]).unwrap(),
            serde_json::json!(["system", "chromium"])
        );
        for (json, action) in [
            ("back", Action::Back),
            ("forward", Action::Forward),
            ("reload", Action::Reload),
        ] {
            assert_eq!(
                serde_json::from_value::<Action>(json.into()).unwrap(),
                action
            );
        }
        assert!(serde_json::from_value::<Action>("eval".into()).is_err());
    }

    #[test]
    fn a_title_report_carries_the_same_tag() {
        let tag = LoadTag::default();
        tag.set("p1", "b1");
        assert_eq!(
            serde_json::to_value(title_report("Pricing", &tag)).unwrap(),
            serde_json::json!({ "title": "Pricing", "project": "p1", "tab": "b1" })
        );
    }
}
