//! The System engine: each page as a Tauri child webview (label `browser-<tab>`)
//! of the main window: WKWebView on macOS, WebView2 on Windows, WebKitGTK on Linux.

use super::{
    Action, Answer, BrowserEngine, Device, Rect, allowed, app_url, design::Picture, downloads,
    failed, introduction, label, logins, native, navigable, profiles, views,
};
use crate::commands::ApiError;
use std::time::Duration;
use tauri::webview::{NewWindowResponse, PageLoadEvent, Webview, WebviewBuilder};
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl};

/// The system webview engine.
pub struct System;

/// `tab`'s webview, if it is open.
fn view(app: &AppHandle, tab: &str) -> Option<Webview> {
    app.get_webview(&label(tab))
}

impl BrowserEngine for System {
    /// Navigates the tab's webview, or creates it over `rect` with the checks and reports wired in.
    fn open(
        &self,
        app: &AppHandle,
        tab: &str,
        profile: &str,
        url: Url,
        rect: Rect,
        device: Option<Device>,
    ) -> Result<(), ApiError> {
        if let Some(view) = view(app, tab) {
            return view.navigate(url).map_err(failed);
        }
        let window = app
            .get_window("main")
            .ok_or_else(|| failed("no main window"))?;
        let own = app_url(app);
        let (nav, popup, opener) = (own.clone(), own, app.clone());
        let (leaving, of_nav) = (app.clone(), tab.to_string());
        let (of_popup, of_load, of_title) = (tab.to_string(), tab.to_string(), tab.to_string());
        let mut builder = WebviewBuilder::new(label(tab), WebviewUrl::External(url));
        if let Some(ua) = introduction(device) {
            builder = builder.user_agent(&ua);
        }
        let builder = builder
            // Every navigation, the first included, is checked again. It is also the last moment
            // to ask the page what the user sent: "started" comes when it is gone.
            .on_navigation(move |u| {
                logins::look(&leaving, &of_nav);
                navigable(u, nav.as_ref())
            })
            // A link that opens a new window opens a tab instead.
            .on_new_window(move |u, _| {
                if allowed(&u, popup.as_ref()) {
                    views::popup(&opener, &of_popup, &u);
                }
                NewWindowResponse::Deny
            })
            .on_page_load(move |view, payload| {
                let (app, url) = (view.app_handle(), payload.url());
                match payload.event() {
                    PageLoadEvent::Started => {
                        logins::started(app, &of_load);
                        views::loading(app, &of_load, url);
                    }
                    PageLoadEvent::Finished => logins::finished(app, &of_load, url),
                }
            })
            .on_document_title_changed(move |view, title| {
                views::titled(view.app_handle(), &of_title, &title);
            });
        // wry makes WebKit's downloads only for whoever handles them; `downloads` then takes over.
        #[cfg(target_os = "macos")]
        let builder = builder.on_download(|_, _| false);
        let builder = profiles::attach(app, profile, builder)?;
        let view = window
            .add_child(
                builder,
                LogicalPosition::new(rect.x, rect.y),
                LogicalSize::new(rect.width, rect.height),
            )
            .map_err(failed)?;
        let (app, tab) = (app.clone(), tab.to_string());
        view.with_webview(move |v| {
            native::hook(&app, &tab, &v);
            downloads::hook(&app, &tab, &v);
        })
        .map_err(failed)
    }

    /// Changes what the webview says it is, and loads the page again so the site can answer to it.
    fn device(&self, app: &AppHandle, tab: &str, device: Option<Device>) -> Result<(), ApiError> {
        let Some(view) = view(app, tab) else {
            return Ok(());
        };
        view.with_webview(move |v| native::introduce(&v, introduction(device).as_deref()))
            .and_then(|_| view.reload())
            .map_err(failed)
    }

    /// Moves, sizes and shows the webview.
    fn bounds(&self, app: &AppHandle, tab: &str, rect: Rect) -> Result<(), ApiError> {
        let Some(view) = view(app, tab) else {
            return Ok(());
        };
        view.set_position(LogicalPosition::new(rect.x, rect.y))
            .and_then(|_| view.set_size(LogicalSize::new(rect.width, rect.height)))
            .and_then(|_| view.show())
            .map_err(failed)
    }

    /// Hides the webview.
    fn hide(&self, app: &AppHandle, tab: &str) -> Result<(), ApiError> {
        view(app, tab).map_or(Ok(()), |v| v.hide().map_err(failed))
    }

    /// Back, forward, a reload, or the developer tools.
    fn go(&self, app: &AppHandle, tab: &str, action: Action) -> Result<(), ApiError> {
        let Some(view) = view(app, tab) else {
            return Ok(());
        };
        match action {
            Action::Back => view.eval("history.back()"),
            Action::Forward => view.eval("history.forward()"),
            Action::Reload => view.reload(),
            Action::HardReload => view.with_webview(|v| native::hard_reload(&v)),
            Action::Devtools => view.with_webview(|v| native::devtools(&v)),
        }
        .map_err(failed)
    }

    /// Zooms the webview.
    fn zoom(&self, app: &AppHandle, tab: &str, factor: f64) -> Result<(), ApiError> {
        view(app, tab).map_or(Ok(()), |v| v.set_zoom(factor).map_err(failed))
    }

    /// Closes the webview.
    fn close(&self, app: &AppHandle, tab: &str) -> Result<(), ApiError> {
        view(app, tab).map_or(Ok(()), |v| v.close().map_err(failed))
    }

    /// The webview's address (a script may have changed it) and sound.
    fn status(&self, app: &AppHandle, tab: &str) -> Option<(Url, bool)> {
        let view = view(app, tab)?;
        let (tx, rx) = std::sync::mpsc::channel();
        view.with_webview(move |v| {
            let _ = tx.send(native::audible(&v));
        })
        .ok()?;
        // Bounded: the app may be quitting, and then the main thread never answers.
        let audible = rx.recv_timeout(Duration::from_secs(5)).ok()?;
        Some((view.url().ok()?, audible))
    }

    /// Runs `js` in the page; `answer` gets its result as JSON.
    fn eval(&self, app: &AppHandle, tab: &str, js: &str, answer: Answer) -> Result<(), ApiError> {
        let view = view(app, tab).ok_or_else(|| failed("the page is not open"))?;
        view.eval_with_callback(js, answer).map_err(failed)
    }

    /// Has the webview draw what it shows.
    fn picture(&self, app: &AppHandle, tab: &str, made: Picture) -> Result<(), ApiError> {
        let view = view(app, tab).ok_or_else(|| failed("the page is not open"))?;
        view.with_webview(move |v| native::picture(&v, made))
            .map_err(failed)
    }
}
