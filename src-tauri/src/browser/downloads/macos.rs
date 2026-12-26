//! macOS: WKDownload. wry decides what is a download; from there Nexum's own delegate takes
//! over, because wry's can neither say how far one is nor cancel it.

use super::{ended, progress, start};
use crate::browser::native::tab_of;
use block2::Block;
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, Imp, NSObject, Sel};
use objc2::{DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send, sel};
use objc2_app_kit::NSView;
use objc2_foundation::NSString;
use std::cell::{Cell, RefCell};
use std::path::Path;
use std::sync::OnceLock;
use std::time::Duration;
use tauri::AppHandle;
use tauri::webview::PlatformWebview;

/// The app, for the callbacks WebKit makes without any context.
static APP: OnceLock<AppHandle> = OnceLock::new();
/// How often a download is asked how far it is.
const POLL: Duration = Duration::from_millis(300);

/// A download WebKit is making, with the delegate it only holds weakly.
struct Running {
    download: Retained<AnyObject>,
    delegate: Retained<Delegate>,
}

thread_local! {
    /// The downloads being made (main thread only).
    static RUNNING: RefCell<Vec<Running>> = const { RefCell::new(Vec::new()) };
}

/// What one download's delegate knows: its tab, and its id once it has one.
struct About {
    tab: String,
    id: Cell<u32>,
}

define_class!(
    /// Follows one download.
    // SAFETY: NSObject has no rules for its subclasses, and this one has no `Drop`.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = About]
    struct Delegate;

    // The methods of WKDownloadDelegate, with the signatures it declares.
    impl Delegate {
        /// WebKit asks where to write; no address cancels the download.
        #[unsafe(method(download:decideDestinationUsingResponse:suggestedFilename:completionHandler:))]
        fn decide(
            &self,
            download: &AnyObject,
            _response: &AnyObject,
            suggested: &NSString,
            answer: &Block<dyn Fn(*mut AnyObject)>,
        ) {
            let about = self.ivars();
            let started = APP.get().and_then(|app| {
                let (id, path) = start(app, &about.tab, &address(download), &suggested.to_string())?;
                about.id.set(id);
                follow(app.clone(), id);
                Some(path)
            });
            let Some(path) = started else {
                forget(self);
                return answer.call((std::ptr::null_mut(),));
            };
            let path = NSString::from_str(&path.to_string_lossy());
            // SAFETY: a public NSURL constructor that takes a path and never fails.
            let url: Retained<AnyObject> =
                unsafe { msg_send![objc2::class!(NSURL), fileURLWithPath: &*path, isDirectory: false] };
            answer.call((Retained::as_ptr(&url).cast_mut(),));
        }

        /// The file is whole.
        #[unsafe(method(downloadDidFinish:))]
        fn finished(&self, _download: &AnyObject) {
            self.end(true);
        }

        /// It stopped before that.
        #[unsafe(method(download:didFailWithError:resumeData:))]
        fn failed(&self, _download: &AnyObject, _error: &AnyObject, _resume: Option<&AnyObject>) {
            self.end(false);
        }
    }
);

impl Delegate {
    /// Reports the end of the download.
    fn end(&self, whole: bool) {
        forget(self);
        if let (Some(app), id @ 1..) = (APP.get(), self.ivars().id.get()) {
            ended(app, id, whole);
        }
    }
}

/// Lets go of `delegate`'s download.
fn forget(delegate: &Delegate) {
    RUNNING.with_borrow_mut(|all| all.retain(|r| !std::ptr::eq(&*r.delegate, delegate)));
}

/// The address `download` loads.
fn address(download: &AnyObject) -> String {
    // SAFETY: public properties; the request, its address and its text may each be missing.
    unsafe {
        let request: Option<Retained<AnyObject>> = msg_send![download, originalRequest];
        let url: Option<Retained<AnyObject>> = request.and_then(|r| msg_send![&r, URL]);
        let text: Option<Retained<NSString>> = url.and_then(|u| msg_send![&u, absoluteString]);
        text.map(|t| t.to_string()).unwrap_or_default()
    }
}

/// How many bytes download `id` has and will have (negative: unknown); none once it ended.
fn far(id: u32) -> Option<(i64, i64)> {
    RUNNING.with_borrow(|all| {
        let running = all.iter().find(|r| r.delegate.ivars().id.get() == id)?;
        // SAFETY: WKDownload reports its progress as an NSProgress, whose counts are int64.
        unsafe {
            let progress: Option<Retained<AnyObject>> = msg_send![&running.download, progress];
            let progress = progress?;
            Some((
                msg_send![&progress, completedUnitCount],
                msg_send![&progress, totalUnitCount],
            ))
        }
    })
}

/// Reports how far download `id` is until it ends.
fn follow(app: AppHandle, id: u32) {
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(POLL);
            let (tx, rx) = std::sync::mpsc::channel();
            let asked = app.run_on_main_thread(move || {
                let _ = tx.send(far(id));
            });
            // Bounded: the app may be quitting, and then the main thread never answers.
            let Some((received, total)) = asked
                .ok()
                .and_then(|()| rx.recv_timeout(Duration::from_secs(5)).ok().flatten())
            else {
                return;
            };
            let received = received.max(0).unsigned_abs();
            progress(&app, id, received, u64::try_from(total).ok());
        }
    });
}

/// WebKit's call when a page's link or answer becomes `download`: Nexum follows it from here.
extern "C-unwind" fn became(
    _delegate: &AnyObject,
    _cmd: Sel,
    view: &NSView,
    _cause: &AnyObject,
    download: &AnyObject,
) {
    let Some((mtm, tab)) = MainThreadMarker::new().zip(tab_of(view)) else {
        return;
    };
    let about = About {
        tab,
        id: Cell::new(0),
    };
    let delegate = Delegate::alloc(mtm).set_ivars(about);
    // SAFETY: NSObject's `init`; then WKDownload's weak delegate, kept alive in `RUNNING`.
    let running = unsafe {
        let delegate: Retained<Delegate> = msg_send![super(delegate), init];
        let _: () = msg_send![download, setDelegate: &*delegate];
        let Some(download) = Retained::retain(std::ptr::from_ref(download).cast_mut()) else {
            return;
        };
        Running { download, delegate }
    };
    RUNNING.with_borrow_mut(|all| all.push(running));
}

/// Takes the pages' downloads over from wry (the first page does it for all).
pub(in crate::browser) fn hook(app: &AppHandle, _tab: &str, view: &PlatformWebview) {
    if APP.set(app.clone()).is_err() {
        return;
    }
    type Became = extern "C-unwind" fn(&AnyObject, Sel, &NSView, &AnyObject, &AnyObject);
    // SAFETY: the live WKWebView, on the main thread. Both methods take three objects and
    // return nothing, as the type string says; wry's class has them already.
    unsafe {
        let view = &*view.inner().cast::<AnyObject>();
        let delegate: Option<Retained<AnyObject>> = msg_send![view, navigationDelegate];
        let Some(delegate) = delegate else { return };
        let class: *const AnyClass = delegate.class();
        let imp: Imp = std::mem::transmute(became as Became);
        for sel in [
            sel!(webView:navigationAction:didBecomeDownload:),
            sel!(webView:navigationResponse:didBecomeDownload:),
        ] {
            objc2::ffi::class_replaceMethod(class.cast_mut(), sel, imp, c"v@:@@@".as_ptr());
        }
    }
}

/// Stops download `id`.
pub(super) fn cancel(id: u32) {
    let running = RUNNING.with_borrow_mut(|all| {
        let at = all.iter().position(|r| r.delegate.ivars().id.get() == id)?;
        Some(all.swap_remove(at))
    });
    if let Some(running) = running {
        let none: Option<&Block<dyn Fn(*mut AnyObject)>> = None;
        // SAFETY: a public WKDownload method whose block may be missing.
        let _: () = unsafe { msg_send![&running.download, cancel: none] };
    }
}

/// Marks a file as coming from the internet, so macOS checks it before it first opens.
pub(super) fn mark(file: &Path) {
    use std::os::unix::ffi::OsStrExt;
    let Ok(path) = std::ffi::CString::new(file.as_os_str().as_bytes()) else {
        return;
    };
    let now = chrono::Utc::now().timestamp();
    let value = format!("0081;{now:08x};NexumAI Studio;");
    // SAFETY: both names end in NUL, and the value's length is its own.
    unsafe {
        libc::setxattr(
            path.as_ptr(),
            c"com.apple.quarantine".as_ptr(),
            value.as_ptr().cast(),
            value.len(),
            0,
            0,
        );
    }
}
