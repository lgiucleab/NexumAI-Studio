//! Dictation (Phase 4 §6.2.14): speech is turned into text on this computer by an open model run
//! with sherpa-onnx. The models are listed in `catalog`, fetched only when the user asks
//! (`download`), and no audio ever leaves the device.

pub mod catalog;
pub mod commands;
pub mod download;
pub mod recognize;

use crate::commands::ApiError;
use catalog::Model;
use std::path::{Path, PathBuf};
use tauri::webview::{PermissionKind, PermissionResponse};

/// Why dictation could not go on.
#[derive(Debug, thiserror::Error)]
pub enum SpeechError {
    /// The model's files could not be fetched.
    #[error("speech model download failed: {0}")]
    Download(String),
    /// A fetched file is not the one the catalog names.
    #[error("speech model file is not the expected one: {0}")]
    Corrupt(&'static str),
    /// No such model, or its files are not all here.
    #[error("speech model is not downloaded")]
    NotDownloaded,
    /// The model could not be loaded or gave no answer.
    #[error("speech recognition failed: {0}")]
    Failed(String),
    /// The disk refused.
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

impl From<SpeechError> for ApiError {
    fn from(e: SpeechError) -> Self {
        let code = match e {
            SpeechError::Download(_) => "speech.download",
            SpeechError::Corrupt(_) => "speech.corrupt",
            SpeechError::NotDownloaded => "speech.not_downloaded",
            SpeechError::Failed(_) => "speech.failed",
            SpeechError::Io(_) => "storage.io",
        };
        Self::new(code, e)
    }
}

/// The answer to a page asking for a device: Nexum's own window may use the microphone (the system
/// still asks the user the first time), everything else is asked about as the web view does.
/// An MCP App's sealed frame shares that window, but is never let ask (it has no `allow`).
pub fn permission(label: &str, kind: &PermissionKind) -> PermissionResponse {
    if crate::windows::is_app(label) && matches!(kind, PermissionKind::Microphone) {
        PermissionResponse::Allow
    } else {
        PermissionResponse::Default
    }
}

/// WebKitGTK leaves recording off until told; the other web views have it on.
#[cfg(target_os = "linux")]
pub fn enable_microphone(app: &tauri::AppHandle) {
    use tauri::Manager;
    use webkit2gtk::{SettingsExt, WebViewExt};
    if let Some(view) = app.get_webview("main") {
        let _ = view.with_webview(|w| {
            if let Some(settings) = w.inner().settings() {
                settings.set_enable_media_stream(true);
            }
        });
    }
}

/// The folder the models are kept in.
pub fn root(data_dir: &Path) -> PathBuf {
    data_dir.join("speech")
}

/// Whether every file of `model` is in its folder under `root`, whole.
pub fn is_downloaded(root: &Path, model: &Model) -> bool {
    let dir = root.join(model.id);
    model
        .files
        .iter()
        .all(|f| std::fs::metadata(dir.join(f.name)).is_ok_and(|m| m.len() == f.bytes))
}

/// Deletes a model's files, and what a stopped download left.
pub fn delete(root: &Path, model: &Model) -> std::io::Result<()> {
    for dir in [root.join(model.id), download::partial(root, model)] {
        match std::fs::remove_dir_all(dir) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e),
            _ => {}
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Only Nexum's own window gets the microphone without a question, and nothing else.
    #[test]
    fn only_the_main_window_gets_the_microphone() {
        let allowed = |label, kind| matches!(permission(label, &kind), PermissionResponse::Allow);
        assert!(allowed("main", PermissionKind::Microphone));
        assert!(!allowed("main", PermissionKind::Camera));
        assert!(!allowed("browser", PermissionKind::Microphone));
    }
}
