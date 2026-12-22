//! What the Browser asks of each system's own web view, past what Tauri offers: whether a
//! page plays sound, a reload that skips the cache, the developer
//! tools, another user agent, a picture of the page, and (`hook`) the
//! link under the pointer, a click inside a page, and Nexum's own keys while a page has
//! the keyboard. No script runs in the page for any of it.

use serde::Serialize;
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
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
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
#[derive(Debug, Clone, Copy, Default)]
pub(super) struct Mods {
    pub primary: bool,
    pub shift: bool,
    pub alt: bool,
}

/// The Browser's shortcut for `key` (what it types without modifiers) held with `mods`.
// The same list is in src/features/browser/keys.ts, for keys pressed outside the page.
pub(super) fn shortcut(key: char, mods: Mods, mac: bool) -> Option<Key> {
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
        assert_eq!(shortcut('f', plain, true), Some(Key::Find));
        assert_eq!(shortcut('F', plain, false), Some(Key::Find));
        assert_eq!(shortcut('+', held(true, false), true), Some(Key::ZoomIn));
        assert_eq!(shortcut('r', plain, true), Some(Key::Reload));
        assert_eq!(
            shortcut('R', held(true, false), true),
            Some(Key::HardReload)
        );
        assert_eq!(shortcut('i', held(false, true), true), Some(Key::Devtools));
        assert_eq!(shortcut('i', held(true, false), true), None);
        assert_eq!(shortcut('i', held(true, false), false), Some(Key::Devtools));
        // Typing, copying and the page's own keys stay the page's.
        assert_eq!(shortcut('f', Mods::default(), true), None);
        for key in ['c', 'v', 'a', 'z', 's'] {
            assert_eq!(shortcut(key, plain, true), None, "{key}");
        }
    }
}
