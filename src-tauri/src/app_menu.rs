//! The macOS menu bar (Orca's `register-app-menu.ts`). The frontend sends the
//! whole menu, already translated (every string lives in `src/i18n`), whenever
//! the language or a checkmark changes; this module builds it natively. A click
//! on one of Nexum's own items comes back as `app-menu://action` with its id;
//! the system's items (Hide, Copy, Minimize…) act natively. Windows and Linux
//! draw the same menu in the title bar, so they never call this.
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

use crate::commands::ApiError;
use serde::Deserialize;
use tauri::menu::{
    CheckMenuItem, IsMenuItem, Menu, MenuItem, MenuItemKind, PredefinedMenuItem, Submenu,
};
use tauri::{AppHandle, Emitter, Runtime};

/// The event a click on a Nexum item sends, with the item's id.
pub const ACTION_EVENT: &str = "app-menu://action";

/// A system menu item, which the OS runs itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum NativeRole {
    Services,
    Hide,
    HideOthers,
    ShowAll,
    Quit,
    Undo,
    Redo,
    Cut,
    Copy,
    Paste,
    SelectAll,
    Minimize,
    Zoom,
    Fullscreen,
}

/// One entry of the menu.
#[derive(Debug, Clone, PartialEq, Deserialize, specta::Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum MenuNode {
    /// One of Nexum's items; `checked` makes it a checkbox.
    Item {
        id: String,
        label: String,
        accel: Option<String>,
        checked: Option<bool>,
    },
    /// A system item, with its translated label.
    Native {
        role: NativeRole,
        label: String,
    },
    Separator,
    /// A submenu; `window` marks macOS's Window menu (it adds Bring All to Front).
    Submenu {
        label: String,
        items: Vec<MenuNode>,
        window: bool,
    },
}

/// Builds one entry.
pub(crate) fn build<R: Runtime>(
    app: &AppHandle<R>,
    node: &MenuNode,
) -> tauri::Result<MenuItemKind<R>> {
    Ok(match node {
        MenuNode::Item {
            id,
            label,
            accel,
            checked: None,
        } => {
            let item = |keys| MenuItem::with_id(app, id, label, true, keys);
            // The user can choose a key that the menu can't show: the item stays, without it.
            MenuItemKind::MenuItem(item(accel.as_deref()).or_else(|_| item(None))?)
        }
        MenuNode::Item {
            id,
            label,
            accel,
            checked: Some(on),
        } => MenuItemKind::Check(CheckMenuItem::with_id(
            app,
            id,
            label,
            true,
            *on,
            accel.as_deref(),
        )?),
        MenuNode::Separator => MenuItemKind::Predefined(PredefinedMenuItem::separator(app)?),
        MenuNode::Native { role, label } => {
            let l = Some(label.as_str());
            MenuItemKind::Predefined(match role {
                NativeRole::Services => PredefinedMenuItem::services(app, l)?,
                NativeRole::Hide => PredefinedMenuItem::hide(app, l)?,
                NativeRole::HideOthers => PredefinedMenuItem::hide_others(app, l)?,
                NativeRole::ShowAll => PredefinedMenuItem::show_all(app, l)?,
                NativeRole::Quit => PredefinedMenuItem::quit(app, l)?,
                NativeRole::Undo => PredefinedMenuItem::undo(app, l)?,
                NativeRole::Redo => PredefinedMenuItem::redo(app, l)?,
                NativeRole::Cut => PredefinedMenuItem::cut(app, l)?,
                NativeRole::Copy => PredefinedMenuItem::copy(app, l)?,
                NativeRole::Paste => PredefinedMenuItem::paste(app, l)?,
                NativeRole::SelectAll => PredefinedMenuItem::select_all(app, l)?,
                NativeRole::Minimize => PredefinedMenuItem::minimize(app, l)?,
                NativeRole::Zoom => PredefinedMenuItem::maximize(app, l)?,
                NativeRole::Fullscreen => PredefinedMenuItem::fullscreen(app, l)?,
            })
        }
        MenuNode::Submenu {
            label,
            items,
            window,
        } => {
            let kids = items
                .iter()
                .map(|n| build(app, n))
                .collect::<tauri::Result<Vec<_>>>()?;
            let refs: Vec<&dyn IsMenuItem<R>> =
                kids.iter().map(|k| k as &dyn IsMenuItem<R>).collect();
            let sub = Submenu::with_items(app, label, true, &refs)?;
            #[cfg(target_os = "macos")]
            if *window {
                sub.set_as_windows_menu_for_nsapp()?;
            }
            #[cfg(not(target_os = "macos"))]
            let _ = window;
            MenuItemKind::Submenu(sub)
        }
    })
}

/// Replaces the menu bar with `menu` (macOS; a sync command, so it runs on the main thread).
#[tauri::command]
pub fn app_menu_set(app: AppHandle, menu: Vec<MenuNode>) -> Result<(), ApiError> {
    let fail = |e: tauri::Error| ApiError::new("menu.failed", e);
    let kids = menu
        .iter()
        .map(|n| build(&app, n))
        .collect::<tauri::Result<Vec<_>>>()
        .map_err(fail)?;
    let refs: Vec<&dyn IsMenuItem<_>> = kids.iter().map(|k| k as &dyn IsMenuItem<_>).collect();
    let bar = Menu::with_items(&app, &refs).map_err(fail)?;
    app.set_menu(bar).map_err(fail)?;
    Ok(())
}

/// Sends a click on one of Nexum's items to the frontend.
pub fn on_event<R: Runtime>(app: &AppHandle<R>, event: tauri::menu::MenuEvent) {
    let _ = app.emit(ACTION_EVENT, event.id().0.clone());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_frontends_menu_reads_as_nodes() {
        let json = r#"[{"kind":"submenu","label":"View","window":false,"items":[
            {"kind":"item","id":"zoomIn","label":"Zoom In","accel":"CmdOrCtrl+=","checked":null},
            {"kind":"separator"},
            {"kind":"item","id":"statusBar","label":"Show Status Bar","accel":null,"checked":true},
            {"kind":"native","role":"hideOthers","label":"Hide Others"}]}]"#;
        let menu: Vec<MenuNode> = serde_json::from_str(json).unwrap();
        let MenuNode::Submenu { items, .. } = &menu[0] else {
            panic!("submenu")
        };
        assert_eq!(items.len(), 4);
        assert_eq!(
            items[2],
            MenuNode::Item {
                id: "statusBar".into(),
                label: "Show Status Bar".into(),
                accel: None,
                checked: Some(true),
            }
        );
        assert_eq!(
            items[3],
            MenuNode::Native {
                role: NativeRole::HideOthers,
                label: "Hide Others".into()
            }
        );
    }
}
