//! Linux: WebKitGTK's downloads, which belong to the web views' shared context.

use super::{ended, progress, start};
use gtk::glib::WeakRef;
use gtk::glib::object::ObjectExt;
use gtk::prelude::Cast;
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::path::Path;
use std::rc::Rc;
use tauri::AppHandle;
use tauri::webview::PlatformWebview;
use webkit2gtk::{
    Download, DownloadExt, PolicyDecisionExt, PolicyDecisionType, ResponsePolicyDecision,
    ResponsePolicyDecisionExt, URIRequestExt, URIResponseExt, WebContext, WebContextExt, WebView,
    WebViewExt,
};

thread_local! {
    /// The open pages' views, to tell whose download it is (main thread only).
    static PAGES: RefCell<Vec<(String, WeakRef<WebView>)>> = const { RefCell::new(Vec::new()) };
    /// The contexts whose downloads are followed.
    static CONTEXTS: RefCell<Vec<WeakRef<WebContext>>> = const { RefCell::new(Vec::new()) };
    /// The downloads being made, by id.
    static RUNNING: RefCell<HashMap<u32, Download>> = RefCell::default();
}

/// The tab whose page made `download`.
fn tab_of(download: &Download) -> Option<String> {
    let view = download.web_view()?;
    PAGES.with_borrow(|pages| {
        pages
            .iter()
            .find(|(_, page)| page.upgrade().as_ref() == Some(&view))
            .map(|(tab, _)| tab.clone())
    })
}

/// Follows `download`, made by one of the pages, from its start to its end.
fn follow(app: &AppHandle, tab: String, download: &Download) {
    let id = Rc::new(Cell::new(0));
    let (of_start, its_id) = (app.clone(), id.clone());
    download.connect_decide_destination(move |download, suggested| {
        let url = download.request().and_then(|r| r.uri());
        let url = url.unwrap_or_default();
        match start(&of_start, &tab, &url, suggested) {
            Some((id, path)) => {
                its_id.set(id);
                RUNNING.with_borrow_mut(|all| all.insert(id, download.clone()));
                download.set_destination(&path.to_string_lossy());
            }
            None => download.cancel(),
        }
        true
    });
    let (of_data, its_id) = (app.clone(), id.clone());
    download.connect_received_data(move |download, _| {
        let total = download.response().map(|r| r.content_length());
        if its_id.get() != 0 {
            progress(
                &of_data,
                its_id.get(),
                download.received_data_length(),
                total,
            );
        }
    });
    // "Failed" comes first, and "finished" after it all the same.
    let whole = Rc::new(Cell::new(true));
    let broken = whole.clone();
    download.connect_failed(move |_, _| broken.set(false));
    let of_end = app.clone();
    download.connect_finished(move |_| {
        if RUNNING
            .with_borrow_mut(|all| all.remove(&id.get()))
            .is_some()
        {
            ended(&of_end, id.get(), whole.get());
        }
    });
}

/// Whether a page's answer is a file to keep: one the site attaches, or one the web view
/// can't show (WebKitGTK would drop it).
fn is_file(answer: &ResponsePolicyDecision) -> bool {
    let attached = answer
        .response()
        .and_then(|r| r.http_headers())
        .and_then(|mut h| h.one("Content-Disposition"))
        .is_some_and(|v| {
            v.trim_start()
                .to_ascii_lowercase()
                .starts_with("attachment")
        });
    attached || !answer.is_mime_type_supported()
}

/// Takes `tab`'s downloads over from WebKitGTK.
pub(in crate::browser) fn hook(app: &AppHandle, tab: &str, view: &PlatformWebview) {
    let view = view.inner();
    view.connect_decide_policy(|_, decision, kind| {
        let answer = decision.dynamic_cast_ref::<ResponsePolicyDecision>();
        let file = kind == PolicyDecisionType::Response && answer.is_some_and(is_file);
        if file {
            decision.download();
        }
        file
    });
    PAGES.with_borrow_mut(|pages| {
        pages.retain(|(_, page)| page.upgrade().is_some());
        pages.push((tab.to_string(), view.downgrade()));
    });
    let Some(context) = WebViewExt::context(&view) else {
        return;
    };
    let known = CONTEXTS.with_borrow_mut(|all| {
        let known = all.iter().any(|c| c.upgrade().as_ref() == Some(&context));
        if !known {
            all.push(context.downgrade());
        }
        known
    });
    if known {
        return;
    }
    let app = app.clone();
    context.connect_download_started(move |_, download| {
        if let Some(tab) = tab_of(download) {
            follow(&app, tab, download);
        }
    });
}

/// Stops download `id`.
pub(super) fn cancel(id: u32) {
    let download = RUNNING.with_borrow_mut(|all| all.remove(&id));
    if let Some(download) = download {
        download.cancel();
    }
}

/// Linux has no such mark.
pub(super) fn mark(_file: &Path) {}
