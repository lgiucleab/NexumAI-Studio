//! Files dropped or pasted on a terminal from outside Nexum. The webview gets
//! their bytes but not their path (native drag-drop is off, so HTML5 drag works
//! on Windows), so they are copied into a temporary folder and that copy's path
//! is typed at the prompt. The folder is emptied when Nexum starts: terminals
//! don't outlive the app, so nothing can still need an old copy.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// Largest file a drop copies (the bytes cross the IPC bridge in memory).
pub const MAX_DROP: usize = 256 * 1024 * 1024;

/// Nexum's drop folder in the system temp folder.
pub fn root() -> PathBuf {
    std::env::temp_dir().join("nexum-drops")
}

/// Writes `bytes` to a new folder in `root` under `name`'s bare file name (a
/// name can't point elsewhere) and returns the file's path.
pub fn stage(root: &Path, name: &str, bytes: &[u8]) -> io::Result<PathBuf> {
    let name = Path::new(name)
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| !n.is_empty())
        .unwrap_or("file");
    let folder = root.join(uuid::Uuid::now_v7().to_string());
    fs::create_dir_all(&folder)?;
    let path = folder.join(name);
    fs::write(&path, bytes)?;
    Ok(path)
}

/// Removes every earlier drop; a folder that isn't there is fine.
pub fn clear(root: &Path) {
    let _ = fs::remove_dir_all(root);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_drop_keeps_its_bare_name_in_a_fresh_folder() {
        let dir = tempfile::tempdir().unwrap();
        let a = stage(dir.path(), "notes.md", b"hi").unwrap();
        let b = stage(dir.path(), "../../etc/notes.md", b"yo").unwrap();
        assert_eq!(a.file_name().unwrap(), "notes.md");
        assert_eq!(b.file_name().unwrap(), "notes.md");
        assert_ne!(a.parent(), b.parent());
        assert!(b.starts_with(dir.path()));
        assert_eq!(fs::read(&a).unwrap(), b"hi");
    }

    #[test]
    fn a_nameless_drop_is_called_file() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(
            stage(dir.path(), "", b"x").unwrap().file_name().unwrap(),
            "file"
        );
        assert_eq!(
            stage(dir.path(), "/", b"x").unwrap().file_name().unwrap(),
            "file"
        );
    }

    #[test]
    fn clear_removes_earlier_drops() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("drops");
        let a = stage(&root, "a.txt", b"x").unwrap();
        clear(&root);
        assert!(!a.exists());
        clear(&root);
    }
}
