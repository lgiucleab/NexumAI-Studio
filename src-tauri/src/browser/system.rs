//! The System engine: the Browser as a Tauri child webview (label `browser`)
//! of the main window: WKWebView on macOS, WebView2 on Windows, WebKitGTK on Linux.

use super::{
    Action, BrowserEngine, LABEL, LoadTag, Rect, TITLE_EVENT, URL_EVENT, allowed, app_url, failed,
    navigable, report, title_report, user_agent,
};
use crate::commands::ApiError;
use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl};

/// The system webview engine.
pub struct System;

impl BrowserEngine for System {
    /// Navigates the webview, or creates it over `rect` with the checks and reports wired in.
    fn open(&self, app: &AppHandle, url: Url, rect: Rect) -> Result<(), ApiError> {
        if let Some(view) = app.get_webview(LABEL) {
            return view.navigate(url).map_err(failed);
        }
        let window = app
            .get_window("main")
            .ok_or_else(|| failed("no main window"))?;
        let own = app_url(app);
        let (nav, popup, load) = (own.clone(), own, app.clone());
        let mut builder = WebviewBuilder::new(LABEL, WebviewUrl::External(url));
        if let Some(ua) = user_agent(std::env::consts::OS, std::env::consts::ARCH) {
            builder = builder.user_agent(&ua);
        }
        let builder = builder
            // Every navigation, the first included, is checked again.
            .on_navigation(move |u| navigable(u, nav.as_ref()))
            // A link that opens a new window loads here instead.
            .on_new_window(move |u, _| {
                if allowed(&u, popup.as_ref())
                    && let Some(view) = load.get_webview(LABEL)
                {
                    let _ = view.navigate(u);
                }
                NewWindowResponse::Deny
            })
            .on_page_load(|view, payload| {
                if payload.event() != PageLoadEvent::Started {
                    return;
                }
                if let Some(r) = report(payload.url(), &view.state::<LoadTag>()) {
                    let _ = view.emit_to("main", URL_EVENT, r);
                }
            })
            .on_document_title_changed(|view, title| {
                let r = title_report(&title, &view.state::<LoadTag>());
                let _ = view.emit_to("main", TITLE_EVENT, r);
            });
        window
            .add_child(
                builder,
                LogicalPosition::new(rect.x, rect.y),
                LogicalSize::new(rect.width, rect.height),
            )
            .map_err(failed)?;
        Ok(())
    }

    /// Moves, sizes and shows the webview.
    fn bounds(&self, app: &AppHandle, rect: Rect) -> Result<(), ApiError> {
        let Some(view) = app.get_webview(LABEL) else {
            return Ok(());
        };
        view.set_position(LogicalPosition::new(rect.x, rect.y))
            .and_then(|_| view.set_size(LogicalSize::new(rect.width, rect.height)))
            .and_then(|_| view.show())
            .map_err(failed)
    }

    /// Hides the webview.
    fn hide(&self, app: &AppHandle) -> Result<(), ApiError> {
        match app.get_webview(LABEL) {
            Some(view) => view.hide().map_err(failed),
            None => Ok(()),
        }
    }

    /// Back, forward or reload: the only script Nexum runs in the page.
    fn go(&self, app: &AppHandle, action: Action) -> Result<(), ApiError> {
        let Some(view) = app.get_webview(LABEL) else {
            return Ok(());
        };
        match action {
            Action::Back => view.eval("history.back()"),
            Action::Forward => view.eval("history.forward()"),
            Action::Reload => view.reload(),
        }
        .map_err(failed)
    }

    /// Closes the webview.
    fn close(&self, app: &AppHandle) -> Result<(), ApiError> {
        match app.get_webview(LABEL) {
            Some(view) => view.close().map_err(failed),
            None => Ok(()),
        }
    }
}
