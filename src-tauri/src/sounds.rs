//! The user's own notification sounds (Phase 4 §6.9.1): picked in the system's dialog, read when
//! one plays. Nexum keeps only the path, on this computer.
//! Limits as in Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

use crate::commands::ApiError;
use std::path::{Path, PathBuf};

/// The system's own notification sound, by the name each system gives it.
pub const SYSTEM: &str = if cfg!(target_os = "macos") {
    "NSUserNotificationDefaultSoundName"
} else if cfg!(windows) {
    "Default"
} else {
    "message-new-instant"
};

/// The kinds of file that can be a sound.
const KINDS: &[&str] = &["mp3", "wav", "ogg", "m4a", "aac", "flac"];
/// The largest file: it is held in memory while it plays.
const LARGEST: u64 = 10 * 1024 * 1024;

/// Reads a sound file; anything that is not one is refused.
fn read(path: &Path) -> Result<Vec<u8>, ApiError> {
    let kind = path.extension().and_then(|e| e.to_str());
    if !kind.is_some_and(|k| KINDS.contains(&k.to_lowercase().as_str())) {
        return Err(ApiError::new("sound.failed", "not a sound file"));
    }
    let failed = |e: std::io::Error| ApiError::new("sound.failed", e);
    let about = std::fs::metadata(path).map_err(failed)?;
    if !about.is_file() || about.len() > LARGEST {
        return Err(ApiError::new("sound.failed", "not a file, or over 10 MB"));
    }
    std::fs::read(path).map_err(failed)
}

/// Asks for a sound file. None = the user cancelled.
#[tauri::command]
pub async fn sound_pick(app: tauri::AppHandle) -> Result<Option<PathBuf>, ApiError> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter("", KINDS)
        .pick_file(move |file| {
            let _ = tx.send(file);
        });
    let file = rx.await.ok().flatten().and_then(|f| f.into_path().ok());
    // One that is too large is refused now, not when it should sound.
    file.map(|f| read(&f).map(|_| f)).transpose()
}

/// The bytes of a sound picked before.
#[tauri::command]
pub async fn sound_read(path: PathBuf) -> Result<tauri::ipc::Response, ApiError> {
    read(&path).map(tauri::ipc::Response::new)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_sound_files_of_a_sane_size_are_read() {
        let d = tempfile::tempdir().unwrap();
        let at = |name: &str, bytes: &[u8]| {
            let path = d.path().join(name);
            std::fs::write(&path, bytes).unwrap();
            path
        };
        assert_eq!(read(&at("a.MP3", b"x")).unwrap(), b"x");
        assert!(read(&at("id_ed25519", b"secret")).is_err());
        assert!(read(&at("big.wav", &vec![0; LARGEST as usize + 1])).is_err());
        assert!(read(&d.path().join("gone.wav")).is_err());
        std::fs::create_dir(d.path().join("dir.wav")).unwrap();
        assert!(read(&d.path().join("dir.wav")).is_err());
    }
}
