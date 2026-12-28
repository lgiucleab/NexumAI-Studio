//! More than one window (Phase 4 §6.8.1): each extra window shows tabs taken from the main one.
//! It is the same interface over the same engine, told apart by its label. This file opens and
//! shows them; which tabs each has is the interface's own business (`src/features/windows/`).

use crate::commands::ApiError;
use crate::events::AgentEvent;
use crate::sessions::service::EventSink;
use serde_json::json;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager, State, Webview};
use uuid::Uuid;

/// The first window's label. It has the sidebar and does the background work.
pub const MAIN: &str = "main";

/// Tells the interface that an extra window is gone (its label).
const CLOSED_EVENT: &str = "windows://closed";

/// What each new window starts with, by label, until it asks: text only the interface reads.
#[derive(Default)]
pub struct Starts(Mutex<HashMap<String, String>>);

/// Whether `label` is one of Nexum's own windows, not a page in the Browser or the checkout.
pub fn is_app(label: &str) -> bool {
    label == MAIN || label.starts_with("w-")
}

/// Opens a window that starts with `start`; returns its label. Async: making a window in a
/// plain command would hang on Windows.
#[tauri::command]
pub async fn window_open(
    app: AppHandle,
    starts: State<'_, Starts>,
    title: String,
    start: String,
) -> Result<String, ApiError> {
    let fail = |e: tauri::Error| ApiError::new("window.open", e);
    let label = format!("w-{}", Uuid::now_v7());
    // As the main one (title bar, smallest size), so both look alike on every system.
    let mut config = app
        .config()
        .app
        .windows
        .first()
        .cloned()
        .unwrap_or_default();
    config.label = label.clone();
    config.title = title;
    // The main one starts hidden (`tray.rs`).
    config.visible = true;
    (config.width, config.height) = (900.0, 700.0);
    (config.min_width, config.min_height) = (Some(480.0), Some(360.0));
    starts.0.lock().unwrap().insert(label.clone(), start);
    let built = tauri::WebviewWindowBuilder::from_config(&app, &config).and_then(|b| b.build());
    if let Err(e) = built {
        starts.0.lock().unwrap().remove(&label);
        return Err(fail(e));
    }
    Ok(label)
}

/// What this window starts with; None for the main one, and once it has been taken.
#[tauri::command]
pub fn window_start(view: Webview, starts: State<'_, Starts>) -> Option<String> {
    starts.0.lock().unwrap().remove(view.label())
}

/// Brings one of Nexum's windows to the front.
#[tauri::command]
pub fn window_show(app: AppHandle, label: String) -> Result<(), ApiError> {
    let fail = |e: tauri::Error| ApiError::new("window.open", e);
    if let Some(w) = app.get_window(&label).filter(|_| is_app(&label)) {
        w.show().map_err(fail)?;
        w.unminimize().map_err(fail)?;
        w.set_focus().map_err(fail)?;
    }
    Ok(())
}

/// A window has gone: the others hear of an extra one; with the main one the app ends.
pub fn on_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    if !matches!(event, tauri::WindowEvent::Destroyed) || !is_app(window.label()) {
        return;
    }
    if window.label() == MAIN {
        window.app_handle().exit(0);
    } else {
        let _ = window.emit(CLOSED_EVENT, window.label());
    }
}

/// Where a turn started from `view` goes: to that window, and to Nexum's other ones, so a chat
/// goes on wherever its tab is by then.
pub fn sink(view: &Webview, session: Uuid, on_event: Channel<AgentEvent>) -> EventSink {
    let (app, from) = (view.app_handle().clone(), view.label().to_owned());
    Arc::new(move |e: &AgentEvent| {
        let _ = on_event.send(e.clone());
        for label in app.webviews().into_keys() {
            if label != from && is_app(&label) {
                let _ = app.emit_to(
                    label,
                    "session://event",
                    json!({"sessionId": session, "event": e}),
                );
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_nexums_own_windows_count() {
        assert!(is_app("main") && is_app("w-1"));
        assert!(!is_app("browser-1") && !is_app("checkout"));
    }
}
