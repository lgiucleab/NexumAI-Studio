//! Copies cookies into a Browser profile from the user's Chrome or a cookie file, only when
//! they ask and only for the sites they pick (rule 2, exception b). The interface sees site
//! names and counts, never a cookie.
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

mod chrome;
mod file;
mod key;
pub(super) mod sites;

use super::failed;
use super::profiles::{self, Cookie, Imported};
use crate::commands::{ApiError, AppState};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};

/// The cookie file the user last picked. The interface can only use this one, not name a path.
#[derive(Default)]
pub struct PickedFile(Mutex<Option<PathBuf>>);

/// A profile of the user's Chrome.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct ChromeProfile {
    /// Its folder in Chrome's.
    pub dir: String,
    pub name: String,
}

/// Where to import from.
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum ImportSource {
    /// The Chrome profile in folder `dir`.
    Chrome { dir: String },
    /// The file the user picked.
    File,
}

/// A site that has cookies to import.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct ImportSite {
    pub site: String,
    pub cookies: u32,
}

/// A picked cookie file and its sites.
#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct ImportFile {
    pub name: String,
    pub sites: Vec<ImportSite>,
}

/// How an import went.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
pub struct ImportReport {
    pub imported: u32,
    /// Cookies of the picked sites that Chrome locked in a way that can't be read.
    pub unread: u32,
}

/// Runs `work` where it may block: on a disk, a system prompt or the web views.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, ApiError> + Send + 'static,
) -> Result<T, ApiError> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(failed)?
}

/// Seconds since 1970.
fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

/// The profiles of the user's Chrome; none where it isn't installed or its cookies can't be
/// read (Windows, where Chrome locks them to itself).
#[tauri::command]
pub async fn browser_import_sources() -> Result<Vec<ChromeProfile>, ApiError> {
    blocking(|| {
        Ok(chrome::root()
            .map(|r| chrome::profiles(&r))
            .unwrap_or_default())
    })
    .await
}

/// The sites Chrome profile `dir` has cookies of, the most first. Needs no key.
#[tauri::command]
pub async fn browser_import_sites(
    state: State<'_, AppState>,
    dir: String,
) -> Result<Vec<ImportSite>, ApiError> {
    crate::policy::permit(crate::policy::Feature::CookieImport)?;
    let data = state.ready()?.data_dir.clone();
    blocking(move || {
        Ok(sites::count(&chrome::hosts(
            &chrome::found()?,
            &dir,
            &data,
            now(),
        )?))
    })
    .await
}

/// Lets the user pick a cookie file. None: they cancelled.
#[tauri::command]
pub async fn browser_import_file(
    app: AppHandle,
    picked: State<'_, PickedFile>,
) -> Result<Option<ImportFile>, ApiError> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter("cookies", &["txt", "json"])
        .pick_file(move |f| {
            let _ = tx.send(f);
        });
    let Some(path) = rx.await.ok().flatten().and_then(|f| f.into_path().ok()) else {
        return Ok(None);
    };
    let from = path.clone();
    let cookies = blocking(move || file::read(&from, now())).await?;
    let hosts: Vec<String> = cookies.into_iter().map(|c| c.domain).collect();
    let name = path
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into();
    *picked.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(path);
    Ok(Some(ImportFile {
        name,
        sites: sites::count(&hosts),
    }))
}

/// Copies the cookies of `sites` from `source` into `profile`, over the ones it has. From
/// Chrome on macOS, the system first asks the user to allow it.
#[tauri::command]
pub async fn browser_import(
    app: AppHandle,
    profile: String,
    source: ImportSource,
    sites: Vec<String>,
) -> Result<ImportReport, ApiError> {
    crate::policy::permit(crate::policy::Feature::CookieImport)?;
    blocking(move || {
        let state = app.state::<AppState>();
        let ready = state.ready()?;
        let (chrome, name, (mut cookies, unread)) = match source {
            ImportSource::Chrome { dir } => {
                let root = chrome::found()?;
                let from = chrome::profile(&root, &dir)?;
                let read = chrome::read(&root, &dir, &ready.data_dir, &sites, now(), key::key)?;
                (Some(dir), from.name, read)
            }
            ImportSource::File => {
                let picked = app.state::<PickedFile>();
                let path = picked.0.lock().unwrap_or_else(|e| e.into_inner()).clone();
                let path = path.ok_or_else(|| ApiError::new("browser.import_file", "no file"))?;
                let name = path
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into();
                (None, name, (file::read(&path, now())?, 0))
            }
        };
        cookies.retain(|c| sites::of(&c.domain).is_some_and(|s| sites.contains(&s)));
        if cookies.is_empty() {
            return Err(if unread > 0 {
                ApiError::new("browser.import_locked", unread)
            } else {
                ApiError::new("browser.import_none", "nothing to import")
            });
        }
        let imported = cookies.len() as u32;
        profiles::import(&app, &ready.db, &profile, cookies)?;
        profiles::set_imported(
            &ready.db,
            &profile,
            Imported {
                chrome,
                name,
                sites,
                at: chrono::Utc::now().timestamp_millis(),
            },
        )?;
        Ok(ImportReport { imported, unread })
    })
    .await
}

/// Whether a store may be given `cookie`: what browsers themselves refuse is left out, since
/// a changed value would be another cookie.
fn sound(cookie: &Cookie, now: i64) -> bool {
    let odd = |s: &str| s.chars().any(|c| c.is_control() || c == ';');
    let edge = |s: &str| s.trim_matches([' ', '\t']) != s;
    let Cookie { name, value, .. } = cookie;
    sites::of(&cookie.domain).is_some()
        && cookie.path.starts_with('/')
        && !odd(&cookie.path)
        && !name.is_empty()
        && !name.contains('=')
        && !odd(name)
        && !odd(value)
        && !edge(name)
        && !edge(value)
        && name.len() + value.len() <= 4096
        && cookie.expires.is_none_or(|e| e > now)
        && !device_bound(cookie)
}

/// Google's proofs that a cookie is still on the device it was made for: copied, they would only
/// make Google doubt the sign-in.
fn device_bound(cookie: &Cookie) -> bool {
    const NAMES: [&str; 5] = [
        "SIDCC",
        "__Secure-1PSIDCC",
        "__Secure-3PSIDCC",
        "__Secure-STRP",
        "AEC",
    ];
    NAMES.contains(&cookie.name.as_str())
        && sites::of(&cookie.domain).as_deref() == Some("google.com")
}
