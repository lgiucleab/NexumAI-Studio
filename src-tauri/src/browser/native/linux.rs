//! Linux: WebKitGTK.

use super::{Mods, PlatformWebview, shortcut};
use crate::browser::design::Picture;
use crate::browser::views;
use gtk::gdk::ModifierType;
use gtk::glib::Propagation;
use gtk::prelude::WidgetExt;
use tauri::AppHandle;
use webkit2gtk::{
    HitTestResultExt, SettingsExt, SnapshotOptions, SnapshotRegion, WebInspectorExt, WebViewExt,
};

/// Whether the page plays sound.
pub(in crate::browser) fn audible(view: &PlatformWebview) -> bool {
    view.inner().is_playing_audio()
}

/// Loads the page again, checking everything with the server.
pub(in crate::browser) fn hard_reload(view: &PlatformWebview) {
    view.inner().reload_bypass_cache();
}

/// Has the page's browser introduce itself as `agent` from the next load on.
pub(in crate::browser) fn introduce(view: &PlatformWebview, agent: Option<&str>) {
    if let Some(settings) = WebViewExt::settings(&view.inner()) {
        settings.set_user_agent(agent);
    }
}

/// Opens the inspector in its own window. Release builds of wry turn it off.
pub(in crate::browser) fn devtools(view: &PlatformWebview) {
    let view = view.inner();
    if let Some(settings) = WebViewExt::settings(&view) {
        settings.set_enable_developer_extras(true);
    }
    if let Some(inspector) = view.inspector() {
        inspector.show();
        inspector.detach();
    }
}

/// Hands `made` a PNG of the visible part of the page.
pub(in crate::browser) fn picture(view: &PlatformWebview, made: Picture) {
    view.inner().snapshot(
        SnapshotRegion::Visible,
        SnapshotOptions::NONE,
        None::<&gtk::gio::Cancellable>,
        move |surface| {
            let png = surface
                .ok()
                .and_then(|s| gtk::cairo::ImageSurface::try_from(s).ok())
                .and_then(|s| gtk::gdk::pixbuf_get_from_surface(&s, 0, 0, s.width(), s.height()))
                .and_then(|p| p.save_to_bufferv("png", &[]).ok());
            made(png);
        },
    );
}

/// Reports `tab`'s keys, focus and hovered links from now on.
pub(in crate::browser) fn hook(app: &AppHandle, tab: &str, view: &PlatformWebview) {
    let view = view.inner();
    let (of_keys, keys_tab) = (app.clone(), tab.to_string());
    view.connect_key_press_event(move |_, event| {
        let state = event.state();
        let mods = Mods {
            primary: state.contains(ModifierType::CONTROL_MASK),
            shift: state.contains(ModifierType::SHIFT_MASK),
            alt: state.contains(ModifierType::MOD1_MASK),
        };
        let key = event.keyval().to_unicode();
        match key.and_then(|c| shortcut(c, mods, false)) {
            Some(key) => {
                views::key(&of_keys, &keys_tab, key);
                Propagation::Stop
            }
            None => Propagation::Proceed,
        }
    });
    let (of_focus, focus_tab) = (app.clone(), tab.to_string());
    view.connect_focus_in_event(move |_, _| {
        views::focused(&of_focus, &focus_tab);
        Propagation::Proceed
    });
    let (of_links, links_tab) = (app.clone(), tab.to_string());
    view.connect_mouse_target_changed(move |_, hit, _| {
        let link = hit.link_uri().filter(|_| hit.context_is_link());
        views::link(&of_links, &links_tab, link.as_deref().unwrap_or(""));
    });
}
