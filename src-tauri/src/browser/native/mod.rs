//! What the Browser asks of each system's own web view, past what Tauri offers: whether a
//! page plays sound, a reload that skips the cache, the developer
//! tools, another user agent, a picture of the page, and (`hook`) the
//! link under the pointer, a click inside a page, and Nexum's own keys while a page has
//! the keyboard. No script runs in the page for any of it.

use serde::{Deserialize, Serialize};
use std::sync::RwLock;
use tauri::webview::PlatformWebview;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(windows)]
mod windows;

#[cfg(target_os = "linux")]
pub(super) use linux::{audible, devtools, hard_reload, hook, introduce, picture};
#[cfg(target_os = "macos")]
pub(super) use macos::{audible, devtools, hard_reload, hook, introduce, picture, tab_of};
#[cfg(windows)]
pub(super) use windows::{audible, devtools, hard_reload, hook, introduce, picture};

/// A shortcut of the Browser's, pressed while a page has the keyboard: the page never sees it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
#[serde(rename = "BrowserKey")] // The UI's name for it; never reaches the JSON.
pub(super) enum Key {
    Find,
    ZoomIn,
    ZoomOut,
    ZoomReset,
    Reload,
    HardReload,
    Devtools,
}

/// The modifiers held with a key; `primary` is ⌘ on macOS and Ctrl elsewhere.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(super) struct Mods {
    pub primary: bool,
    pub shift: bool,
    pub alt: bool,
}

/// The keys of one of the Browser's shortcuts, as the UI has them now.
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename = "BrowserPageKey")] // The UI's name for it; never reaches the JSON.
pub struct PageKey {
    key: Key,
    /// As Tauri writes them (`CmdOrCtrl+Shift+R`); none turns the shortcut off.
    accel: Option<String>,
}

/// The keys the UI sent; none until then, when the standard ones hold.
static KEYS: RwLock<Option<Vec<(Key, char, Mods)>>> = RwLock::new(None);

/// Uses `keys` from now on.
pub(super) fn set_keys(keys: &[PageKey]) {
    let read = keys
        .iter()
        .filter_map(|k| parse(k.accel.as_deref()?).map(|(key, mods)| (k.key, key, mods)))
        .collect();
    *KEYS.write().unwrap_or_else(|e| e.into_inner()) = Some(read);
}

/// The character and the modifiers of `accel`.
// shortcut: keys with a name (F5) and ⌃ on a Mac work beside a page, not inside one; read the
// systems' key codes here when someone needs them there.
fn parse(accel: &str) -> Option<(char, Mods)> {
    let mut parts: Vec<&str> = accel.split('+').collect();
    let mut key = parts.pop()?.chars();
    let (Some(typed), None) = (key.next(), key.next()) else {
        return None;
    };
    let mut mods = Mods::default();
    for part in parts {
        match part {
            "CmdOrCtrl" => mods.primary = true,
            "Shift" => mods.shift = true,
            "Alt" => mods.alt = true,
            _ => return None,
        }
    }
    Some((typed.to_ascii_lowercase(), mods))
}

/// The one of `keys` that `key` held with `mods` is.
fn chosen(keys: &[(Key, char, Mods)], key: char, mods: Mods) -> Option<Key> {
    // "+" is on the "=" key, with Shift on most keyboards.
    let (key, plus) = match key.to_ascii_lowercase() {
        '+' => ('=', true),
        key => (key, false),
    };
    let is = |m: &Mods| {
        *m == mods
            || (plus
                && Mods {
                    shift: mods.shift,
                    ..*m
                } == mods)
    };
    keys.iter()
        .find(|(_, c, m)| *c == key && is(m))
        .map(|k| k.0)
}

/// The Browser's shortcut for `key` (what it types without modifiers) held with `mods`.
// The standard keys are also in src/lib/keyboard/shortcuts.ts, for keys pressed outside the page.
pub(super) fn shortcut(key: char, mods: Mods, mac: bool) -> Option<Key> {
    if let Some(keys) = &*KEYS.read().unwrap_or_else(|e| e.into_inner()) {
        return chosen(keys, key, mods);
    }
    standard(key, mods, mac)
}

/// The same, for the keys Nexum comes with.
fn standard(key: char, mods: Mods, mac: bool) -> Option<Key> {
    if !mods.primary {
        return None;
    }
    let key = key.to_ascii_lowercase();
    match (key, mods.shift, mods.alt) {
        ('=' | '+', _, false) => Some(Key::ZoomIn),
        ('-', false, false) => Some(Key::ZoomOut),
        ('0', false, false) => Some(Key::ZoomReset),
        ('f', false, false) => Some(Key::Find),
        ('r', false, false) => Some(Key::Reload),
        ('r', true, false) => Some(Key::HardReload),
        // ⌥⌘I on macOS, Ctrl+Shift+I elsewhere, as in every browser.
        ('i', shift, alt) if (shift, alt) == (!mac, mac) => Some(Key::Devtools),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_browsers_own_keys_are_taken_from_a_page() {
        let held = |shift, alt| Mods {
            primary: true,
            shift,
            alt,
        };
        let plain = held(false, false);
        assert_eq!(standard('f', plain, true), Some(Key::Find));
        assert_eq!(standard('F', plain, false), Some(Key::Find));
        assert_eq!(standard('+', held(true, false), true), Some(Key::ZoomIn));
        assert_eq!(standard('r', plain, true), Some(Key::Reload));
        assert_eq!(
            standard('R', held(true, false), true),
            Some(Key::HardReload)
        );
        assert_eq!(standard('i', held(false, true), true), Some(Key::Devtools));
        assert_eq!(standard('i', held(true, false), true), None);
        assert_eq!(standard('i', held(true, false), false), Some(Key::Devtools));
        // Typing, copying and the page's own keys stay the page's.
        assert_eq!(standard('f', Mods::default(), true), None);
        for key in ['c', 'v', 'a', 'z', 's'] {
            assert_eq!(standard(key, plain, true), None, "{key}");
        }
    }

    #[test]
    fn the_users_own_keys_are_taken_instead() {
        let keys = [
            ("CmdOrCtrl+Shift+F", Key::Find),
            ("CmdOrCtrl+=", Key::ZoomIn),
            ("Alt+R", Key::Reload),
        ]
        .map(|(accel, key)| {
            let (c, mods) = parse(accel).unwrap();
            (key, c, mods)
        });
        let held = |primary, shift, alt| Mods {
            primary,
            shift,
            alt,
        };
        let find = |c, mods| chosen(&keys, c, mods);
        assert_eq!(find('F', held(true, true, false)), Some(Key::Find));
        assert_eq!(find('f', held(true, false, false)), None);
        assert_eq!(find('+', held(true, true, false)), Some(Key::ZoomIn));
        assert_eq!(find('=', held(true, false, false)), Some(Key::ZoomIn));
        assert_eq!(find('r', held(false, false, true)), Some(Key::Reload));
        assert_eq!(find('r', Mods::default()), None);
        for accel in ["F5", "Ctrl+F", ""] {
            assert_eq!(parse(accel), None, "{accel}");
        }
    }
}
