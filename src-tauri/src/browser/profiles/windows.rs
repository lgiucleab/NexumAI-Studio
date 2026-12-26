//! Windows: a profile is an InPrivate WebView2 profile of its own, held by its hidden view
//! (`anchor.rs`). WebView2 does not tell when a cookie changes, so `browser::views` asks
//! every few seconds.

use super::anchor;
pub(super) use super::anchor::close;
use super::jar::{Done, Got};
use super::kept::{Cookie, SameSite};
use crate::commands::ApiError;
use tauri::webview::{PlatformWebview, WebviewBuilder};
use tauri::{AppHandle, Manager, Wry};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_COOKIE_SAME_SITE_KIND, COREWEBVIEW2_COOKIE_SAME_SITE_KIND_LAX,
    COREWEBVIEW2_COOKIE_SAME_SITE_KIND_NONE, COREWEBVIEW2_COOKIE_SAME_SITE_KIND_STRICT,
    ICoreWebView2_2, ICoreWebView2_13, ICoreWebView2Cookie, ICoreWebView2CookieManager,
    ICoreWebView2Profile2,
};
use webview2_com::{ClearBrowsingDataCompletedHandler, GetCookiesCompletedHandler, take_pwstr};
use windows_core::{BOOL, HSTRING, Interface, PCWSTR, PWSTR, Result};

/// `builder`'s page in `profile`'s InPrivate profile.
fn private(profile: &str, builder: WebviewBuilder<Wry>) -> WebviewBuilder<Wry> {
    // The default profile's id is not a UUID; the zero one stands for it.
    let id = uuid::Uuid::parse_str(profile).unwrap_or_default();
    builder.incognito(true).profile_identifier(id.into_bytes())
}

/// Opens `profile`'s hidden view.
pub(super) fn open(app: &AppHandle, profile: &str) -> std::result::Result<(), ApiError> {
    anchor::open(app, profile, |b| private(profile, b), |_| {})
}

/// `builder`'s page in `profile`.
pub(super) fn attach(
    _app: &AppHandle,
    profile: &str,
    builder: WebviewBuilder<Wry>,
) -> std::result::Result<WebviewBuilder<Wry>, ApiError> {
    Ok(private(profile, builder))
}

/// The cookies of the profile `view` is in.
fn manager(view: &PlatformWebview) -> Result<ICoreWebView2CookieManager> {
    // SAFETY: Tauri hands out the live controller, on the thread that owns it.
    unsafe {
        view.controller()
            .CoreWebView2()?
            .cast::<ICoreWebView2_2>()?
            .CookieManager()
    }
}

/// `cookie` as ours.
fn ours(cookie: &ICoreWebView2Cookie) -> Result<Cookie> {
    // SAFETY: plain getters into locals that outlive the calls; `take_pwstr` frees the strings.
    unsafe {
        let (mut domain, mut path) = (PWSTR::null(), PWSTR::null());
        let (mut name, mut value) = (PWSTR::null(), PWSTR::null());
        cookie.Domain(&mut domain)?;
        cookie.Path(&mut path)?;
        cookie.Name(&mut name)?;
        cookie.Value(&mut value)?;
        let (mut secure, mut http_only) = (BOOL::default(), BOOL::default());
        cookie.IsSecure(&mut secure)?;
        cookie.IsHttpOnly(&mut http_only)?;
        let (mut session, mut expires) = (BOOL::default(), 0f64);
        cookie.IsSession(&mut session)?;
        cookie.Expires(&mut expires)?;
        let mut same_site = COREWEBVIEW2_COOKIE_SAME_SITE_KIND::default();
        cookie.SameSite(&mut same_site)?;
        Ok(Cookie {
            domain: take_pwstr(domain),
            path: take_pwstr(path),
            name: take_pwstr(name),
            value: take_pwstr(value),
            expires: (!session.as_bool()).then_some(expires as i64),
            secure: secure.as_bool(),
            http_only: http_only.as_bool(),
            same_site: match same_site {
                COREWEBVIEW2_COOKIE_SAME_SITE_KIND_LAX => Some(SameSite::Lax),
                COREWEBVIEW2_COOKIE_SAME_SITE_KIND_STRICT => Some(SameSite::Strict),
                _ => Some(SameSite::None),
            },
        })
    }
}

/// Puts `cookie` in `manager`'s profile.
fn put(manager: &ICoreWebView2CookieManager, cookie: &Cookie) -> Result<()> {
    let text = |s: &str| HSTRING::from(s);
    // SAFETY: as in `manager`; the strings outlive the calls.
    unsafe {
        let one = manager.CreateCookie(
            &text(&cookie.name),
            &text(&cookie.value),
            &text(&cookie.domain),
            &text(&cookie.path),
        )?;
        if let Some(expires) = cookie.expires {
            one.SetExpires(expires as f64)?;
        }
        one.SetIsSecure(cookie.secure)?;
        one.SetIsHttpOnly(cookie.http_only)?;
        one.SetSameSite(match cookie.same_site {
            Some(SameSite::Strict) => COREWEBVIEW2_COOKIE_SAME_SITE_KIND_STRICT,
            // Chromium only takes "none" from a secure cookie.
            Some(SameSite::None) if cookie.secure => COREWEBVIEW2_COOKIE_SAME_SITE_KIND_NONE,
            _ => COREWEBVIEW2_COOKIE_SAME_SITE_KIND_LAX,
        })?;
        manager.AddOrUpdateCookie(&one)
    }
}

/// Hands `got` every cookie of the profile `view` is in.
fn all(view: &PlatformWebview, got: Got) {
    let handler = GetCookiesCompletedHandler::create(Box::new(move |result, list| {
        let read = || -> Result<Vec<Cookie>> {
            result?;
            let Some(list) = list else {
                return Ok(Vec::new());
            };
            let mut total = 0;
            // SAFETY: the list is alive for this call.
            unsafe {
                list.Count(&mut total)?;
                (0..total)
                    .map(|i| ours(&list.GetValueAtIndex(i)?))
                    .collect()
            }
        };
        got(read().ok());
        Ok(())
    }));
    // SAFETY: as in `manager`; a null address asks for all of them. On an error the handler,
    // and `got` with it, is dropped, which ends the wait.
    let _ = manager(view).and_then(|m| unsafe { m.GetCookies(PCWSTR::null(), &handler) });
}

/// Hands `got` every cookie in `profile`'s store.
pub(super) fn read(app: &AppHandle, profile: &str, got: Got) {
    if let Some(view) = anchor::view(app, profile) {
        let _ = view.with_webview(move |v| all(&v, got));
    }
}

/// Puts `cookies` in `profile`'s store, in order, then calls `done`.
pub(super) fn write(app: &AppHandle, profile: &str, cookies: Vec<Cookie>, done: Done) {
    if let Some(view) = anchor::view(app, profile) {
        let _ = view.with_webview(move |v| {
            if let Ok(manager) = manager(&v) {
                for cookie in &cookies {
                    let _ = put(&manager, cookie);
                }
            }
            done();
        });
    }
}

/// Empties `profile`'s store of everything sites put there, then calls `done`.
pub(super) fn clear(app: &AppHandle, profile: &str, done: Done) {
    if let Some(view) = anchor::view(app, profile) {
        let _ = view.with_webview(move |v| {
            let handler = ClearBrowsingDataCompletedHandler::create(Box::new(move |_| {
                done();
                Ok(())
            }));
            // SAFETY: as in `manager`.
            let _ = (|| unsafe {
                v.controller()
                    .CoreWebView2()?
                    .cast::<ICoreWebView2_13>()?
                    .Profile()?
                    .cast::<ICoreWebView2Profile2>()?
                    .ClearBrowsingDataAll(&handler)
            })();
        });
    }
}

/// Hands `got` the cookies versions before profiles left in the app's own profile, on disk.
pub(super) fn old(app: &AppHandle, got: Got) {
    if let Some(main) = app.get_webview("main") {
        let _ = main.with_webview(move |v| all(&v, got));
    }
}

/// Removes them. The interface sets no cookies of its own.
// shortcut: other data sites stored there stays: WebView2 can't clear it per site, and the
// interface's own settings are beside it. Clear it if WebView2 learns to.
pub(super) fn forget_old(app: &AppHandle) {
    if let Some(main) = app.get_webview("main") {
        // SAFETY: as in `manager`.
        let _ = main.with_webview(|v| {
            let _ = manager(&v).and_then(|m| unsafe { m.DeleteAllCookies() });
        });
    }
}
