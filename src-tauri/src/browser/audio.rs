//! Whether a web view plays sound, asked of each system's own view.

use tauri::webview::PlatformWebview;

/// WKWebView knows, through a property it does not publish; asked only if it is there.
#[cfg(target_os = "macos")]
pub(super) fn audible(view: &PlatformWebview) -> bool {
    use objc2::runtime::AnyObject;
    use objc2::{msg_send, sel};
    // SAFETY: Tauri hands out the live WKWebView, on the main thread; the property is a BOOL.
    unsafe {
        let view = &*view.inner().cast::<AnyObject>();
        let known: bool = msg_send![view, respondsToSelector: sel!(_isPlayingAudio)];
        known && msg_send![view, _isPlayingAudio]
    }
}

/// WebView2 1.0.1072 and later know; an older one counts as silent.
#[cfg(windows)]
pub(super) fn audible(view: &PlatformWebview) -> bool {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_8;
    use windows_core::{BOOL, Interface};
    let mut playing = BOOL::default();
    // SAFETY: Tauri hands out the live controller, on the thread that owns it.
    unsafe {
        view.controller()
            .CoreWebView2()
            .and_then(|v| v.cast::<ICoreWebView2_8>())
            .and_then(|v| v.IsDocumentPlayingAudio(&mut playing))
            .is_ok()
            && playing.as_bool()
    }
}

/// WebKitGTK has it as a property.
#[cfg(not(any(target_os = "macos", windows)))]
pub(super) fn audible(view: &PlatformWebview) -> bool {
    use webkit2gtk::WebViewExt;
    view.inner().is_playing_audio()
}
