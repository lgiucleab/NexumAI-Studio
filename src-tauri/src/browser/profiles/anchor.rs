//! Windows and Linux: a profile's store lives as long as one of its web views, so a hidden,
//! empty one holds it while the app runs. It shows no page, and like a page's, its label is
//! out of every capability's reach (`tests/guard_browser_capability.rs`).

use crate::browser::{failed, label};
use crate::commands::ApiError;
use tauri::webview::{PlatformWebview, Webview, WebviewBuilder};
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, WebviewUrl, Wry};

/// The label of `profile`'s hidden view.
fn anchor(profile: &str) -> String {
    label(&format!("profile-{profile}"))
}

/// `profile`'s hidden view, if it is open.
pub(super) fn view(app: &AppHandle, profile: &str) -> Option<Webview> {
    app.get_webview(&anchor(profile))
}

/// Opens `profile`'s hidden view, set up by `store`, and runs `then` on it.
pub(super) fn open(
    app: &AppHandle,
    profile: &str,
    store: impl FnOnce(WebviewBuilder<Wry>) -> WebviewBuilder<Wry>,
    then: impl FnOnce(PlatformWebview) + Send + 'static,
) -> Result<(), ApiError> {
    let window = app
        .get_window("main")
        .ok_or_else(|| failed("no main window"))?;
    let blank = WebviewUrl::External("about:blank".parse().map_err(failed)?);
    let builder = store(WebviewBuilder::new(anchor(profile), blank).focused(false));
    let view = window
        .add_child(
            builder,
            LogicalPosition::new(0.0, 0.0),
            LogicalSize::new(1.0, 1.0),
        )
        .map_err(failed)?;
    view.hide().map_err(failed)?;
    view.with_webview(then).map_err(failed)
}

/// Closes `profile`'s hidden view: with its pages closed, what it held is gone.
pub(super) fn close(app: &AppHandle, profile: &str) {
    if let Some(view) = view(app, profile) {
        let _ = view.close();
    }
}
