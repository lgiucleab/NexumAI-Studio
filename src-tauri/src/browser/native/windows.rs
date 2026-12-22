//! Windows: WebView2. A runtime too old for one of these only loses that feature.

use super::{Mods, PlatformWebview, shortcut};
use crate::browser::design::Picture;
use crate::browser::views;
use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use std::sync::OnceLock;
use tauri::AppHandle;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_KEY_EVENT_KIND, COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN,
    COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN, ICoreWebView2, ICoreWebView2_8, ICoreWebView2_12,
    ICoreWebView2Settings2,
};
use webview2_com::{
    AcceleratorKeyPressedEventHandler, CallDevToolsProtocolMethodCompletedHandler,
    FocusChangedEventHandler, StatusBarTextChangedEventHandler, take_pwstr,
};
use windows_core::{BOOL, HSTRING, Interface, PWSTR, Result};

#[link(name = "user32")]
unsafe extern "system" {
    /// Whether a key is held: the sign bit of the result.
    fn GetKeyState(key: i32) -> i16;
}

/// Virtual key codes (WinUser.h) of the modifiers.
const VK_SHIFT: i32 = 0x10;
const VK_CONTROL: i32 = 0x11;
const VK_MENU: i32 = 0x12;

/// The page's WebView2.
fn page(view: &PlatformWebview) -> Result<ICoreWebView2> {
    // SAFETY: Tauri hands out the live controller, on the thread that owns it.
    unsafe { view.controller().CoreWebView2() }
}

/// Whether the page plays sound (WebView2 1.0.1072 and later).
pub(in crate::browser) fn audible(view: &PlatformWebview) -> bool {
    let mut playing = BOOL::default();
    page(view)
        .and_then(|v| v.cast::<ICoreWebView2_8>())
        // SAFETY: as in `page`; the result outlives the call.
        .and_then(|v| unsafe { v.IsDocumentPlayingAudio(&mut playing) })
        .is_ok()
        && playing.as_bool()
}

/// Loads the page again, checking everything with the server.
pub(in crate::browser) fn hard_reload(view: &PlatformWebview) {
    let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
    let (method, args) = (
        HSTRING::from("Page.reload"),
        HSTRING::from(r#"{"ignoreCache":true}"#),
    );
    // SAFETY: as in `page`.
    let _ = page(view).and_then(|v| unsafe { v.CallDevToolsProtocolMethod(&method, &args, &done) });
}

/// WebView2's own user agent, kept from before the first change.
static OWN_AGENT: OnceLock<String> = OnceLock::new();

/// Has the page's browser introduce itself as `agent`, or as itself, from the next load on.
pub(in crate::browser) fn introduce(view: &PlatformWebview, agent: Option<&str>) {
    let change = || -> Result<()> {
        // SAFETY: as in `page`; `take_pwstr` frees the string WebView2 allocates.
        unsafe {
            let settings = page(view)?.Settings()?.cast::<ICoreWebView2Settings2>()?;
            let mut own = PWSTR::null();
            settings.UserAgent(&mut own)?;
            let own = OWN_AGENT.get_or_init(|| take_pwstr(own));
            settings.SetUserAgent(&HSTRING::from(agent.unwrap_or(own)))
        }
    };
    let _ = change();
}

/// Opens the developer tools in their own window. Release builds of wry turn them off.
pub(in crate::browser) fn devtools(view: &PlatformWebview) {
    // SAFETY: as in `page`.
    let _ = page(view).and_then(|v| unsafe {
        v.Settings()?.SetAreDevToolsEnabled(true)?;
        v.OpenDevToolsWindow()
    });
}

/// The character a virtual key types, for the keys `shortcut` knows.
fn typed(key: u32) -> Option<char> {
    match key {
        0x30..=0x39 | 0x41..=0x5A => char::from_u32(key),
        // The number pad.
        0x60 => Some('0'),
        0x6B | 0xBB => Some('+'),
        0x6D | 0xBD => Some('-'),
        _ => None,
    }
}

/// Hands `made` a PNG of the visible part of the page.
pub(in crate::browser) fn picture(view: &PlatformWebview, made: Picture) {
    let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |_, answer| {
        // `{"data": "<base64>"}`; anything else is no picture.
        let answer = serde_json::from_str::<serde_json::Value>(&answer).unwrap_or_default();
        let png = answer["data"].as_str().and_then(|d| BASE64.decode(d).ok());
        made(png);
        Ok(())
    }));
    let (method, args) = (
        HSTRING::from("Page.captureScreenshot"),
        HSTRING::from(r#"{"format":"png"}"#),
    );
    // SAFETY: as in `page`.
    let _ = page(view).and_then(|v| unsafe { v.CallDevToolsProtocolMethod(&method, &args, &done) });
}

/// Reports `tab`'s keys, focus and hovered links from now on.
pub(in crate::browser) fn hook(app: &AppHandle, tab: &str, view: &PlatformWebview) {
    let (of_keys, keys_tab) = (app.clone(), tab.to_string());
    let keys = AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else { return Ok(()) };
        let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
        let mut key = 0;
        // SAFETY: WebView2 passes live arguments; the results outlive the calls.
        unsafe {
            args.KeyEventKind(&mut kind)?;
            args.VirtualKey(&mut key)?;
            let down = kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN
                || kind == COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN;
            let held = |key| GetKeyState(key) < 0;
            let mods = Mods {
                primary: held(VK_CONTROL),
                shift: held(VK_SHIFT),
                alt: held(VK_MENU),
            };
            if let Some(key) = typed(key).and_then(|c| shortcut(c, mods, false))
                && down
            {
                args.SetHandled(true)?;
                views::key(&of_keys, &keys_tab, key);
            }
        }
        Ok(())
    }));
    let (of_focus, focus_tab) = (app.clone(), tab.to_string());
    let focus = FocusChangedEventHandler::create(Box::new(move |_, _| {
        views::focused(&of_focus, &focus_tab);
        Ok(())
    }));
    let (of_links, links_tab) = (app.clone(), tab.to_string());
    let links = StatusBarTextChangedEventHandler::create(Box::new(move |page, _| {
        if let Some(page) = page.and_then(|p| p.cast::<ICoreWebView2_12>().ok()) {
            let mut text = PWSTR::null();
            // SAFETY: WebView2 allocates the string and `take_pwstr` frees it.
            let text = unsafe {
                page.StatusBarText(&mut text)?;
                take_pwstr(text)
            };
            views::link(&of_links, &links_tab, &text);
        }
        Ok(())
    }));
    let mut token = 0;
    // SAFETY: as in `page`; the handlers live as long as the view.
    unsafe {
        let _ = view
            .controller()
            .add_AcceleratorKeyPressed(&keys, &mut token);
        let _ = view.controller().add_GotFocus(&focus, &mut token);
        let _ = page(view).and_then(|v| {
            // Nexum shows the address below the page, not WebView2 over it.
            v.Settings()?.SetIsStatusBarEnabled(false)?;
            v.cast::<ICoreWebView2_12>()?
                .add_StatusBarTextChanged(&links, &mut token)
        });
    }
}
