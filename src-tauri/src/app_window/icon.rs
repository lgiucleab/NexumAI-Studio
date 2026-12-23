//! The app's icon in the Dock or taskbar while it runs (Phase 4 §6.9.7, Orca's app icons): the
//! default or one of two others. The app's file keeps the default. All three are drawn from
//! `icons/icon.svg`; the others are 256 px PNGs of the SVGs next to them.

use crate::commands::ApiError;
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

/// The icons there are.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum AppIcon {
    Default,
    Mono,
    Light,
}

/// Shows `icon` until the app ends.
#[tauri::command]
pub fn app_set_icon(app: AppHandle, icon: AppIcon) -> Result<(), ApiError> {
    show(&app, icon).map_err(|e| ApiError::new("window.icon", e))
}

/// macOS: the Dock's. Commands like this one run on the main thread, where AppKit wants to be.
#[cfg(target_os = "macos")]
fn show(_: &AppHandle, icon: AppIcon) -> Result<(), String> {
    use objc2::{AnyThread, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSImage};
    use objc2_foundation::NSData;
    let png: Option<&[u8]> = match icon {
        // Its bundle's, except in development, where there is none.
        AppIcon::Default if tauri::is_dev() => Some(include_bytes!("../../icons/icon.png")),
        AppIcon::Default => None,
        AppIcon::Mono => Some(include_bytes!("../../icons/app-mono.png")),
        AppIcon::Light => Some(include_bytes!("../../icons/app-light.png")),
    };
    let main = MainThreadMarker::new().ok_or("not on the main thread")?;
    let image = png
        .map(|b| NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(b)))
        .map(|i| i.ok_or("not an image"))
        .transpose()?;
    // SAFETY: AppKit documents that no image means the bundle's icon.
    unsafe { NSApplication::sharedApplication(main).setApplicationIconImage(image.as_deref()) };
    Ok(())
}

/// Windows and Linux: every window's.
// shortcut: Wayland desktops show the installed app's icon whatever a window asks for; nothing to
// do about it until they take one from windows.
#[cfg(not(target_os = "macos"))]
fn show(app: &AppHandle, icon: AppIcon) -> Result<(), String> {
    use tauri::Manager;
    let image = match icon {
        AppIcon::Default => app.default_window_icon().cloned().ok_or("no icon")?,
        AppIcon::Mono => tauri::include_image!("icons/app-mono.png"),
        AppIcon::Light => tauri::include_image!("icons/app-light.png"),
    };
    for window in app.webview_windows().into_values() {
        window.set_icon(image.clone()).map_err(|e| e.to_string())?;
    }
    Ok(())
}
