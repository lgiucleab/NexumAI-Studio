//! The Chromium engine (spec step 2.22, beta): the Browser as a CEF browser view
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
//!   one browser lives in a thread-local.

use super::{
    Action, BrowserEngine, LoadTag, Rect, TITLE_EVENT, URL_EVENT, allowed, app_url, failed,
    navigable, report, title_report,
};
use crate::commands::ApiError;
use cef::{
    App, Browser, BrowserProcessHandler, BrowserSettings, CefString, Client, DisplayHandler, Frame,
    ImplApp, ImplBrowser, ImplBrowserHost, ImplBrowserProcessHandler, ImplClient,
    ImplDisplayHandler, ImplFrame, ImplLifeSpanHandler, ImplRequest, ImplRequestHandler,
    LifeSpanHandler, Request, RequestHandler, RuntimeStyle, Settings, WindowInfo, WrapApp,
    WrapBrowserProcessHandler, WrapClient, WrapDisplayHandler, WrapLifeSpanHandler,
    WrapRequestHandler, rc::Rc as _, wrap_app, wrap_browser_process_handler, wrap_client,
    wrap_display_handler, wrap_life_span_handler, wrap_request_handler,
};
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, AnyProtocol, Bool, Imp, Sel};
use objc2::{MainThreadMarker, sel};
use objc2_app_kit::{NSApplication, NSView};
use objc2_foundation::{NSPoint, NSRect, NSSize};
use std::cell::RefCell;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, Url};

/// The Chromium engine.
pub struct Chromium;

thread_local! {
    /// The Browser's CEF browser, once created (main thread only).
    static BROWSER: RefCell<Option<Browser>> = const { RefCell::new(None) };
    /// Where the view goes once the browser exists (it is created asynchronously).
    static PENDING_RECT: RefCell<Option<Rect>> = const { RefCell::new(None) };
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
    /// Starts CEF the first time, then loads `url` (creating the view over `rect`).
    fn open(&self, app: &AppHandle, url: Url, rect: Rect) -> Result<(), ApiError> {
        let handle = app.clone();
        on_main(app, move || {
            if !start(&handle) {
                return;
            }
            let existing = BROWSER.with_borrow(|b| b.clone());
            match existing {
                Some(browser) => {
                    if let Some(frame) = browser.main_frame() {
                        frame.load_url(Some(&CefString::from(url.as_str())));
                    }
                    place(&browser, rect);
                }
                None => create(&handle, &url, rect),
            }
        })
    }

    /// Moves, sizes and shows the view.
    fn bounds(&self, app: &AppHandle, rect: Rect) -> Result<(), ApiError> {
        on_main(app, move || match BROWSER.with_borrow(|b| b.clone()) {
            Some(browser) => place(&browser, rect),
            None => PENDING_RECT.set(Some(rect)),
        })
    }

    /// Hides the view (a hidden NSView takes no input, which is what we want here).
    fn hide(&self, app: &AppHandle) -> Result<(), ApiError> {
        on_main(app, || {
            PENDING_RECT.set(None);
            if let Some(view) = BROWSER.with_borrow(|b| b.as_ref().and_then(view_of)) {
                view.setHidden(true);
            }
        })
    }

    /// Back, forward or reload.
    fn go(&self, app: &AppHandle, action: Action) -> Result<(), ApiError> {
        on_main(app, move || {
            if let Some(browser) = BROWSER.with_borrow(|b| b.clone()) {
                match action {
                    Action::Back => browser.go_back(),
                    Action::Forward => browser.go_forward(),
                    Action::Reload => browser.reload(),
                }
            }
        })
    }

    /// Closes the browser and takes its view out of the window.
    fn close(&self, app: &AppHandle) -> Result<(), ApiError> {
        on_main(app, || {
            if let Some(browser) = BROWSER.take() {
                if let Some(view) = view_of(&browser) {
                    view.removeFromSuperview();
                }
                if let Some(host) = browser.host() {
                    host.close_browser(1);
                }
            }
        })
    }
}

/// Shuts CEF down on quit, if it started (main thread).
pub fn shutdown() {
    if STARTED.get() == Some(&true) {
        if let Some(browser) = BROWSER.take()
            && let Some(host) = browser.host()
        {
            host.close_browser(1);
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
            cache_path: CefString::from(cache.join("default").to_string_lossy().as_ref()),
            persist_session_cookies: 1,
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

/// Creates the browser as a child view of the main window's content view over `rect`.
fn create(app: &AppHandle, url: &Url, rect: Rect) {
    let Some(parent) = app.get_window("main").and_then(|w| w.ns_view().ok()) else {
        return;
    };
    PENDING_RECT.set(Some(rect));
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
    let mut client = NexumClient::new();
    cef::browser_host_create_browser(
        Some(&info),
        Some(&mut client),
        Some(&CefString::from(url.as_str())),
        Some(&BrowserSettings::default()),
        None,
        None,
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

/// Emits `event` with `payload` to the main webview.
fn emit<T: serde::Serialize + Clone>(event: &str, payload: T) {
    if let Some(app) = APP.get() {
        let _ = app.emit_to("main", event, payload);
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
    struct NexumClient;

    impl Client {
        fn display_handler(&self) -> Option<DisplayHandler> {
            Some(NexumDisplay::new())
        }

        fn life_span_handler(&self) -> Option<LifeSpanHandler> {
            Some(NexumLifeSpan::new())
        }

        fn request_handler(&self) -> Option<RequestHandler> {
            Some(NexumRequests::new())
        }
    }
}

wrap_display_handler! {
    struct NexumDisplay;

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
            if let Ok(url) = Url::parse(&url.to_string())
                && let Some(r) = report(&url, &app.state::<LoadTag>())
            {
                emit(URL_EVENT, r);
            }
        }

        /// The page's title names the tab.
        fn on_title_change(&self, _browser: Option<&mut Browser>, title: Option<&CefString>) {
            if let (Some(title), Some(app)) = (title, APP.get()) {
                emit(TITLE_EVENT, title_report(&title.to_string(), &app.state::<LoadTag>()));
            }
        }
    }
}

wrap_life_span_handler! {
    struct NexumLifeSpan;

    impl LifeSpanHandler {
        /// Keeps the browser and moves it where the panel wants it.
        fn on_after_created(&self, browser: Option<&mut Browser>) {
            let Some(browser) = browser.map(|b| b.clone()) else {
                return;
            };
            BROWSER.set(Some(browser.clone()));
            match PENDING_RECT.take() {
                Some(rect) => place(&browser, rect),
                None => {
                    if let Some(view) = view_of(&browser) {
                        view.setHidden(true);
                    }
                }
            }
        }

        /// The view is Nexum's to remove: without this CEF would close the main window.
        fn do_close(&self, _browser: Option<&mut Browser>) -> i32 {
            1
        }

        /// A link that opens a new window loads here instead.
        #[allow(clippy::too_many_arguments)]
        fn on_before_popup(
            &self,
            browser: Option<&mut Browser>,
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
            if let (Some(browser), Some(target)) = (browser, target_url)
                && let Ok(url) = Url::parse(&target.to_string())
                && allowed(&url, own.as_ref())
                && let Some(frame) = browser.main_frame()
            {
                frame.load_url(Some(target));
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
