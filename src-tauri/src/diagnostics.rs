//! What Settings → About asks this computer: the last problems, the crash that ended the run
//! before, the logs folder, and whether a newer version of the app is out.

use crate::app_log;
use crate::commands::ApiError;
use serde::Serialize;
use tauri::Manager;
use tauri_plugin_updater::UpdaterExt;

/// Where test versions are announced (`.github/workflows/beta-feed.yml`). A newer finished
/// version is there too, so testers are never behind.
const TEST_FEED: &str =
    "https://github.com/lgiucleab/NexumAI-Studio/releases/download/beta/latest.json";

/// How many days back problems are shown.
const DAYS: i64 = 7;

/// What a report holds besides the agents' versions.
#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct Diagnostics {
    /// The app's version, the system and its processor.
    pub system: String,
    /// The last days' problems, oldest first, as the log has them.
    pub problems: Vec<String>,
}

/// The newest version, as the updater's own `check` answers it.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FoundUpdate {
    /// The updater's handle: its `download` and `install` take it.
    pub rid: u32,
    pub current_version: String,
    pub version: String,
    /// The release's feed, as text.
    pub feed: String,
}

/// The app's data folder.
fn data_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, ApiError> {
    let dir = app.path().app_data_dir();
    dir.map_err(|e| ApiError::new("unknown", e.to_string()))
}

/// The versions and the last problems.
#[tauri::command]
pub async fn diagnostics(app: tauri::AppHandle) -> Result<Diagnostics, ApiError> {
    let since = chrono::Utc::now() - chrono::Duration::days(DAYS);
    Ok(Diagnostics {
        system: format!(
            "NexumAI Studio {} · {} {} · {}",
            app.package_info().version,
            std::env::consts::OS,
            crate::telemetry::os_release(),
            std::env::consts::ARCH
        ),
        problems: app_log::problems(&app_log::folder(&data_dir(&app)?), since),
    })
}

/// The crash that ended the last run, once; none where the organization turned reports off.
#[tauri::command]
pub fn crash_take() -> Option<String> {
    app_log::take_crash().filter(|_| !crate::policy::get().no_telemetry)
}

/// Opens the folder of the logs.
#[tauri::command]
pub fn logs_open(app: tauri::AppHandle) -> Result<(), ApiError> {
    use tauri_plugin_opener::OpenerExt;
    let dir = app_log::folder(&data_dir(&app)?);
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|e| ApiError::new("unknown", e.to_string()))
}

/// Whether a package manager installed the app: on Linux only the AppImage updates itself.
fn packaged() -> bool {
    cfg!(target_os = "linux") && std::env::var_os("APPIMAGE").is_none()
}

/// Looks for a newer version; with `test`, among the test versions too. The updater never offers
/// an older one, so who leaves the test versions keeps theirs until a newer finished one.
#[tauri::command]
pub async fn update_check(
    webview: tauri::Webview,
    test: bool,
) -> Result<Option<FoundUpdate>, ApiError> {
    if packaged() {
        return Err(ApiError::new(
            "update.package",
            "installed by a package manager",
        ));
    }
    let failed = |e: tauri_plugin_updater::Error| ApiError::new("update.failed", e.to_string());
    let mut updater = webview.updater_builder();
    // What the organization decided comes before the switch.
    if test && crate::policy::get().updates.is_none() {
        let feed = tauri::Url::parse(TEST_FEED).expect("a fixed address");
        updater = updater.endpoints(vec![feed]).map_err(failed)?;
    }
    let found = updater.build().map_err(failed)?.check().await;
    Ok(found.map_err(failed)?.map(|update| FoundUpdate {
        current_version: update.current_version.clone(),
        version: update.version.clone(),
        feed: update.raw_json.to_string(),
        rid: webview.resources_table().add(update),
    }))
}
