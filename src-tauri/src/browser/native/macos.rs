//! macOS: WKWebView. Sound, the inspector and the link under the pointer go through
//! properties WebKit does not publish; each is asked for before it is used, so a system
//! without one only loses that feature.

use super::{Mods, PlatformWebview, shortcut};
use crate::browser::design::Picture;
use crate::browser::views;
use block2::RcBlock;
use objc2::rc::{Retained, Weak};
use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
use objc2::{MainThreadMarker, msg_send, sel};
use objc2_app_kit::{NSEvent, NSEventMask, NSEventModifierFlags, NSEventType, NSView};
use objc2_foundation::{NSString, ns_string};
use std::cell::RefCell;
use std::ptr::NonNull;
use std::sync::OnceLock;
use tauri::AppHandle;

/// The app, for the callbacks AppKit and WebKit make without any context.
static APP: OnceLock<AppHandle> = OnceLock::new();

thread_local! {
    /// The open pages' views (main thread only): whose page has the keyboard or the pointer.
    static PAGES: RefCell<Vec<(String, Weak<NSView>)>> = const { RefCell::new(Vec::new()) };
}

/// The live WKWebView behind `view`.
fn object(view: &PlatformWebview) -> &AnyObject {
    // SAFETY: Tauri hands out the live WKWebView, on the main thread, for this call.
    unsafe { &*view.inner().cast::<AnyObject>() }
}

/// Whether `object` answers `sel`.
fn answers(object: &AnyObject, sel: Sel) -> bool {
    // SAFETY: every Objective-C object has `respondsToSelector:`.
    unsafe { msg_send![object, respondsToSelector: sel] }
}

/// Whether the page plays sound.
pub(in crate::browser) fn audible(view: &PlatformWebview) -> bool {
    let view = object(view);
    // SAFETY: the property is a BOOL, asked for only when it is there.
    answers(view, sel!(_isPlayingAudio)) && unsafe { msg_send![view, _isPlayingAudio] }
}

/// Loads the page again, checking everything with the server.
pub(in crate::browser) fn hard_reload(view: &PlatformWebview) {
    // SAFETY: a public WKWebView method, on the main thread.
    let _: Option<Retained<AnyObject>> = unsafe { msg_send![object(view), reloadFromOrigin] };
}

/// Has the page's browser introduce itself as `agent` from the next load on.
pub(in crate::browser) fn introduce(view: &PlatformWebview, agent: Option<&str>) {
    let agent = agent.map(NSString::from_str);
    // SAFETY: a public WKWebView property, an optional string, on the main thread.
    let _: () = unsafe { msg_send![object(view), setCustomUserAgent: agent.as_deref()] };
}

/// Opens the inspector, in its own window: docked, it would fight Nexum for the page's place.
pub(in crate::browser) fn devtools(view: &PlatformWebview) {
    let view = object(view);
    if !answers(view, sel!(_inspector)) {
        return;
    }
    // SAFETY: what wry's own `open_devtools` does, which release builds leave out; `detach`
    // is asked for only when it is there.
    unsafe {
        let config: Retained<AnyObject> = msg_send![view, configuration];
        let preferences: Retained<AnyObject> = msg_send![&config, preferences];
        let on: Retained<AnyObject> = msg_send![objc2::class!(NSNumber), numberWithBool: true];
        let _: () =
            msg_send![&preferences, setValue: &*on, forKey: ns_string!("developerExtrasEnabled")];
        let inspector: Option<Retained<AnyObject>> = msg_send![view, _inspector];
        if let Some(inspector) = inspector {
            let _: () = msg_send![&inspector, show];
            if answers(&inspector, sel!(detach)) {
                let _: () = msg_send![&inspector, detach];
            }
        }
    }
}

/// Hands `made` a PNG of the visible part of the page.
pub(in crate::browser) fn picture(view: &PlatformWebview, made: Picture) {
    let done = RcBlock::new(move |image: *mut AnyObject, _error: *mut AnyObject| {
        // SAFETY: WebKit passes a live NSImage or null, on the main thread.
        made(unsafe { image.as_ref() }.and_then(png));
    });
    let config: Option<&AnyObject> = None;
    // SAFETY: a public WKWebView method; it keeps the block until it has called it.
    let _: () = unsafe {
        msg_send![object(view), takeSnapshotWithConfiguration: config, completionHandler: &*done]
    };
}

/// An NSImage's pixels as PNG bytes.
fn png(image: &AnyObject) -> Option<Vec<u8>> {
    /// `NSBitmapImageFileTypePNG`.
    const PNG: usize = 4;
    // SAFETY: public AppKit calls with the types they take; `bytes` stays valid while `data`
    // lives, and is copied before it goes.
    unsafe {
        let tiff: Option<Retained<AnyObject>> = msg_send![image, TIFFRepresentation];
        let bitmap: Option<Retained<AnyObject>> =
            msg_send![objc2::class!(NSBitmapImageRep), imageRepWithData: &*tiff?];
        let none: Retained<AnyObject> = msg_send![objc2::class!(NSDictionary), dictionary];
        let data: Option<Retained<AnyObject>> =
            msg_send![&*bitmap?, representationUsingType: PNG, properties: &*none];
        let data = data?;
        let len: usize = msg_send![&data, length];
        let bytes: *const std::ffi::c_void = msg_send![&data, bytes];
        (!bytes.is_null()).then(|| std::slice::from_raw_parts(bytes.cast::<u8>(), len).to_vec())
    }
}

/// Reports `tab`'s keys, clicks and hovered links from now on.
pub(in crate::browser) fn hook(app: &AppHandle, tab: &str, view: &PlatformWebview) {
    let first = APP.set(app.clone()).is_ok();
    // SAFETY: a WKWebView is an NSView, alive now; the weak reference outlives it safely.
    let page = unsafe { Weak::new(&*view.inner().cast::<NSView>()) };
    PAGES.with_borrow_mut(|pages| {
        pages.retain(|(_, v)| v.load().is_some());
        pages.push((tab.to_string(), page));
    });
    if first {
        watch_input();
    }
    watch_links(object(view));
}

/// The tab whose page is, or holds, `view`.
pub(in crate::browser) fn tab_of(view: &NSView) -> Option<String> {
    PAGES.with_borrow(|pages| {
        pages.iter().find_map(|(tab, page)| {
            let page = page.load()?;
            view.isDescendantOf(&page).then(|| tab.clone())
        })
    })
}

/// Looks at every key and click of the app before it is delivered (once, for all pages).
fn watch_input() {
    let look = RcBlock::new(|event: NonNull<NSEvent>| -> *mut NSEvent {
        // SAFETY: AppKit passes a live event, on the main thread.
        let taken = unsafe { taken(event.as_ref()) };
        if taken {
            std::ptr::null_mut()
        } else {
            event.as_ptr()
        }
    });
    let mask = NSEventMask::KeyDown | NSEventMask::LeftMouseDown;
    // SAFETY: the block returns the event it was given, or null. The monitor stays for good.
    let monitor = unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(mask, &look) };
    std::mem::forget(monitor);
}

/// Reports what `event` does to a page; true when it is Nexum's key and the page must not get it.
fn taken(event: &NSEvent) -> bool {
    let Some((app, window)) = APP
        .get()
        .zip(MainThreadMarker::new().and_then(|mtm| event.window(mtm)))
    else {
        return false;
    };
    if event.r#type() == NSEventType::LeftMouseDown {
        let under = window
            .contentView()
            .and_then(|v| v.hitTest(event.locationInWindow()));
        if let Some(tab) = under.and_then(|v| tab_of(&v)) {
            views::focused(app, &tab);
        }
        return false;
    }
    let flags = event.modifierFlags();
    let mods = Mods {
        primary: flags.contains(NSEventModifierFlags::Command),
        shift: flags.contains(NSEventModifierFlags::Shift),
        alt: flags.contains(NSEventModifierFlags::Option),
    };
    let key = event
        .charactersIgnoringModifiers()
        .and_then(|c| c.to_string().chars().next())
        .filter(|_| !flags.contains(NSEventModifierFlags::Control))
        .and_then(|c| shortcut(c, mods, true));
    let tab = window
        .firstResponder()
        .and_then(|r| r.downcast::<NSView>().ok())
        .and_then(|v| tab_of(&v));
    match (key, tab) {
        (Some(key), Some(tab)) => {
            views::key(app, &tab, key);
            true
        }
        _ => false,
    }
}

/// WebKit's call when the pointer moves over something: tells the main webview about links.
extern "C-unwind" fn moved(
    _delegate: &AnyObject,
    _cmd: Sel,
    view: &NSView,
    hit: Option<&AnyObject>,
    _flags: usize,
    _info: *mut AnyObject,
) {
    let link = hit
        .filter(|h| answers(h, sel!(absoluteLinkURL)))
        .and_then(|h| {
            // SAFETY: an optional NSURL, and its address as an optional NSString.
            unsafe {
                let url: Option<Retained<AnyObject>> = msg_send![h, absoluteLinkURL];
                let text: Option<Retained<NSString>> = msg_send![&url?, absoluteString];
                Some(text?.to_string())
            }
        });
    if let (Some(app), Some(tab)) = (APP.get(), tab_of(view)) {
        views::link(app, &tab, link.as_deref().unwrap_or(""));
    }
}

/// Teaches wry's UI delegate to be told about the element under the pointer.
fn watch_links(view: &AnyObject) {
    let sel = sel!(_webView:mouseDidMoveOverElement:withFlags:userInfo:);
    // SAFETY: the method has the signature its type string names (an object, two objects, an
    // NSUInteger, an object); adding it twice does nothing. WebKit looks up what a delegate
    // answers when it is set, so the same one, which wry keeps alive, is set again.
    unsafe {
        let delegate: Option<Retained<AnyObject>> = msg_send![view, UIDelegate];
        let Some(delegate) = delegate else { return };
        let imp: Imp = std::mem::transmute(
            moved
                as extern "C-unwind" fn(
                    &AnyObject,
                    Sel,
                    &NSView,
                    Option<&AnyObject>,
                    usize,
                    *mut AnyObject,
                ),
        );
        let class: *const AnyClass = delegate.class();
        objc2::ffi::class_addMethod(class.cast_mut(), sel, imp, c"v@:@@Q@".as_ptr());
        let none: Option<&AnyObject> = None;
        let _: () = msg_send![view, setUIDelegate: none];
        let _: () = msg_send![view, setUIDelegate: &*delegate];
    }
}
