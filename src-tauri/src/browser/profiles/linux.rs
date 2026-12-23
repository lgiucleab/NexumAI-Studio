//! Linux: a profile is an ephemeral WebKitGTK context, held by its hidden view
//! (`anchor.rs`); its pages are made as views related to that one, which share it.

use super::anchor;
pub(super) use super::anchor::close;
use super::jar::{self, Done, Got};
use super::kept::{Cookie, SameSite};
use crate::browser::failed;
use crate::commands::ApiError;
use gtk::gio::{self, Cancellable};
use gtk::glib::translate::{FromGlibPtrContainer, ToGlibPtr};
use gtk::glib::{self, DateTime, TimeSpan};
use soup::{Cookie as SoupCookie, SameSitePolicy};
use std::cell::Cell;
use std::ffi::c_void;
use std::ptr;
use std::rc::Rc;
use std::sync::mpsc::channel;
use std::time::Duration;
use tauri::webview::{PlatformWebview, WebviewBuilder};
use tauri::{AppHandle, Manager, Wry};
use webkit2gtk::{
    CookieManager, CookieManagerExt, WebViewExt, WebsiteDataManagerExt,
    WebsiteDataManagerExtManual, WebsiteDataTypes, ffi,
};

/// Opens `profile`'s hidden view and watches its cookies.
pub(super) fn open(app: &AppHandle, profile: &str) -> Result<(), ApiError> {
    let (handle, id) = (app.clone(), profile.to_string());
    anchor::open(
        app,
        profile,
        |b| b.incognito(true),
        move |view| {
            if let Some(manager) = manager(&view) {
                manager.connect_changed(move |_| jar::touched(&handle, &id));
            }
        },
    )
}

/// `builder`'s page in `profile`.
pub(super) fn attach(
    app: &AppHandle,
    profile: &str,
    builder: WebviewBuilder<Wry>,
) -> Result<WebviewBuilder<Wry>, ApiError> {
    let anchor = anchor::view(app, profile).ok_or_else(|| failed("the profile is not open"))?;
    let (tx, rx) = channel();
    anchor
        .with_webview(move |v| {
            let _ = tx.send(builder.with_related_view(v.inner()));
        })
        .map_err(failed)?;
    rx.recv_timeout(Duration::from_secs(10)).map_err(failed)
}

/// The cookies of the profile `view` is in.
fn manager(view: &PlatformWebview) -> Option<CookieManager> {
    view.inner().website_data_manager()?.cookie_manager()
}

/// `cookie` as ours; none without a name.
fn ours(mut cookie: SoupCookie) -> Option<Cookie> {
    Some(Cookie {
        domain: cookie.domain()?.to_string(),
        path: cookie.path()?.to_string(),
        name: cookie.name()?.to_string(),
        value: cookie.value().unwrap_or_default().to_string(),
        expires: cookie.expires().map(|d| d.to_unix()),
        secure: cookie.is_secure(),
        http_only: cookie.is_http_only(),
        same_site: Some(match cookie.same_site_policy() {
            SameSitePolicy::Lax => SameSite::Lax,
            SameSitePolicy::Strict => SameSite::Strict,
            _ => SameSite::None,
        }),
    })
}

/// `cookie` as WebKitGTK's.
fn theirs(cookie: &Cookie) -> SoupCookie {
    let mut one = SoupCookie::new(
        &cookie.name,
        &cookie.value,
        &cookie.domain,
        &cookie.path,
        -1,
    );
    if let Some(Ok(expires)) = cookie.expires.map(DateTime::from_unix_utc) {
        one.set_expires(&expires);
    }
    one.set_secure(cookie.secure);
    one.set_http_only(cookie.http_only);
    one.set_same_site_policy(match cookie.same_site {
        Some(SameSite::Strict) => SameSitePolicy::Strict,
        Some(SameSite::None) => SameSitePolicy::None,
        // What browsers take a cookie that doesn't say for.
        _ => SameSitePolicy::Lax,
    });
    one
}

// WebKitGTK 2.42's, which webkit2gtk doesn't wrap; Tauri's own web view links them too.
unsafe extern "C" {
    fn webkit_cookie_manager_get_all_cookies(
        manager: *mut ffi::WebKitCookieManager,
        cancellable: *mut gio::ffi::GCancellable,
        callback: gio::ffi::GAsyncReadyCallback,
        data: *mut c_void,
    );
    fn webkit_cookie_manager_get_all_cookies_finish(
        manager: *mut ffi::WebKitCookieManager,
        result: *mut gio::ffi::GAsyncResult,
        error: *mut *mut glib::ffi::GError,
    ) -> *mut glib::ffi::GList;
}

/// Takes the answer to `all`: `data` is its `got`, boxed.
unsafe extern "C" fn answered(
    manager: *mut glib::gobject_ffi::GObject,
    result: *mut gio::ffi::GAsyncResult,
    data: *mut c_void,
) {
    // SAFETY: GLib calls this once, with what `all` gave it and a result of that same call,
    // whose list and error become ours.
    let (got, cookies) = unsafe {
        let got = *Box::from_raw(data.cast::<Got>());
        let mut error = ptr::null_mut();
        let list = webkit_cookie_manager_get_all_cookies_finish(manager.cast(), result, &mut error);
        if !error.is_null() {
            glib::ffi::g_error_free(error);
            return got(None);
        }
        let cookies: Vec<SoupCookie> = FromGlibPtrContainer::from_glib_full(list);
        (got, cookies)
    };
    got(Some(cookies.into_iter().filter_map(ours).collect()));
}

/// Hands `got` every cookie of the profile `view` is in.
fn all(view: &PlatformWebview, got: Got) {
    let Some(manager) = manager(view) else {
        return got(None);
    };
    // SAFETY: on GTK's main thread, with a live manager; `answered` takes the box back.
    unsafe {
        webkit_cookie_manager_get_all_cookies(
            manager.to_glib_none().0,
            ptr::null_mut(),
            Some(answered),
            Box::into_raw(Box::new(got)).cast(),
        );
    }
}

/// Hands `got` every cookie in `profile`'s store.
pub(super) fn read(app: &AppHandle, profile: &str, got: Got) {
    if let Some(view) = anchor::view(app, profile) {
        let _ = view.with_webview(move |v| all(&v, got));
    }
}

/// Puts `cookies` in `profile`'s store, in order, then calls `done`.
pub(super) fn write(app: &AppHandle, profile: &str, cookies: Vec<Cookie>, done: Done) {
    let Some(view) = anchor::view(app, profile) else {
        return;
    };
    let _ = view.with_webview(move |v| {
        let Some(manager) = manager(&v) else {
            return done();
        };
        let left = Rc::new(Cell::new(cookies.len()));
        let done = Rc::new(Cell::new(Some(done)));
        for cookie in &cookies {
            let (left, done) = (left.clone(), done.clone());
            manager.add_cookie(&mut theirs(cookie), None::<&Cancellable>, move |_| {
                left.set(left.get() - 1);
                if left.get() == 0
                    && let Some(done) = done.take()
                {
                    done();
                }
            });
        }
    });
}

/// Empties `profile`'s store of everything sites put there, then calls `done`.
pub(super) fn clear(app: &AppHandle, profile: &str, done: Done) {
    if let Some(view) = anchor::view(app, profile) {
        let _ = view.with_webview(move |v| match v.inner().website_data_manager() {
            // A time span of 0: since ever.
            Some(data) => data.clear(
                WebsiteDataTypes::ALL,
                TimeSpan(0),
                None::<&Cancellable>,
                move |_| done(),
            ),
            None => done(),
        });
    }
}

/// Hands `got` the cookies versions before profiles left in the app's own context, on disk.
pub(super) fn old(app: &AppHandle, got: Got) {
    if let Some(main) = app.get_webview("main") {
        let _ = main.with_webview(move |v| all(&v, got));
    }
}

/// Removes them. The interface sets no cookies of its own.
// shortcut: other data sites stored there stays, beside the interface's own settings; remove
// it per site (`webkit_website_data_manager_fetch`) if someone minds.
pub(super) fn forget_old(app: &AppHandle) {
    if let Some(main) = app.get_webview("main") {
        let _ = main.with_webview(|v| {
            if let Some(data) = v.inner().website_data_manager() {
                data.clear(
                    WebsiteDataTypes::COOKIES,
                    TimeSpan(0),
                    None::<&Cancellable>,
                    |_| {},
                );
            }
        });
    }
}
