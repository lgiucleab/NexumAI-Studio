//! The Privacy settings' commands, and the events only the interface sees.

use super::{Event, Status};
use crate::commands::ApiError;

/// The telemetry state, or an error when it never started.
fn ready() -> Result<&'static super::Telemetry, ApiError> {
    super::global()
        .ok_or_else(|| ApiError::new("telemetry.unavailable", "telemetry is not running"))
}

/// What Settings → Privacy shows.
#[tauri::command]
pub fn telemetry_status() -> Result<Status, ApiError> {
    Ok(ready()?.status())
}

/// Turns "Share anonymous usage data" on or off.
#[tauri::command]
pub fn telemetry_set(enabled: bool) -> Result<Status, ApiError> {
    let t = ready()?;
    t.set_enabled(enabled);
    Ok(t.status())
}

/// Makes a new random install id.
#[tauri::command]
pub fn telemetry_reset_id() -> Result<Status, ApiError> {
    let t = ready()?;
    t.reset_id();
    Ok(t.status())
}

/// Records an event the interface saw (a pane split, a setting change).
#[tauri::command]
pub fn telemetry_track(event: Event) {
    super::track(event);
}
