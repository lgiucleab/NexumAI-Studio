//! Windows: WebView2's download operations, without its own window for them. WebView2 marks
//! the files as coming from the internet itself.

use super::{ended, progress, start};
use std::cell::RefCell;
use std::collections::HashMap;
use std::path::Path;
use tauri::AppHandle;
use tauri::webview::PlatformWebview;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_DOWNLOAD_STATE, COREWEBVIEW2_DOWNLOAD_STATE_COMPLETED,
    COREWEBVIEW2_DOWNLOAD_STATE_IN_PROGRESS, ICoreWebView2_4, ICoreWebView2DownloadOperation,
};
use webview2_com::{
    BytesReceivedChangedEventHandler, DownloadStartingEventHandler, StateChangedEventHandler,
    take_pwstr,
};
use windows_core::{HSTRING, Interface, PWSTR, Result};

thread_local! {
    /// The downloads being made, by id (main thread only).
    static RUNNING: RefCell<HashMap<u32, ICoreWebView2DownloadOperation>> = RefCell::default();
}

/// Reports `operation`'s progress and end as download `id`'s.
fn follow(app: &AppHandle, id: u32, operation: &ICoreWebView2DownloadOperation) -> Result<()> {
    let of_bytes = app.clone();
    let bytes = BytesReceivedChangedEventHandler::create(Box::new(move |operation, _| {
        if let Some(operation) = operation {
            let (mut received, mut total) = (0, 0);
            // SAFETY: a live operation; the results outlive the calls.
            unsafe {
                operation.BytesReceived(&mut received)?;
                operation.TotalBytesToReceive(&mut total)?;
            }
            let received = u64::try_from(received).unwrap_or(0);
            progress(&of_bytes, id, received, u64::try_from(total).ok());
        }
        Ok(())
    }));
    let of_state = app.clone();
    let state = StateChangedEventHandler::create(Box::new(move |operation, _| {
        if let Some(operation) = operation {
            let mut state = COREWEBVIEW2_DOWNLOAD_STATE::default();
            // SAFETY: as above.
            unsafe { operation.State(&mut state)? };
            if state != COREWEBVIEW2_DOWNLOAD_STATE_IN_PROGRESS {
                RUNNING.with_borrow_mut(|all| all.remove(&id));
                ended(
                    &of_state,
                    id,
                    state == COREWEBVIEW2_DOWNLOAD_STATE_COMPLETED,
                );
            }
        }
        Ok(())
    }));
    let mut token = 0;
    // SAFETY: a live operation; the handlers live as long as it does.
    unsafe {
        operation.add_BytesReceivedChanged(&bytes, &mut token)?;
        operation.add_StateChanged(&state, &mut token)
    }
}

/// Takes `tab`'s downloads over from WebView2.
pub(in crate::browser) fn hook(app: &AppHandle, tab: &str, view: &PlatformWebview) {
    let (app, tab) = (app.clone(), tab.to_string());
    let starting = DownloadStartingEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else { return Ok(()) };
        // SAFETY: WebView2 passes live arguments; `take_pwstr` frees the strings it allocates.
        unsafe {
            args.SetHandled(true)?;
            let operation = args.DownloadOperation()?;
            let (mut url, mut path) = (PWSTR::null(), PWSTR::null());
            operation.Uri(&mut url)?;
            args.ResultFilePath(&mut path)?;
            let (url, path) = (take_pwstr(url), take_pwstr(path));
            let Some((id, file)) = start(&app, &tab, &url, &path) else {
                return args.SetCancel(true);
            };
            args.SetResultFilePath(&HSTRING::from(&*file.to_string_lossy()))?;
            follow(&app, id, &operation)?;
            RUNNING.with_borrow_mut(|all| all.insert(id, operation));
        }
        Ok(())
    }));
    let mut token = 0;
    // SAFETY: Tauri hands out the live controller, on the thread that owns it.
    let _ = unsafe {
        view.controller()
            .CoreWebView2()
            .and_then(|v| v.cast::<ICoreWebView2_4>())
            .and_then(|v| v.add_DownloadStarting(&starting, &mut token))
    };
}

/// Stops download `id`.
pub(super) fn cancel(id: u32) {
    if let Some(operation) = RUNNING.with_borrow_mut(|all| all.remove(&id)) {
        // SAFETY: a live operation, on the thread that owns it.
        let _ = unsafe { operation.Cancel() };
    }
}

/// Nothing to add: see the top of the file.
pub(super) fn mark(_file: &Path) {}
