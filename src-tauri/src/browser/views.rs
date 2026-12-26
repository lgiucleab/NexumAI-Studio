//! The Browser's open pages: one native view per browser tab, which engine draws
//! each, and what they tell the main webview (address, title, sound, a wanted new
//! window), always tagged with the project and tab they belong to.

use super::native::Key;
use super::{EngineKind, engine, logins, profiles};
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

/// The event for the link under the pointer in a page (an empty address: none).
const LINK_EVENT: &str = "browser://link";
/// The event for one of the Browser's shortcuts pressed while a page has the keyboard.
const KEY_EVENT: &str = "browser://key";
/// The event for a click in a page, or the keyboard moving to it.
const FOCUS_EVENT: &str = "browser://focus";
/// The longest link address told; the rest of a longer one is not worth showing.
const LINK_MAX: usize = 1000;

/// How often the open pages are looked at for `STATUS_EVENT` (only while there are any).
const WATCH: Duration = Duration::from_secs(2);
/// How many of those looks pass between two at every profile's cookies.
const COOKIE_TURNS: u32 = 5;
/// The least time between two new windows of one page, so a script can't open tabs without end.
const POPUP_GAP: Duration = Duration::from_secs(1);

/// The project and tab a page belongs to.
#[derive(Debug, Clone, Default, Serialize, specta::Type)]
#[serde(rename = "BrowserTag")] // The UI's name for it; never reaches the JSON.
pub(super) struct Tag {
    pub project: String,
    pub tab: String,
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

/// A shortcut pressed in a page.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename = "BrowserKeyReport")] // The UI's name for it; never reaches the JSON.
struct KeyReport {
    key: Key,
    #[serde(flatten)]
    tag: Tag,
}

/// One open page.
#[derive(Debug, Clone)]
struct Page {
    project: String,
    profile: String,
    engine: EngineKind,
    /// The last address and sound told to the main webview.
    told: (String, bool),
    popup: Option<Instant>,
    /// The link last told to be under the pointer.
    link: String,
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

    /// Records `tab`'s page of `project` as drawn by `engine` in `profile`; returns the engine
    /// that drew it before, when that view can't go on: another engine's, or another profile's.
    pub(super) fn opened(
        &self,
        project: &str,
        tab: &str,
        engine: EngineKind,
        profile: &str,
    ) -> Option<EngineKind> {
        let page = Page {
            project: project.to_string(),
            profile: profile.to_string(),
            engine,
            told: Default::default(),
            popup: None,
            link: String::new(),
        };
        let old = self.lock().pages.insert(tab.to_string(), page)?;
        (old.engine != engine || old.profile != profile).then_some(old.engine)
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

    /// The profile `tab`'s page is signed in with.
    pub(super) fn profile_of(&self, tab: &str) -> Option<String> {
        self.lock().pages.get(tab).map(|p| p.profile.clone())
    }

    /// The open tabs of `profile`.
    pub(super) fn tabs_in(&self, profile: &str) -> Vec<String> {
        let open = self.lock();
        let of_it = open.pages.iter().filter(|(_, p)| p.profile == profile);
        of_it.map(|(tab, _)| tab.clone()).collect()
    }

    /// `tab`'s tag; none once its page is closed, so a late report is dropped.
    fn tag(&self, tab: &str) -> Option<Tag> {
        self.lock().pages.get(tab).map(|p| Tag {
            project: p.project.clone(),
            tab: tab.to_string(),
        })
    }

    /// `tab`'s tag and the address its page is on; none once it is closed.
    pub(super) fn place(&self, tab: &str) -> Option<(Tag, String)> {
        let tag = self.tag(tab)?;
        let page = self.lock().pages.get(tab)?.told.0.clone();
        Some((tag, page))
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

    /// The report for `url` being under the pointer in `tab`'s page ("" for no link); none
    /// when that was told already (some systems tell every move of the pointer).
    fn link(&self, tab: &str, url: &str) -> Option<Report> {
        let url: String = url.chars().take(LINK_MAX).collect();
        let tag = self.tag(tab)?;
        let mut open = self.lock();
        let page = open.pages.get_mut(tab)?;
        if page.link == url {
            return None;
        }
        page.link.clone_from(&url);
        Some(Report { url, tag })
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
pub(super) fn tell<T: Serialize + Clone>(app: &AppHandle, event: &str, payload: Option<T>) {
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

/// The pointer is over a link to `url` in `tab`'s page, or over none ("").
pub(super) fn link(app: &AppHandle, tab: &str, url: &str) {
    tell(app, LINK_EVENT, app.state::<Views>().link(tab, url));
}

/// One of the Browser's shortcuts was pressed in `tab`'s page.
pub(super) fn key(app: &AppHandle, tab: &str, key: Key) {
    // The find field is in the main webview, which must have the keyboard to give it.
    if key == Key::Find
        && let Some(main) = app.get_webview("main")
    {
        let _ = main.set_focus();
    }
    let tag = app.state::<Views>().tag(tab);
    tell(app, KEY_EVENT, tag.map(|tag| KeyReport { key, tag }));
}

/// `tab`'s page was clicked, or has the keyboard now.
pub(super) fn focused(app: &AppHandle, tab: &str) {
    tell(app, FOCUS_EVENT, app.state::<Views>().tag(tab));
}

/// Watches the open pages until none is left: an address changed by the page's own
/// script (no load to report it), sound starting or stopping, logins sent, and cookies to save.
pub(super) fn watch(app: &AppHandle) {
    if std::mem::replace(&mut app.state::<Views>().lock().watched, true) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        for turn in 1u32.. {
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
                logins::look(&app, &tab);
            }
            // Now and then every profile is looked at, and at the end: Windows does not tell when
            // a cookie changes, and no system tells when it lost them all in a crash.
            let last = views.lock().pages.is_empty();
            profiles::keep(&app, last || turn % COOKIE_TURNS == 0);
            let mut open = views.lock();
            if open.pages.is_empty() && !profiles::unsaved(&app) {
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
        v.opened("p1", "b1", EngineKind::System, "default");
        v.opened("p1", "b2", EngineKind::System, "default");
        v.opened("p2", "b3", EngineKind::System, "default");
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
    fn a_link_under_the_pointer_is_told_once_and_never_too_long() {
        let views = Views::default();
        views.opened("p1", "t1", EngineKind::System, "default");
        assert_eq!(
            views.link("t1", "https://a.com/").unwrap().url,
            "https://a.com/"
        );
        assert!(views.link("t1", "https://a.com/").is_none());
        assert_eq!(views.link("t1", "").unwrap().url, "");
        assert_eq!(
            views
                .link("t1", &"é".repeat(5000))
                .unwrap()
                .url
                .chars()
                .count(),
            LINK_MAX
        );
        assert!(views.link("gone", "https://a.com/").is_none());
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
        assert_eq!(v.opened("p1", "b1", EngineKind::System, "default"), None);
        assert_eq!(
            v.opened("p1", "b1", EngineKind::Chromium, "default"),
            Some(EngineKind::System)
        );
        // Another profile needs a view of its own too.
        assert_eq!(
            v.opened("p1", "b1", EngineKind::Chromium, "work"),
            Some(EngineKind::Chromium)
        );
        assert_eq!(v.tabs_in("work"), ["b1"]);
        assert_eq!(v.engine_of("b1"), Some(EngineKind::Chromium));
        assert_eq!(v.engine_of("gone"), None);
    }
}
