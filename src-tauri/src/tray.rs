//! The icon beside the clock (Windows, Linux) or in the menu bar (macOS). With it the main window
//! can close and the app go on: the window is only hidden, so what it does by itself (the phone's
//! queue, chats waiting for a limit) goes on too. The interface sends the menu, already translated
//! (`src/features/tray/`); a click comes back as the app menu's own event (`app_menu.rs`).
//! Without an icon the window never stays hidden, so there is always a way back.

use crate::app_menu::{MenuNode, build};
use crate::commands::ApiError;
use crate::windows::{MAIN, window_show};
use tauri::image::Image;
use tauri::menu::{IsMenuItem, Menu};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, include_image};

/// The icon's id.
const ID: &str = "main";

/// The icon, with a dot when a chat waits. macOS colours its own to suit the menu bar.
fn icon(dot: bool) -> Image<'static> {
    if cfg!(target_os = "macos") {
        if dot {
            include_image!("icons/tray-dot.png")
        } else {
            include_image!("icons/tray.png")
        }
    } else if dot {
        include_image!("icons/tray-color-dot.png")
    } else {
        include_image!("icons/32x32.png")
    }
}

/// Fails when this Linux has no library for such icons: the crate ends the program then.
fn possible() -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        // The names it looks for (`libappindicator-sys`).
        let names = [
            c"libayatana-appindicator3.so.1",
            c"libappindicator3.so.1",
            c"libayatana-appindicator3.so",
            c"libappindicator3.so",
        ];
        // SAFETY: loads a system library by a fixed name; it stays loaded, as the crate needs it.
        let found = |name: &std::ffi::CStr| unsafe {
            !libc::dlopen(name.as_ptr(), libc::RTLD_LAZY).is_null()
        };
        if !names.into_iter().any(found) {
            return Err("libayatana-appindicator3 is not installed".into());
        }
    }
    Ok(())
}

/// Makes the icon, or changes the one there is.
fn show(app: &AppHandle, menu: &[MenuNode], dot: bool) -> Result<(), String> {
    possible()?;
    let made = || -> tauri::Result<()> {
        let kids = menu
            .iter()
            .map(|n| build(app, n))
            .collect::<tauri::Result<Vec<_>>>()?;
        let refs: Vec<&dyn IsMenuItem<_>> = kids.iter().map(|k| k as &dyn IsMenuItem<_>).collect();
        let menu = Menu::with_items(app, &refs)?;
        if let Some(tray) = app.tray_by_id(ID) {
            tray.set_menu(Some(menu))?;
            return tray.set_icon_templated(Some(icon(dot)));
        }
        TrayIconBuilder::with_id(ID)
            .icon_templated(icon(dot))
            .tooltip("NexumAI Studio")
            .menu(&menu)
            .build(app)?;
        Ok(())
    };
    made().map_err(|e| e.to_string())
}

/// Shows the icon with `menu` and a `dot`, or takes it away. With no icon a hidden window comes
/// back. A sync command, so it runs on the main thread, as menus must.
#[tauri::command]
pub fn tray_set(app: AppHandle, menu: Option<Vec<MenuNode>>, dot: bool) -> Result<(), ApiError> {
    let shown = match &menu {
        Some(menu) => show(&app, menu, dot),
        None => {
            app.remove_tray_by_id(ID);
            Ok(())
        }
    };
    let hidden = app
        .get_window(MAIN)
        .is_some_and(|w| !w.is_visible().unwrap_or(true));
    if hidden && (menu.is_none() || shown.is_err()) {
        window_show(app, MAIN.into())?;
    }
    shown.map_err(|e| ApiError::new("tray.failed", e))
}

/// Hides the main window; false when there is no icon to bring it back, so it closes as ever.
#[tauri::command]
pub fn tray_hide(app: AppHandle) -> bool {
    let (Some(_), Some(window)) = (app.tray_by_id(ID), app.get_window(MAIN)) else {
        return false;
    };
    if cfg!(target_os = "macos") && window.is_fullscreen().unwrap_or(false) {
        // Hidden in full screen it would leave a black screen behind.
        let _ = window.set_fullscreen(false);
        std::thread::spawn(move || {
            // shortcut: about as long as macOS takes to leave; wait for its event if it proves short.
            std::thread::sleep(std::time::Duration::from_secs(1));
            let _ = window.hide();
        });
        return true;
    }
    window.hide().is_ok()
}
