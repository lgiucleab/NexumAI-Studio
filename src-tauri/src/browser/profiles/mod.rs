//! The Browser's profiles: each has its own cookies, so one site can be signed in to twice.
//! While pages are open, a profile's site data lives in one in-memory store its tabs share
//! (`macos.rs`; a hidden view on Windows and Linux, `anchor.rs`). Only cookies outlive the
//! app: `jar.rs` fills the store from Nexum's encrypted database (`kept.rs`) before the
//! profile's first page loads, and saves them as they change. No command returns a cookie.

#[cfg(not(target_os = "macos"))]
mod anchor;
mod jar;
mod kept;
#[cfg(target_os = "linux")]
#[path = "linux.rs"]
mod native;
#[cfg(target_os = "macos")]
#[path = "macos.rs"]
mod native;
#[cfg(windows)]
#[path = "windows.rs"]
mod native;

pub use jar::Jars;
pub(super) use jar::{attach, import, keep, open, unsaved};
pub(super) use kept::{Cookie, SameSite, set_imported};
pub use kept::{Imported, Profile};

use super::{Views, close, downloads};
use crate::commands::{ApiError, AppState};
use tauri::{AppHandle, Manager, State};

/// `id`, or the default profile when it is gone.
pub(super) fn existing(app: &AppHandle, id: &str) -> Result<String, ApiError> {
    Ok(kept::existing(&app.state::<AppState>().ready()?.db, id)?)
}

/// Every profile, the default first.
#[tauri::command]
pub async fn browser_profiles(state: State<'_, AppState>) -> Result<Vec<Profile>, ApiError> {
    Ok(kept::list(&state.ready()?.db)?)
}

/// Adds a profile called `name`.
#[tauri::command]
pub async fn browser_profile_add(
    state: State<'_, AppState>,
    name: String,
) -> Result<Profile, ApiError> {
    Ok(kept::add(&state.ready()?.db, &name)?)
}

/// Removes profile `id`, its cookies and everything its sites hold in memory. Its pages
/// close; their tabs load again in the default profile when shown.
#[tauri::command]
pub async fn browser_profile_remove(app: AppHandle, id: String) -> Result<(), ApiError> {
    let state = app.state::<AppState>();
    jar::remove(&app, &state.ready()?.db, &id, || {
        for tab in app.state::<Views>().tabs_in(&id) {
            downloads::leave(&app, &tab);
            let _ = close(&app, &tab);
        }
    })
}

/// Signs out of every site in profile `id`: forgets its cookies and everything its sites
/// hold in memory.
#[tauri::command]
pub async fn browser_profile_clear(app: AppHandle, id: String) -> Result<(), ApiError> {
    let state = app.state::<AppState>();
    jar::clear(&app, &state.ready()?.db, &id)
}
