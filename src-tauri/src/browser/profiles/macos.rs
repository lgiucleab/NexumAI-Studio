//! macOS: a profile is one non-persistent WKWebsiteDataStore, kept alive here and given to
//! each of its pages' web views.

use super::jar::{self, Done, Got};
use super::kept::{Cookie, SameSite};
use crate::browser::failed;
use crate::commands::ApiError;
use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send};
use objc2_foundation::{
    NSArray, NSDate, NSHTTPCookie, NSHTTPCookieDomain, NSHTTPCookieExpires, NSHTTPCookieName,
    NSHTTPCookiePath, NSHTTPCookieSameSiteLax, NSHTTPCookieSameSitePolicy,
    NSHTTPCookieSameSiteStrict, NSHTTPCookieSecure, NSHTTPCookieValue, NSMutableDictionary,
    NSString, ns_string,
};
use objc2_web_kit::{
    WKHTTPCookieStore, WKHTTPCookieStoreObserver, WKWebViewConfiguration, WKWebsiteDataRecord,
    WKWebsiteDataStore,
};
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::ptr::NonNull;
use std::rc::Rc;
use std::sync::mpsc::channel;
use std::time::Duration;
use tauri::webview::WebviewBuilder;
use tauri::{AppHandle, Wry};

/// Whose cookies a `Watcher` watches.
struct Watched {
    app: AppHandle,
    profile: String,
}

define_class!(
    /// Tells `jar` when a store's cookies change.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "NexumCookieWatcher"]
    #[ivars = Watched]
    struct Watcher;

    // SAFETY: NSObjectProtocol asks for nothing more.
    unsafe impl NSObjectProtocol for Watcher {}

    // SAFETY: the method has the protocol's signature.
    unsafe impl WKHTTPCookieStoreObserver for Watcher {
        #[unsafe(method(cookiesDidChangeInCookieStore:))]
        fn changed(&self, _store: &WKHTTPCookieStore) {
            let Watched { app, profile } = self.ivars();
            jar::touched(app, profile);
        }
    }
);

/// An open profile's store, and what watches it (the store does not keep its watcher alive).
type Store = (Retained<WKWebsiteDataStore>, Retained<Watcher>);

thread_local! {
    /// The open profiles' stores (main thread only).
    static STORES: RefCell<HashMap<String, Store>> = RefCell::default();
}

/// Runs `f` on the main thread, where WebKit lives, and returns what it returns.
fn on_main<T: Send + 'static>(
    app: &AppHandle,
    f: impl FnOnce(MainThreadMarker) -> T + Send + 'static,
) -> Result<T, ApiError> {
    let (tx, rx) = channel();
    app.run_on_main_thread(move || {
        if let Some(mtm) = MainThreadMarker::new() {
            let _ = tx.send(f(mtm));
        }
    })
    .map_err(failed)?;
    rx.recv_timeout(Duration::from_secs(10)).map_err(failed)
}

/// `profile`'s store, if it is open (main thread).
fn store(profile: &str) -> Option<Retained<WKWebsiteDataStore>> {
    STORES.with_borrow(|s| s.get(profile).map(|(store, _)| store.clone()))
}

/// Makes `profile`'s store.
pub(super) fn open(app: &AppHandle, profile: &str) -> Result<(), ApiError> {
    let watched = Watched {
        app: app.clone(),
        profile: profile.to_string(),
    };
    on_main(app, move |mtm| {
        let id = watched.profile.clone();
        let watcher = Watcher::alloc(mtm).set_ivars(watched);
        // SAFETY: NSObject's `init`; the watcher stays alive beside the store it watches.
        let (store, watcher) = unsafe {
            let watcher: Retained<Watcher> = msg_send![super(watcher), init];
            // `write`, always the first call, has it watched.
            (WKWebsiteDataStore::nonPersistentDataStore(mtm), watcher)
        };
        STORES.with_borrow_mut(|s| s.insert(id, (store, watcher)));
    })
}

/// Lets `profile`'s store go: with its pages closed, what it held is gone.
pub(super) fn close(app: &AppHandle, profile: &str) {
    let profile = profile.to_string();
    let _ = app.run_on_main_thread(move || {
        if let Some((store, watcher)) = STORES.with_borrow_mut(|s| s.remove(&profile)) {
            // SAFETY: both are alive, on the main thread.
            unsafe {
                store
                    .httpCookieStore()
                    .removeObserver(ProtocolObject::from_ref(&*watcher));
            }
        }
    });
}

/// `builder`'s page over `profile`'s store.
pub(super) fn attach(
    app: &AppHandle,
    profile: &str,
    builder: WebviewBuilder<Wry>,
) -> Result<WebviewBuilder<Wry>, ApiError> {
    let profile = profile.to_string();
    on_main(app, move |mtm| {
        let store = store(&profile)?;
        // SAFETY: a new configuration of our own, on the main thread.
        let config = unsafe {
            let config = WKWebViewConfiguration::new(mtm);
            config.setWebsiteDataStore(&store);
            config
        };
        Some(builder.with_webview_configuration(config))
    })?
    .ok_or_else(|| failed("the profile is not open"))
}

/// `cookie` as ours; none for one a site keeps apart per embedding site, which can't be put
/// back as such, and would reach every site if it were.
fn ours(cookie: &NSHTTPCookie) -> Option<Cookie> {
    let apart = cookie
        .properties()
        .is_some_and(|p| p.objectForKey(ns_string!("StoragePartition")).is_some());
    let word = cookie
        .sameSitePolicy()
        .map(|p| p.to_string().to_lowercase());
    (!apart).then(|| Cookie {
        domain: cookie.domain().to_string(),
        path: cookie.path().to_string(),
        name: cookie.name().to_string(),
        value: cookie.value().to_string(),
        expires: cookie
            .expiresDate()
            .map(|d| d.timeIntervalSince1970() as i64),
        secure: cookie.isSecure(),
        http_only: cookie.isHTTPOnly(),
        same_site: word.and_then(|w| SameSite::from_word(&w)),
    })
}

/// `cookie` as WebKit's; none when WebKit finds it malformed.
fn theirs(cookie: &Cookie) -> Option<Retained<NSHTTPCookie>> {
    let text = NSString::from_str;
    let all = NSMutableDictionary::<NSString, AnyObject>::new();
    // SAFETY: Foundation's constants, with the types their documentation asks for. A flag is
    // on by being there, so one that is off is left out.
    unsafe {
        all.insert(NSHTTPCookieDomain, &*text(&cookie.domain));
        all.insert(NSHTTPCookiePath, &*text(&cookie.path));
        all.insert(NSHTTPCookieName, &*text(&cookie.name));
        all.insert(NSHTTPCookieValue, &*text(&cookie.value));
        if let Some(expires) = cookie.expires {
            let date = NSDate::dateWithTimeIntervalSince1970(expires as f64);
            all.insert(NSHTTPCookieExpires, &*date);
        }
        if cookie.secure {
            all.insert(NSHTTPCookieSecure, ns_string!("TRUE"));
        }
        if cookie.http_only {
            // Not among the constants, but what WebKit's own code uses.
            all.insert(ns_string!("HttpOnly"), ns_string!("TRUE"));
        }
        match cookie.same_site {
            Some(SameSite::Lax) => {
                all.insert(NSHTTPCookieSameSitePolicy, NSHTTPCookieSameSiteLax);
            }
            Some(SameSite::Strict) => {
                all.insert(NSHTTPCookieSameSitePolicy, NSHTTPCookieSameSiteStrict);
            }
            Some(SameSite::None) => {
                all.insert(NSHTTPCookieSameSitePolicy, ns_string!("none"));
            }
            None => {}
        }
        NSHTTPCookie::cookieWithProperties(&all)
    }
}

/// Hands `got` every cookie in `store` (main thread).
fn all(store: &WKWebsiteDataStore, got: Got) {
    let got = Cell::new(Some(got));
    let done = RcBlock::new(move |cookies: NonNull<NSArray<NSHTTPCookie>>| {
        // SAFETY: WebKit passes a live array.
        let cookies = unsafe { cookies.as_ref() };
        if let Some(got) = got.take() {
            got(Some(cookies.iter().filter_map(|k| ours(&k)).collect()));
        }
    });
    // SAFETY: on the main thread; WebKit keeps the block until it has called it.
    unsafe { store.httpCookieStore().getAllCookies(&done) };
}

/// Hands `got` every cookie in `profile`'s store.
pub(super) fn read(app: &AppHandle, profile: &str, got: Got) {
    let profile = profile.to_string();
    let _ = app.run_on_main_thread(move || match store(&profile) {
        Some(store) => all(&store, got),
        None => got(None),
    });
}

/// Puts `cookies` in `profile`'s store, in order, then calls `done`.
pub(super) fn write(app: &AppHandle, profile: &str, cookies: Vec<Cookie>, done: Done) {
    let profile = profile.to_string();
    let _ = app.run_on_main_thread(move || {
        let open = STORES.with_borrow(|s| s.get(&profile).cloned());
        let Some((store, watcher)) = open else {
            return done();
        };
        let watcher = ProtocolObject::from_ref(&*watcher);
        // SAFETY: on the main thread. Watched anew: WebKit forgets who watches when its
        // network process crashes, which is one reason to be here.
        let store = unsafe {
            let store = store.httpCookieStore();
            store.removeObserver(watcher);
            store.addObserver(watcher);
            store
        };
        let cookies: Vec<_> = cookies.iter().filter_map(theirs).collect();
        let left = Rc::new(Cell::new(cookies.len()));
        let done = Rc::new(Cell::new(Some(done)));
        for cookie in &cookies {
            let (left, done) = (left.clone(), done.clone());
            let one = RcBlock::new(move || {
                left.set(left.get() - 1);
                if left.get() == 0
                    && let Some(done) = done.take()
                {
                    done();
                }
            });
            // SAFETY: as above; WebKit keeps the block until it has called it.
            unsafe { store.setCookie_completionHandler(cookie, Some(&one)) };
        }
    });
}

/// Empties `profile`'s store of everything sites put there, then calls `done`.
pub(super) fn clear(app: &AppHandle, profile: &str, done: Done) {
    let profile = profile.to_string();
    let _ = app.run_on_main_thread(move || {
        let (Some(store), Some(mtm)) = (store(&profile), MainThreadMarker::new()) else {
            return done();
        };
        let done = Cell::new(Some(done));
        let block = RcBlock::new(move || {
            if let Some(done) = done.take() {
                done();
            }
        });
        // SAFETY: on the main thread; WebKit keeps the block until it has called it.
        unsafe {
            store.removeDataOfTypes_modifiedSince_completionHandler(
                &WKWebsiteDataStore::allWebsiteDataTypes(mtm),
                &NSDate::distantPast(),
                &block,
            );
        }
    });
}

/// Hands `got` the cookies versions before profiles left in the app's own store, on disk.
pub(super) fn old(app: &AppHandle, got: Got) {
    let _ = app.run_on_main_thread(move || match MainThreadMarker::new() {
        Some(mtm) => {
            // SAFETY: on the main thread.
            let store = unsafe { WKWebsiteDataStore::defaultDataStore(mtm) };
            all(&store, got);
        }
        None => got(None),
    });
}

/// Whether the app's own store holds `site`'s data for a web page, not for the interface
/// (served from `localhost`, or a name without a dot).
fn is_web_site(site: &str) -> bool {
    site.contains('.') && !site.ends_with("localhost")
}

/// Removes what web sites left in the app's own store, on disk, in versions before profiles.
pub(super) fn forget_old(app: &AppHandle) {
    let _ = app.run_on_main_thread(move || {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        // SAFETY: on the main thread; WebKit keeps the blocks until it has called them.
        unsafe {
            let store = WKWebsiteDataStore::defaultDataStore(mtm);
            let types = WKWebsiteDataStore::allWebsiteDataTypes(mtm);
            let (of_store, of_types) = (store.clone(), types.clone());
            let found = RcBlock::new(move |records: NonNull<NSArray<WKWebsiteDataRecord>>| {
                let sites: Vec<_> = records
                    .as_ref()
                    .iter()
                    .filter(|r| is_web_site(&r.displayName().to_string()))
                    .collect();
                if !sites.is_empty() {
                    of_store.removeDataOfTypes_forDataRecords_completionHandler(
                        &of_types,
                        &NSArray::from_retained_slice(&sites),
                        &RcBlock::new(|| {}),
                    );
                }
            });
            store.fetchDataRecordsOfTypes_completionHandler(&types, &found);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cookies_survive_the_trip_through_webkits_type() {
        let cookie = |domain: &str, secure, http_only, same_site| Cookie {
            domain: domain.into(),
            path: "/app".into(),
            name: "sid".into(),
            value: "a=1".into(),
            // WebKit cuts anything beyond 400 days.
            expires: Some(chrono::Utc::now().timestamp() + 30 * 24 * 3600),
            secure,
            http_only,
            same_site,
        };
        for one in [
            cookie(".example.com", true, true, Some(SameSite::Strict)),
            // Without a dot: this host only.
            cookie("example.com", false, false, Some(SameSite::Lax)),
            cookie("example.com", true, false, None),
        ] {
            let back = ours(&theirs(&one).unwrap()).unwrap();
            assert!(back == one, "{one:?}");
        }
    }

    #[test]
    fn the_interfaces_own_data_is_never_taken_for_a_sites() {
        for ours in ["localhost", "tauri.localhost", "tauri", ""] {
            assert!(!is_web_site(ours), "{ours}");
        }
        assert!(is_web_site("example.com") && is_web_site("127.0.0.1"));
    }
}
