//! The Browser's open pages: one native view per browser tab, which engine draws
//! each, and what they tell the main webview (address, title, sound, a wanted new
//! window), always tagged with the project and tab they belong to.

use super::{EngineKind, engine};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, Url};

/// The event that tells the main webview the address a page started loading.
const URL_EVENT: &str = "browser://url";
/// The event that tells the main webview the page's title (it names the tab).
const TITLE_EVENT: &str = "browser://title";
/// The event for what changes without a load: the address a page's script set, and sound.
const STATUS_EVENT: &str = "browser://status";
/// The event for a link that wants a new window: it opens as a tab.
const POPUP_EVENT: &str = "browser://popup";

/// How often the open pages are looked at for `STATUS_EVENT` (only while there are any).
const WATCH: Duration = Duration::from_secs(2);
/// The least time between two new windows of one page, so a script can't open tabs without end.
const POPUP_GAP: Duration = Duration::from_secs(1);

/// The project and tab a page belongs to.
#[derive(Debug, Clone, Default, Serialize, specta::Type)]
#[serde(rename = "BrowserTag")] // The UI's name for it; never reaches the JSON.
struct Tag {
    project: String,
    tab: String,
}

/// A page's address as the main webview receives it (also a wanted new window's).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename = "BrowserReport")] // The UI's name for it; never reaches the JSON.
struct Report {
    url: String,
    #[serde(flatten)]
    tag: Tag,
}

/// The page's title as the main webview receives it.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename = "BrowserTitle")] // The UI's name for it; never reaches the JSON.
struct TitleReport {
    title: String,
    #[serde(flatten)]
    tag: Tag,
}

/// The page's current address and whether it plays sound.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename = "BrowserStatus")] // The UI's name for it; never reaches the JSON.
struct StatusReport {
    url: String,
    audible: bool,
    #[serde(flatten)]
    tag: Tag,
}

/// One open page.
#[derive(Debug, Clone)]
struct Page {
    project: String,
    engine: EngineKind,
    /// The last address and sound told to the main webview.
    told: (String, bool),
    popup: Option<Instant>,
}

/// The open pages by tab, and whether the thread that watches them runs.
#[derive(Default)]
struct Open {
    pages: HashMap<String, Page>,
    watched: bool,
}

/// Every open page, by browser tab id.
#[derive(Default)]
pub struct Views(Mutex<Open>);

impl Views {
    /// The registry, locked. Never held across a call into a webview: those wait for
    /// the main thread, which may itself be waiting for this lock.
    fn lock(&self) -> std::sync::MutexGuard<'_, Open> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Records `tab`'s page of `project` as drawn by `engine`; returns the engine that
    /// drew it before, when it was another one.
    pub(super) fn opened(
        &self,
        project: &str,
        tab: &str,
        engine: EngineKind,
    ) -> Option<EngineKind> {
        let page = Page {
            project: project.to_string(),
            engine,
            told: Default::default(),
            popup: None,
        };
        let old = self.lock().pages.insert(tab.to_string(), page)?;
        (old.engine != engine).then_some(old.engine)
    }

    /// Forgets `tab`'s page, returning the engine that drew it.
    pub(super) fn closed(&self, tab: &str) -> Option<EngineKind> {
        self.lock().pages.remove(tab).map(|p| p.engine)
    }

    /// The engine drawing `tab`'s page, if it has one.
    pub(super) fn engine_of(&self, tab: &str) -> Option<EngineKind> {
        self.lock().pages.get(tab).map(|p| p.engine)
    }

    /// Every open tab.
    pub(super) fn tabs(&self) -> Vec<String> {
        self.lock().pages.keys().cloned().collect()
    }

    /// `tab`'s tag; none once its page is closed, so a late report is dropped.
    fn tag(&self, tab: &str) -> Option<Tag> {
        self.lock().pages.get(tab).map(|p| Tag {
            project: p.project.clone(),
            tab: tab.to_string(),
        })
    }

    /// The report for `tab`'s page starting to load `url`; none for a page's own
    /// `about:blank` and the like (only web addresses reach the field).
    fn loading(&self, tab: &str, url: &Url) -> Option<Report> {
        if !matches!(url.scheme(), "http" | "https") {
            return None;
        }
        let tag = self.tag(tab)?;
        if let Some(page) = self.lock().pages.get_mut(tab) {
            page.told.0 = url.to_string();
        }
        Some(Report {
            url: url.to_string(),
            tag,
        })
    }

    /// The report for `tab`'s page being at `url`, playing sound or not; none when nothing changed.
    fn status(&self, tab: &str, url: &Url, audible: bool) -> Option<StatusReport> {
        if !matches!(url.scheme(), "http" | "https") {
            return None;
        }
        let tag = self.tag(tab)?;
        let now = (url.to_string(), audible);
        let mut open = self.lock();
        let page = open.pages.get_mut(tab)?;
        if page.told == now {
            return None;
        }
        page.told = now.clone();
        Some(StatusReport {
            url: now.0,
            audible,
            tag,
        })
    }

    /// The report for `tab`'s page asking for a new window at `at`; none when it asks too often.
    fn popup(&self, tab: &str, url: &Url, at: Instant) -> Option<Report> {
        let tag = self.tag(tab)?;
        let mut open = self.lock();
        let page = open.pages.get_mut(tab)?;
        if page.popup.is_some_and(|last| at - last < POPUP_GAP) {
            return None;
        }
        page.popup = Some(at);
        Some(Report {
            url: url.to_string(),
            tag,
        })
    }
}

/// Sends `payload` to the main webview, if there is one to send.
fn tell<T: Serialize + Clone>(app: &AppHandle, event: &str, payload: Option<T>) {
    if let Some(payload) = payload {
        let _ = app.emit_to("main", event, payload);
    }
}

/// `tab`'s page started loading `url`.
pub(super) fn loading(app: &AppHandle, tab: &str, url: &Url) {
    tell(app, URL_EVENT, app.state::<Views>().loading(tab, url));
}

/// `tab`'s page has a new title.
pub(super) fn titled(app: &AppHandle, tab: &str, title: &str) {
    let tag = app.state::<Views>().tag(tab);
    let title = title.to_string();
    tell(app, TITLE_EVENT, tag.map(|tag| TitleReport { title, tag }));
}

/// `tab`'s page wants a new window for `url` (already checked by `allowed`).
pub(super) fn popup(app: &AppHandle, tab: &str, url: &Url) {
    let report = app.state::<Views>().popup(tab, url, Instant::now());
    tell(app, POPUP_EVENT, report);
}

/// Watches the open pages until none is left: an address changed by the page's own
/// script (no load to report it) and sound starting or stopping.
pub(super) fn watch(app: &AppHandle) {
    if std::mem::replace(&mut app.state::<Views>().lock().watched, true) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(WATCH);
            let views = app.state::<Views>();
            for tab in views.tabs() {
                let status = views
                    .engine_of(&tab)
                    .and_then(|kind| engine(kind).ok())
                    .and_then(|e| e.status(&app, &tab));
                if let Some((url, audible)) = status {
                    tell(&app, STATUS_EVENT, views.status(&tab, &url, audible));
                }
            }
            let mut open = views.lock();
            if open.pages.is_empty() {
                open.watched = false;
                return;
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    /// Two tabs of one project and one of another.
    fn views() -> Views {
        let v = Views::default();
        v.opened("p1", "b1", EngineKind::System);
        v.opened("p1", "b2", EngineKind::System);
        v.opened("p2", "b3", EngineKind::System);
        v
    }

    #[test]
    fn a_report_carries_its_pages_own_project_and_tab() {
        let v = views();
        let page = url("http://localhost:5173/pricing");
        assert_eq!(
            serde_json::to_value(v.loading("b1", &page)).unwrap(),
            serde_json::json!({ "url": "http://localhost:5173/pricing", "project": "p1", "tab": "b1" })
        );
        assert_eq!(v.loading("b3", &page).unwrap().tag.project, "p2");
        // A page's own `about:blank` never reaches the field.
        assert!(v.loading("b1", &url("about:blank")).is_none());
        // A closed page's late report goes nowhere.
        assert_eq!(v.closed("b1"), Some(EngineKind::System));
        assert!(v.loading("b1", &page).is_none());
        assert!(v.tag("b1").is_none());
    }

    #[test]
    fn a_status_is_told_only_when_the_address_or_the_sound_changed() {
        let v = views();
        v.loading("b1", &url("https://a.com/"));
        assert!(v.status("b1", &url("https://a.com/"), false).is_none());
        assert_eq!(
            serde_json::to_value(v.status("b1", &url("https://a.com/#2"), true)).unwrap(),
            serde_json::json!({ "url": "https://a.com/#2", "audible": true, "project": "p1", "tab": "b1" })
        );
        assert!(v.status("b1", &url("https://a.com/#2"), true).is_none());
        assert!(v.status("b1", &url("https://a.com/#2"), false).is_some());
        assert!(v.status("b1", &url("about:blank"), true).is_none());
    }

    #[test]
    fn a_page_can_not_open_tabs_without_end() {
        let v = views();
        let now = Instant::now();
        assert!(v.popup("b1", &url("https://a.com/"), now).is_some());
        assert!(v.popup("b1", &url("https://a.com/"), now).is_none());
        // Another page has its own allowance.
        assert!(v.popup("b2", &url("https://a.com/"), now).is_some());
        assert!(
            v.popup("b1", &url("https://a.com/"), now + POPUP_GAP)
                .is_some()
        );
    }

    #[test]
    fn opening_in_the_other_engine_names_the_one_to_close() {
        let v = views();
        assert_eq!(v.opened("p1", "b1", EngineKind::System), None);
        assert_eq!(
            v.opened("p1", "b1", EngineKind::Chromium),
            Some(EngineKind::System)
        );
        assert_eq!(v.engine_of("b1"), Some(EngineKind::Chromium));
        assert_eq!(v.engine_of("gone"), None);
    }
}
