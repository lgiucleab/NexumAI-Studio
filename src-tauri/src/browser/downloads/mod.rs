//! Files the Browser's pages download. Each goes to the user's Downloads folder, first under a
//! name of Nexum's own and, once whole, under the website's (made safe, never over another
//! file). Nothing is opened unless the user asks. The systems' own parts (`macos.rs`,
//! `windows.rs`, `linux.rs`) start, follow and cancel; this file keeps the list and tells the
//! main webview about it.

use super::views::{self, Tag, Views};
use crate::commands::ApiError;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, Url};

mod name;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(windows)]
mod windows;

#[cfg(target_os = "linux")]
use linux as native;
#[cfg(target_os = "macos")]
use macos as native;
#[cfg(windows)]
use windows as native;

pub(super) use native::hook;

/// The event that tells the main webview how a download stands.
const DOWNLOAD_EVENT: &str = "browser://download";
/// How many downloads a page may have listed: past that it must wait for the user to dismiss
/// some, so a page can't fill the disk by itself.
const LISTED_MAX: usize = 10;
/// The least time between two reports of how far one download is.
const TELL_GAP: Duration = Duration::from_millis(250);

/// How a download stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "lowercase")]
#[serde(rename = "BrowserDownloadState")] // The UI's name for it; never reaches the JSON.
enum State {
    Running,
    Done,
    Failed,
    Canceled,
    /// Never started: the page has too many listed.
    Refused,
}

/// A download as the main webview receives it.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename = "BrowserDownload")] // The UI's name for it; never reaches the JSON.
struct Report {
    id: u32,
    name: String,
    /// The site it comes from.
    from: String,
    received: u64,
    /// The whole size, when the site says it.
    total: Option<u64>,
    state: State,
    #[serde(flatten)]
    tag: Tag,
}

/// One download.
#[derive(Debug, Clone)]
struct Download {
    report: Report,
    /// Where it is now: Nexum's own name while it runs, then the final one.
    path: PathBuf,
    told: Option<Instant>,
}

/// The downloads by id: the running ones, and those the user has not dismissed.
#[derive(Default)]
struct List {
    all: BTreeMap<u32, Download>,
    last: u32,
}

/// Every listed download.
#[derive(Default)]
pub struct Downloads(Mutex<List>);

impl Downloads {
    /// The list, locked. Never held across a call into a webview.
    fn lock(&self) -> std::sync::MutexGuard<'_, List> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Lists a new download of `suggested` into `folder`; no path when the page has too many.
    fn start(
        &self,
        tag: Tag,
        from: String,
        suggested: &str,
        folder: &Path,
    ) -> (Report, Option<PathBuf>) {
        let mut list = self.lock();
        let of_tab = |d: &&Download| d.report.tag.tab == tag.tab;
        let refused = list.all.values().filter(of_tab).count() >= LISTED_MAX;
        let mut report = Report {
            id: 0,
            name: name::safe(suggested),
            from,
            received: 0,
            total: None,
            state: if refused {
                State::Refused
            } else {
                State::Running
            },
            tag,
        };
        if refused {
            return (report, None);
        }
        list.last += 1;
        report.id = list.last;
        let path = folder.join(format!("NexumAI Studio {}.part", uuid::Uuid::now_v7()));
        let download = Download {
            report: report.clone(),
            path: path.clone(),
            told: None,
        };
        list.all.insert(report.id, download);
        (report, Some(path))
    }

    /// The report for how far download `id` is; none when one was just made, or it ended.
    fn progress(&self, id: u32, received: u64, total: Option<u64>, at: Instant) -> Option<Report> {
        let mut list = self.lock();
        let download = list.all.get_mut(&id)?;
        if download.report.state != State::Running {
            return None;
        }
        download.report.received = received;
        // A site may say less than it sends.
        download.report.total = total.filter(|&t| t >= received && t > 0);
        if download.told.is_some_and(|last| at - last < TELL_GAP) {
            return None;
        }
        download.told = Some(at);
        Some(download.report.clone())
    }

    /// Ends download `id` as `state`, returning it as it was; none when it had ended already.
    fn end(&self, id: u32, state: State) -> Option<Download> {
        let mut list = self.lock();
        let download = list.all.get_mut(&id)?;
        if download.report.state != State::Running {
            return None;
        }
        download.report.state = state;
        Some(download.clone())
    }

    /// Where the finished download `id` is.
    fn finished(&self, id: u32) -> Option<PathBuf> {
        let list = self.lock();
        let download = list.all.get(&id)?;
        (download.report.state == State::Done).then(|| download.path.clone())
    }

    /// Whether `tab`'s page still downloads something.
    pub(super) fn running(&self, tab: &str) -> bool {
        let running = |d: &Download| d.report.tag.tab == tab && d.report.state == State::Running;
        self.lock().all.values().any(running)
    }

    /// The ids of `tab`'s downloads.
    fn of(&self, tab: &str) -> Vec<u32> {
        let list = self.lock();
        let of_tab = |(id, d): (&u32, &Download)| (d.report.tag.tab == tab).then_some(*id);
        list.all.iter().filter_map(of_tab).collect()
    }
}

/// Gives the finished file `part` the name it should have in its folder, numbered when that
/// is taken; returns where it is.
fn settle(part: &Path, name: &str) -> std::io::Result<PathBuf> {
    let folder = part.parent().unwrap_or(Path::new(""));
    for n in 0..1000 {
        let path = folder.join(name::numbered(name, n));
        // Taking the name first: two downloads, or another program, can't get the same one.
        match std::fs::File::create_new(&path) {
            Ok(_) => {
                return std::fs::rename(part, &path)
                    .inspect_err(|_| {
                        let _ = std::fs::remove_file(&path);
                    })
                    .map(|()| path);
            }
            Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
        }
    }
    Err(ErrorKind::AlreadyExists.into())
}

/// The site a download comes from: its own address's, or its page's for one made in the page.
fn site(url: &str, page: &str) -> String {
    let host = |s: &str| {
        let url = Url::parse(s).ok()?;
        url.host_str().map(str::to_string)
    };
    host(url).or_else(|| host(page)).unwrap_or_default()
}

/// `tab`'s page starts downloading `url`: the download's id and the file to write it to, or
/// none when it must not.
fn start(app: &AppHandle, tab: &str, url: &str, suggested: &str) -> Option<(u32, PathBuf)> {
    let (tag, page) = app.state::<Views>().place(tab)?;
    let folder = app.path().download_dir().ok()?;
    std::fs::create_dir_all(&folder).ok()?;
    let list = app.state::<Downloads>();
    let (report, path) = list.start(tag, site(url, &page), suggested, &folder);
    let id = report.id;
    views::tell(app, DOWNLOAD_EVENT, Some(report));
    path.map(|path| (id, path))
}

/// Download `id` has `received` bytes of `total`.
fn progress(app: &AppHandle, id: u32, received: u64, total: Option<u64>) {
    let list = app.state::<Downloads>();
    let report = list.progress(id, received, total, Instant::now());
    views::tell(app, DOWNLOAD_EVENT, report);
}

/// Download `id` ended, whole or not. On its own thread: a slow disk must not hold the window.
fn ended(app: &AppHandle, id: u32, whole: bool) {
    let app = app.clone();
    std::thread::spawn(move || {
        let list = app.state::<Downloads>();
        let part = list.lock().all.get(&id).map(|d| d.path.clone());
        let Some(part) = part else { return };
        let name = list.lock().all.get(&id).map(|d| d.report.name.clone());
        let settled = name.filter(|_| whole).and_then(|name| {
            native::mark(&part);
            settle(&part, &name).ok()
        });
        let state = if settled.is_some() {
            State::Done
        } else {
            let _ = std::fs::remove_file(&part);
            State::Failed
        };
        let Some(mut download) = list.end(id, state) else {
            // Cancelled meanwhile: what arrived goes.
            if let Some(path) = settled {
                let _ = std::fs::remove_file(path);
            }
            return;
        };
        if let Some(path) = settled {
            if let Some(name) = path.file_name() {
                download.report.name = name.to_string_lossy().into_owned();
            }
            if let Ok(size) = path.metadata() {
                download.report.received = size.len();
            }
            if let Some(kept) = list.lock().all.get_mut(&id) {
                kept.path = path;
            }
        }
        views::tell(&app, DOWNLOAD_EVENT, Some(download.report));
    });
}

/// Stops download `id` and removes what arrived.
fn cancel(app: &AppHandle, id: u32) {
    let Some(download) = app.state::<Downloads>().end(id, State::Canceled) else {
        return;
    };
    views::tell(app, DOWNLOAD_EVENT, Some(download.report));
    let _ = app.run_on_main_thread(move || native::cancel(id));
    std::thread::spawn(move || {
        // The system lets go of the file a moment after it is told to stop.
        for _ in 0..10 {
            std::thread::sleep(Duration::from_millis(200));
            let _ = std::fs::remove_file(&download.path);
        }
    });
}

/// `tab` closed: its downloads stop, and nothing lists them any more. Finished files stay.
pub(super) fn leave(app: &AppHandle, tab: &str) {
    let list = app.state::<Downloads>();
    for id in list.of(tab) {
        cancel(app, id);
        list.lock().all.remove(&id);
    }
}

/// What the user can do with a listed download.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
#[serde(rename = "BrowserDownloadAction")] // The UI's name for it; never reaches the JSON.
pub enum DownloadAction {
    Cancel,
    /// Opens the file with the system's app for it.
    Open,
    /// Shows it in the file manager.
    Show,
    /// Takes it off the list; the file stays.
    Dismiss,
}

/// Does `action` with download `id`. The UI names a download, never a file.
#[tauri::command]
pub async fn browser_download(
    app: AppHandle,
    id: u32,
    action: DownloadAction,
) -> Result<(), ApiError> {
    use tauri_plugin_opener::OpenerExt;
    let file = || {
        let path = app.state::<Downloads>().finished(id);
        path.filter(|p| p.exists())
            .ok_or_else(|| ApiError::new("not_found", "the downloaded file is gone"))
    };
    let failed = |e: tauri_plugin_opener::Error| ApiError::new("file.failed", e.to_string());
    match action {
        DownloadAction::Cancel => cancel(&app, id),
        DownloadAction::Open => app
            .opener()
            .open_path(file()?.to_string_lossy(), None::<&str>)
            .map_err(failed)?,
        DownloadAction::Show => {
            tauri_plugin_opener::reveal_item_in_dir(file()?).map_err(failed)?;
        }
        DownloadAction::Dismiss => {
            let list = app.state::<Downloads>();
            cancel(&app, id);
            list.lock().all.remove(&id);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tag(tab: &str) -> Tag {
        Tag {
            project: "p1".into(),
            tab: tab.into(),
        }
    }

    #[test]
    fn a_download_is_written_under_a_name_of_nexums_own_until_it_is_whole() {
        let list = Downloads::default();
        let folder = Path::new("downloads");
        let (report, path) = list.start(tag("b1"), "a.com".into(), "../run.sh", folder);
        assert_eq!(
            serde_json::to_value(&report).unwrap(),
            serde_json::json!({
                "id": 1, "name": "run.sh", "from": "a.com", "received": 0, "total": null,
                "state": "running", "project": "p1", "tab": "b1"
            })
        );
        let path = path.unwrap();
        assert_eq!(path.parent(), Some(folder));
        assert_eq!(path.extension().unwrap(), "part");
        assert!(list.running("b1") && !list.running("b2"));
        // Nothing to open before the end.
        assert!(list.finished(1).is_none());
        assert!(list.end(1, State::Done).is_some());
        assert_eq!(list.finished(1), Some(path));
        assert!(!list.running("b1"));
        // It ends once: a late "cancelled" changes nothing.
        assert!(list.end(1, State::Canceled).is_none());
    }

    #[test]
    fn a_page_can_not_list_downloads_without_end() {
        let list = Downloads::default();
        let start = |tab: &str| list.start(tag(tab), String::new(), "a", Path::new("d"));
        for _ in 0..LISTED_MAX {
            assert!(start("b1").1.is_some());
        }
        let (refused, path) = start("b1");
        assert_eq!((refused.id, refused.state), (0, State::Refused));
        assert!(path.is_none());
        // Another page has its own allowance.
        assert!(start("b2").1.is_some());
    }

    #[test]
    fn progress_is_told_a_few_times_a_second_with_a_size_that_makes_sense() {
        let list = Downloads::default();
        list.start(tag("b1"), String::new(), "a", Path::new("d"));
        let now = Instant::now();
        assert_eq!(list.progress(1, 5, Some(10), now).unwrap().total, Some(10));
        assert!(list.progress(1, 6, Some(10), now).is_none());
        let later = now + TELL_GAP;
        assert_eq!(list.progress(1, 11, Some(10), later).unwrap().total, None);
        list.end(1, State::Canceled);
        assert!(list.progress(1, 12, None, later + TELL_GAP).is_none());
    }

    #[test]
    fn a_whole_file_never_replaces_another() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("a.txt"), "mine").unwrap();
        let part = dir.path().join("x.part");
        std::fs::write(&part, "new").unwrap();
        let path = settle(&part, "a.txt").unwrap();
        assert_eq!(path, dir.path().join("a (1).txt"));
        assert_eq!(std::fs::read_to_string(path).unwrap(), "new");
        assert_eq!(
            std::fs::read_to_string(dir.path().join("a.txt")).unwrap(),
            "mine"
        );
        // Nothing arrived: the name it took is given back.
        assert!(settle(&part, "b.txt").is_err());
        assert!(!dir.path().join("b.txt").exists());
    }

    #[test]
    fn a_file_made_in_the_page_comes_from_the_pages_site() {
        assert_eq!(site("https://cdn.a.com/x", "https://b.com/"), "cdn.a.com");
        assert_eq!(site("blob:https://b.com/1", "https://b.com/"), "b.com");
        assert_eq!(site("data:text/plain,x", ""), "");
    }
}
