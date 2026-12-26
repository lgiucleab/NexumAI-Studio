//! `keybindings.json` in the app's settings folder: the shortcuts the user changed, by name, in
//! Tauri's way of writing keys (`"jump": "CmdOrCtrl+Shift+L"`; null for none). The frontend knows
//! the standard keys and what each name means (`src/lib/keyboard/shortcuts.ts`).

use crate::commands::ApiError;
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

/// The changed shortcuts: the keys of each, or none.
type Changed = BTreeMap<String, Option<String>>;

/// What the file says.
#[derive(Debug, Default, PartialEq, Serialize, specta::Type)]
pub struct KeysFile {
    keys: Changed,
    /// It is there, but it is not a list of shortcuts.
    broken: bool,
}

/// The file's place.
fn file(app: &AppHandle) -> Result<PathBuf, ApiError> {
    let folder = app.path().app_config_dir().map_err(fail)?;
    Ok(folder.join("keybindings.json"))
}

/// The error for anything that goes wrong with the file.
fn fail(e: impl std::fmt::Display) -> ApiError {
    ApiError::new("keys.failed", e)
}

/// Reads the file at `path`; none, or an empty one, changes nothing.
fn read(path: &Path) -> std::io::Result<KeysFile> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(KeysFile::default()),
        Err(e) => return Err(e),
    };
    // Some Windows editors put a mark before the text.
    let text = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&bytes);
    if text.trim_ascii().is_empty() {
        return Ok(KeysFile::default());
    }
    Ok(match serde_json::from_slice(text) {
        Ok(keys) => KeysFile {
            keys,
            broken: false,
        },
        Err(_) => KeysFile {
            broken: true,
            ..KeysFile::default()
        },
    })
}

/// Saves `keys` at `path`. A file that can't be read is kept beside it as `keybindings.json.bak`.
fn write(path: &Path, keys: &Changed) -> std::io::Result<()> {
    if let Some(folder) = path.parent() {
        std::fs::create_dir_all(folder)?;
    }
    if read(path)?.broken {
        std::fs::copy(path, path.with_extension("json.bak"))?;
    }
    let text = serde_json::to_string_pretty(keys)?;
    // Whole or not at all: a crash in between must not leave half a file.
    let new = path.with_extension("json.new");
    std::fs::write(&new, text + "\n")?;
    std::fs::rename(new, path)
}

/// The shortcuts the user changed.
#[tauri::command]
pub fn keys_read(app: AppHandle) -> Result<KeysFile, ApiError> {
    read(&file(&app)?).map_err(fail)
}

/// Saves the shortcuts the user changed.
#[tauri::command]
pub fn keys_write(app: AppHandle, keys: Changed) -> Result<(), ApiError> {
    write(&file(&app)?, &keys).map_err(fail)
}

/// Opens the file in the system's editor for it, made first if there is none.
#[tauri::command]
pub fn keys_open(app: AppHandle) -> Result<(), ApiError> {
    let path = file(&app)?;
    if !path.exists() {
        write(&path, &Changed::new()).map_err(fail)?;
    }
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(fail)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_are_saved_and_read_back() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("new folder").join("keybindings.json");
        assert_eq!(read(&path).unwrap(), KeysFile::default());
        let keys = Changed::from([
            ("jump".into(), Some("CmdOrCtrl+Shift+L".into())),
            ("sidebar".into(), None),
        ]);
        write(&path, &keys).unwrap();
        let found = read(&path).unwrap();
        assert_eq!((found.keys, found.broken), (keys, false));
    }

    #[test]
    fn a_broken_file_changes_nothing_and_is_kept_when_written_over() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("keybindings.json");
        std::fs::write(&path, "{\"jump\": ").unwrap();
        let found = read(&path).unwrap();
        assert!(found.broken && found.keys.is_empty());
        write(&path, &Changed::new()).unwrap();
        assert!(!read(&path).unwrap().broken);
        let kept = std::fs::read_to_string(dir.path().join("keybindings.json.bak")).unwrap();
        assert_eq!(kept, "{\"jump\": ");
    }

    #[test]
    fn an_empty_file_and_a_marked_one_are_fine() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("keybindings.json");
        std::fs::write(&path, " \n").unwrap();
        assert_eq!(read(&path).unwrap(), KeysFile::default());
        std::fs::write(&path, b"\xef\xbb\xbf{\"jump\": null}").unwrap();
        assert_eq!(read(&path).unwrap().keys["jump"], None);
    }
}
