//! The Chromium engine (spec step 2.22, beta): each page as a CEF browser view
//! (cef-rs) inside the main window's content view, on macOS. Built only with the
//! `cef` feature, which development builds use for now; release bundling, signing
//! and the other systems are later steps.
//!
//! Three things make CEF live inside a Tauri app:
//! - CEF requires the app object to conform to `CefAppProtocol`, but tao already
//!   installed its own NSApplication subclass, so the protocol and its two
//!   methods are added to that class at runtime and `sendEvent:` is wrapped.
//! - CEF's work runs on the main thread through the external message pump: a
//!   small thread wakes when CEF asks and queues `do_message_loop_work` on the
//!   main thread (queued, never called in place: that would run it re-entrantly).
//! - Every browser call runs on the main thread (CEF's UI thread here), so the
//!   browsers live in a thread-local, by tab.

use super::{
    Action, Answer, BrowserEngine, Device, Rect, allowed, app_url, failed, navigable, views,
};
use crate::commands::ApiError;
use cef::{
    App, Browser, BrowserProcessHandler, BrowserSettings, CefString, Client, DisplayHandler, Frame,
    ImplApp, ImplBrowser, ImplBrowserHost, ImplBrowserProcessHandler, ImplClient,
    ImplDisplayHandler, ImplFrame, ImplLifeSpanHandler, ImplRequest, ImplRequestHandler,
    LifeSpanHandler, Request, RequestContext, RequestContextSettings, RequestHandler, RuntimeStyle,
    Settings, WindowInfo, WrapApp, WrapBrowserProcessHandler, WrapClient, WrapDisplayHandler,
    WrapLifeSpanHandler, WrapRequestHandler, rc::Rc as _, request_context_create_context, wrap_app,
    wrap_browser_process_handler, wrap_client, wrap_display_handler, wrap_life_span_handler,
    wrap_request_handler,
};
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, AnyProtocol, Bool, Imp, Sel};
use objc2::{MainThreadMarker, sel};
use objc2_app_kit::{NSApplication, NSView};
use objc2_foundation::{NSPoint, NSRect, NSSize};
use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, Url};

/// The Chromium engine.
pub struct Chromium;

/// A tab's browser, or where it goes once it exists (CEF creates it asynchronously).
enum Slot {
    /// Being created; shown there afterwards, or hidden with no place.
    Creating(Option<Rect>),
    Ready(Browser),
}

thread_local! {
    /// Every tab's browser (main thread only).
    static BROWSERS: RefCell<HashMap<String, Slot>> = RefCell::new(HashMap::new());
    /// Every opened profile's site data (main thread only).
    static CONTEXTS: RefCell<HashMap<String, RequestContext>> = RefCell::new(HashMap::new());
}

/// `tab`'s browser, once created (main thread).
fn browser_of(tab: &str) -> Option<Browser> {
    BROWSERS.with_borrow(|b| match b.get(tab) {
        Some(Slot::Ready(browser)) => Some(browser.clone()),
        _ => None,
    })
}

/// Changes where `tab`'s browser goes while it is still being created (main thread).
fn wait_at(tab: &str, rect: Option<Rect>) {
    BROWSERS.with_borrow_mut(|b| {
        if let Some(Slot::Creating(place)) = b.get_mut(tab) {
            *place = rect;
        }
    });
}

/// Takes a closing browser's view out of the window and closes it (main thread).
fn end(browser: &Browser) {
    if let Some(view) = view_of(browser) {
        view.removeFromSuperview();
    }
    if let Some(host) = browser.host() {
        host.close_browser(1);
    }
}

/// The app, for the handlers' reports.
static APP: OnceLock<AppHandle> = OnceLock::new();
/// Whether CEF initialized (it runs once per process).
static STARTED: OnceLock<bool> = OnceLock::new();
/// When CEF next wants `do_message_loop_work`, and the pump thread's wake-up.
static PUMP: (Mutex<Option<Instant>>, Condvar) = (Mutex::new(None), Condvar::new());
/// Whether a message loop pass is running (CEF must never re-enter one).
static IN_WORK: AtomicBool = AtomicBool::new(false);
/// Whether the app is inside `sendEvent:` (CEF's `isHandlingSendEvent`).
static HANDLING_SEND_EVENT: AtomicBool = AtomicBool::new(false);
/// The app class's own `sendEvent:` before it was wrapped.
static ORIGINAL_SEND_EVENT: OnceLock<Imp> = OnceLock::new();

/// The slowest CEF pumps when it asks for nothing (Chromium's own fallback rate).
const IDLE_PUMP: Duration = Duration::from_millis(33);

/// Runs `f` on the main thread, where CEF and AppKit live.
fn on_main(app: &AppHandle, f: impl FnOnce() + Send + 'static) -> Result<(), ApiError> {
    app.run_on_main_thread(f).map_err(failed)
}

impl BrowserEngine for Chromium {
    /// Starts CEF the first time, then loads `url` (creating the tab's view over `rect`).
    // shortcut: `device` changes nothing in this beta engine, set CEF's user agent override before it ships.
    fn open(
        &self,
        app: &AppHandle,
        tab: &str,
        profile: &str,
        url: Url,
        rect: Rect,
        _device: Option<Device>,
    ) -> Result<(), ApiError> {
        let (handle, tab) = (app.clone(), tab.to_string());
        let profile = profile.to_string();
        on_main(app, move || {
            if !start(&handle) {
                return;
            }
            match browser_of(&tab) {
                Some(browser) => {
                    if let Some(frame) = browser.main_frame() {
                        frame.load_url(Some(&CefString::from(url.as_str())));
                    }
                    place(&browser, rect);
                }
                None => create(&handle, &tab, &profile, &url, rect),
            }
        })
    }

    /// Nothing yet: see `open`.
    fn device(&self, _: &AppHandle, _: &str, _: Option<Device>) -> Result<(), ApiError> {
        Ok(())
    }

    /// Moves, sizes and shows the view.
    fn bounds(&self, app: &AppHandle, tab: &str, rect: Rect) -> Result<(), ApiError> {
        let tab = tab.to_string();
        on_main(app, move || match browser_of(&tab) {
            Some(browser) => place(&browser, rect),
            None => wait_at(&tab, Some(rect)),
        })
    }

    /// Hides the view (a hidden NSView takes no input, which is what we want here).
    fn hide(&self, app: &AppHandle, tab: &str) -> Result<(), ApiError> {
        let tab = tab.to_string();
        on_main(app, move || {
            wait_at(&tab, None);
            if let Some(view) = browser_of(&tab).as_ref().and_then(view_of) {
                view.setHidden(true);
            }
        })
    }

    /// Back, forward or a reload.
    // shortcut: no developer tools yet (CEF's need a window of their own), add before it ships.
    fn go(&self, app: &AppHandle, tab: &str, action: Action) -> Result<(), ApiError> {
        let tab = tab.to_string();
        on_main(app, move || {
            if let Some(browser) = browser_of(&tab) {
                match action {
                    Action::Back => browser.go_back(),
                    Action::Forward => browser.go_forward(),
                    Action::Reload => browser.reload(),
                    Action::HardReload => browser.reload_ignore_cache(),
                    Action::Devtools => {}
                }
            }
        })
    }

    /// Zooms the page; CEF counts in steps of 1.2.
    fn zoom(&self, app: &AppHandle, tab: &str, factor: f64) -> Result<(), ApiError> {
        let tab = tab.to_string();
        on_main(app, move || {
            if let Some(host) = browser_of(&tab).and_then(|b| b.host()) {
                host.set_zoom_level(factor.log(1.2));
            }
        })
    }

    /// Closes the browser and takes its view out of the window.
    fn close(&self, app: &AppHandle, tab: &str) -> Result<(), ApiError> {
        let tab = tab.to_string();
        on_main(app, move || {
            // One still being created closes when it arrives: its slot is gone.
            if let Some(Slot::Ready(browser)) = BROWSERS.with_borrow_mut(|b| b.remove(&tab)) {
                end(&browser);
            }
        })
    }

    /// The main frame's address.
    // shortcut: sound is not reported in this beta engine, add CEF's audio handler before it ships.
    fn status(&self, app: &AppHandle, tab: &str) -> Option<(Url, bool)> {
        let (tx, rx) = std::sync::mpsc::channel();
        let tab = tab.to_string();
        on_main(app, move || {
            let url = browser_of(&tab)
                .and_then(|b| b.main_frame())
                .map(|f| cef::CefStringUtf16::from(&f.url()).to_string());
            let _ = tx.send(url);
        })
        .ok()?;
        let url = rx.recv_timeout(Duration::from_secs(5)).ok()??;
        Some((Url::parse(&url).ok()?, false))
    }

    /// CEF gives a script's result only through a message to its renderer process.
    // shortcut: not built, so this beta engine never frees a page; needed before it ships.
    fn eval(&self, _: &AppHandle, _: &str, _: &str, _: Answer) -> Result<(), ApiError> {
        Err(failed("the Chromium engine can't answer scripts yet"))
    }

    /// Nothing yet: see `eval`, without which Design Mode has no use for a picture.
    fn picture(&self, _: &AppHandle, _: &str, _: super::design::Picture) -> Result<(), ApiError> {
        Err(failed("the Chromium engine can't take pictures yet"))
    }
}

/// Shuts CEF down on quit, if it started (main thread).
pub fn shutdown() {
    if STARTED.get() == Some(&true) {
        CONTEXTS.take();
        for (_, slot) in BROWSERS.take() {
            if let Slot::Ready(browser) = slot
                && let Some(host) = browser.host()
            {
                host.close_browser(1);
            }
        }
        cef::shutdown();
    }
}

/// Loads the framework, makes the app object CEF-ready and initializes CEF, once.
/// Returns whether CEF is running.
fn start(app: &AppHandle) -> bool {
    *STARTED.get_or_init(|| {
        let _ = APP.set(app.clone());
        let Ok(exe) = std::env::current_exe() else {
            return false;
        };
        // cef-rs's loader panics on a missing framework, so look for it first.
        let framework = exe.parent().map(|d| {
            d.join(
                "../Frameworks/Chromium Embedded Framework.framework/Chromium Embedded Framework",
            )
        });
        if !framework.is_some_and(|f| f.exists()) {
            eprintln!("chromium: no CEF framework beside the app (run `bun run dev:cef`)");
            return false;
        }
        // Kept for the process's life: unloading the framework would pull CEF out from under it.
        let loader = Box::leak(Box::new(cef::library_loader::LibraryLoader::new(
            &exe, false,
        )));
        if !loader.load() {
            eprintln!("chromium: the CEF framework did not load");
            return false;
        }
        let _ = cef::api_hash(cef::sys::CEF_API_VERSION_LAST, 0);
        // SAFETY: on the main thread (`open` runs here through `on_main`), before CEF starts.
        unsafe { make_app_cef_ready() };
        let cache = app
            .path()
            .app_data_dir()
            .map(|d| d.join("browser").join("chromium"))
            .unwrap_or_default();
        let settings = Settings {
            // shortcut: no sandbox in the spike; the release bundle step turns it on.
            no_sandbox: 1,
            external_message_pump: 1,
            root_cache_path: CefString::from(cache.to_string_lossy().as_ref()),
            ..Default::default()
        };
        let args = cef::args::Args::new();
        let mut cef_app = NexumApp::new();
        let ok = cef::initialize(
            Some(args.as_main_args()),
            Some(&settings),
            Some(&mut cef_app),
            std::ptr::null_mut(),
        ) == 1;
        if ok {
            start_pump(app.clone());
        } else {
            eprintln!("chromium: CEF failed to initialize");
        }
        ok
    })
}

/// `profile`'s site data, in memory only and shared by its tabs (main thread).
// shortcut: cookies are not kept in this beta engine, so quitting signs out everywhere; give
// `profiles/` a CEF store before it ships.
fn context(profile: &str) -> Option<RequestContext> {
    CONTEXTS.with_borrow_mut(|all| {
        if !all.contains_key(profile) {
            // No cache path: nothing of it reaches the disk.
            let made =
                request_context_create_context(Some(&RequestContextSettings::default()), None);
            all.insert(profile.to_string(), made?);
        }
        all.get(profile).cloned()
    })
}

/// Creates `tab`'s browser as a child view of the main window's content view over `rect`.
fn create(app: &AppHandle, tab: &str, profile: &str, url: &Url, rect: Rect) {
    let Some(parent) = app.get_window("main").and_then(|w| w.ns_view().ok()) else {
        return;
    };
    let slot = Slot::Creating(Some(rect));
    BROWSERS.with_borrow_mut(|b| b.insert(tab.to_string(), slot));
    let bounds = cef::Rect {
        x: rect.x as i32,
        y: rect.y as i32,
        width: rect.width as i32,
        height: rect.height as i32,
    };
    let info = WindowInfo {
        runtime_style: RuntimeStyle::ALLOY,
        ..Default::default()
    }
    .set_as_child(parent.cast(), &bounds);
    let mut client = NexumClient::new(tab.to_string());
    cef::browser_host_create_browser(
        Some(&info),
        Some(&mut client),
        Some(&CefString::from(url.as_str())),
        Some(&BrowserSettings::default()),
        None,
        context(profile).as_mut(),
    );
}

/// The browser's NSView.
fn view_of(browser: &Browser) -> Option<Retained<NSView>> {
    let handle = browser.host()?.window_handle();
    // SAFETY: CEF's window handle on macOS is its NSView, alive while the browser is.
    unsafe { Retained::retain(handle.cast::<NSView>()) }
}

/// Puts the browser's view over `rect` (CSS pixels from the content view's top-left) and shows it.
fn place(browser: &Browser, rect: Rect) {
    let Some(view) = view_of(browser) else {
        return;
    };
    let Some(parent) = (unsafe { view.superview() }) else {
        return;
    };
    // AppKit's origin is the bottom-left unless the parent is flipped.
    let y = if parent.isFlipped() {
        rect.y
    } else {
        parent.frame().size.height - rect.y - rect.height
    };
    view.setFrame(NSRect::new(
        NSPoint::new(rect.x, y),
        NSSize::new(rect.width, rect.height),
    ));
    view.setHidden(false);
    if let Some(host) = browser.host() {
        host.was_resized();
    }
}

/// Starts the thread that queues `do_message_loop_work` on the main thread when CEF asks.
fn start_pump(app: AppHandle) {
    std::thread::spawn(move || {
        loop {
            let (lock, wake) = &PUMP;
            let mut next = lock.lock().unwrap_or_else(|e| e.into_inner());
            let due = next.unwrap_or_else(|| Instant::now() + IDLE_PUMP);
            let now = Instant::now();
            if due > now {
                next = wake
                    .wait_timeout(next, due - now)
                    .unwrap_or_else(|e| e.into_inner())
                    .0;
                if next.is_some_and(|d| d > Instant::now()) {
                    continue;
                }
            }
            *next = None;
            drop(next);
            let _ = app.run_on_main_thread(|| {
                if !IN_WORK.swap(true, Ordering::SeqCst) {
                    cef::do_message_loop_work();
                    IN_WORK.store(false, Ordering::SeqCst);
                }
            });
        }
    });
}

/// Adds `CefAppProtocol` to tao's NSApplication subclass and wraps its `sendEvent:`
/// so CEF can tell when the app is inside it (`isHandlingSendEvent`).
///
/// # Safety
/// Main thread only, once, before `cef::initialize`.
unsafe fn make_app_cef_ready() {
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let app = NSApplication::sharedApplication(mtm);
    let class: &AnyClass = app.class();
    let class_ptr = class as *const AnyClass as *mut AnyClass;

    /// `-isHandlingSendEvent`.
    unsafe extern "C-unwind" fn is_handling(_this: &AnyObject, _cmd: Sel) -> Bool {
        Bool::new(HANDLING_SEND_EVENT.load(Ordering::SeqCst))
    }
    /// `-setHandlingSendEvent:`.
    unsafe extern "C-unwind" fn set_handling(_this: &AnyObject, _cmd: Sel, on: Bool) {
        HANDLING_SEND_EVENT.store(on.as_bool(), Ordering::SeqCst);
    }
    /// `-sendEvent:`, marked as handling for its duration, then the original.
    unsafe extern "C-unwind" fn send_event(this: &AnyObject, cmd: Sel, event: *mut AnyObject) {
        let was = HANDLING_SEND_EVENT.swap(true, Ordering::SeqCst);
        if let Some(original) = ORIGINAL_SEND_EVENT.get() {
            // SAFETY: the stored IMP is `sendEvent:`'s, with this signature.
            let original: unsafe extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject) =
                unsafe { std::mem::transmute(*original) };
            unsafe { original(this, cmd, event) };
        }
        if !was {
            HANDLING_SEND_EVENT.store(false, Ordering::SeqCst);
        }
    }

    // SAFETY: the class is the live app's; IMPs match the type encodings given.
    unsafe {
        objc2::ffi::class_addMethod(
            class_ptr,
            sel!(isHandlingSendEvent),
            std::mem::transmute::<unsafe extern "C-unwind" fn(&AnyObject, Sel) -> Bool, Imp>(
                is_handling,
            ),
            c"c@:".as_ptr(),
        );
        objc2::ffi::class_addMethod(
            class_ptr,
            sel!(setHandlingSendEvent:),
            std::mem::transmute::<unsafe extern "C-unwind" fn(&AnyObject, Sel, Bool), Imp>(
                set_handling,
            ),
            c"v@:c".as_ptr(),
        );
        for name in [c"CrAppProtocol", c"CrAppControlProtocol", c"CefAppProtocol"] {
            if let Some(protocol) = AnyProtocol::get(name) {
                objc2::ffi::class_addProtocol(class_ptr, protocol);
            }
        }
        let wrapped = std::mem::transmute::<
            unsafe extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject),
            Imp,
        >(send_event);
        let method = objc2::ffi::class_getInstanceMethod(class_ptr, sel!(sendEvent:));
        if method.is_null() {
            return;
        }
        let Some(original) = objc2::ffi::method_getImplementation(method) else {
            return;
        };
        let _ = ORIGINAL_SEND_EVENT.set(original);
        // Added on the class itself when only inherited, so NSApplication's own stays untouched.
        if !objc2::ffi::class_addMethod(class_ptr, sel!(sendEvent:), wrapped, c"v@:@".as_ptr())
            .as_bool()
        {
            objc2::ffi::method_setImplementation(method, wrapped);
        }
    }
}

wrap_app! {
    struct NexumApp;

    impl App {
        fn browser_process_handler(&self) -> Option<BrowserProcessHandler> {
            Some(NexumProcessHandler::new())
        }
    }
}

wrap_browser_process_handler! {
    struct NexumProcessHandler;

    impl BrowserProcessHandler {
        /// CEF wants a message loop pass in `delay_ms` (any thread).
        fn on_schedule_message_pump_work(&self, delay_ms: i64) {
            let (lock, wake) = &PUMP;
            let at = Instant::now() + Duration::from_millis(delay_ms.max(0) as u64);
            let mut next = lock.lock().unwrap_or_else(|e| e.into_inner());
            if next.is_none_or(|n| at < n) {
                *next = Some(at);
            }
            wake.notify_one();
        }
    }
}

wrap_client! {
    struct NexumClient {
        tab: String,
    }

    impl Client {
        fn display_handler(&self) -> Option<DisplayHandler> {
            Some(NexumDisplay::new(self.tab.clone()))
        }

        fn life_span_handler(&self) -> Option<LifeSpanHandler> {
            Some(NexumLifeSpan::new(self.tab.clone()))
        }

        fn request_handler(&self) -> Option<RequestHandler> {
            Some(NexumRequests::new())
        }
    }
}

wrap_display_handler! {
    struct NexumDisplay {
        tab: String,
    }

    impl DisplayHandler {
        /// The main frame's address goes to the address field.
        fn on_address_change(
            &self,
            _browser: Option<&mut Browser>,
            frame: Option<&mut Frame>,
            url: Option<&CefString>,
        ) {
            if frame.is_none_or(|f| f.is_main() == 0) {
                return;
            }
            let (Some(url), Some(app)) = (url, APP.get()) else {
                return;
            };
            if let Ok(url) = Url::parse(&url.to_string()) {
                views::loading(app, &self.tab, &url);
            }
        }

        /// The page's title names the tab.
        fn on_title_change(&self, _browser: Option<&mut Browser>, title: Option<&CefString>) {
            if let (Some(title), Some(app)) = (title, APP.get()) {
                views::titled(app, &self.tab, &title.to_string());
            }
        }
    }
}

wrap_life_span_handler! {
    struct NexumLifeSpan {
        tab: String,
    }

    impl LifeSpanHandler {
        /// Keeps the browser and moves it where the panel wants it.
        fn on_after_created(&self, browser: Option<&mut Browser>) {
            let Some(browser) = browser.map(|b| b.clone()) else {
                return;
            };
            let ready = Slot::Ready(browser.clone());
            // Its tab may have closed while CEF was creating it.
            let place_at = BROWSERS.with_borrow_mut(|b| {
                let slot = b.get_mut(&self.tab)?;
                match std::mem::replace(slot, ready) {
                    Slot::Creating(rect) => Some(rect),
                    Slot::Ready(_) => Some(None),
                }
            });
            match place_at {
                Some(Some(rect)) => place(&browser, rect),
                Some(None) => {
                    if let Some(view) = view_of(&browser) {
                        view.setHidden(true);
                    }
                }
                None => end(&browser),
            }
        }

        /// The view is Nexum's to remove: without this CEF would close the main window.
        fn do_close(&self, _browser: Option<&mut Browser>) -> i32 {
            1
        }

        /// A link that opens a new window opens a tab instead.
        #[allow(clippy::too_many_arguments)]
        fn on_before_popup(
            &self,
            _browser: Option<&mut Browser>,
            _frame: Option<&mut Frame>,
            _popup_id: i32,
            target_url: Option<&CefString>,
            _target_frame_name: Option<&CefString>,
            _target_disposition: cef::WindowOpenDisposition,
            _user_gesture: i32,
            _popup_features: Option<&cef::PopupFeatures>,
            _window_info: Option<&mut WindowInfo>,
            _client: Option<&mut Option<Client>>,
            _settings: Option<&mut BrowserSettings>,
            _extra_info: Option<&mut Option<cef::DictionaryValue>>,
            _no_javascript_access: Option<&mut i32>,
        ) -> i32 {
            let own = APP.get().and_then(app_url);
            if let (Some(app), Some(target)) = (APP.get(), target_url)
                && let Ok(url) = Url::parse(&target.to_string())
                && allowed(&url, own.as_ref())
            {
                views::popup(app, &self.tab, &url);
            }
            // Never a second window.
            1
        }
    }
}

wrap_request_handler! {
    struct NexumRequests;

    impl RequestHandler {
        /// Every navigation, sub-frames too, passes the same check as the System engine's.
        fn on_before_browse(
            &self,
            _browser: Option<&mut Browser>,
            _frame: Option<&mut Frame>,
            request: Option<&mut Request>,
            _user_gesture: i32,
            _is_redirect: i32,
        ) -> i32 {
            let own = APP.get().and_then(app_url);
            let ok = request
                .and_then(|r| Url::parse(&cef::CefStringUtf16::from(&r.url()).to_string()).ok())
                .is_some_and(|u| navigable(&u, own.as_ref()));
            // 1 cancels the navigation.
            i32::from(!ok)
        }
    }
}
