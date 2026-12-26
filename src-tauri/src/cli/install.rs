//! Puts the `nexum` command where a terminal finds it: a link in the user's own folder of
//! programs, so no administrator is asked and no shell file is changed.

use serde::Serialize;
use std::io::{Error, ErrorKind};
use std::path::{Path, PathBuf};

/// The small program beside the app's own that only is the command.
const PROGRAM: &str = if cfg!(windows) {
    "nexum-cli.exe"
} else {
    "nexum-cli"
};
/// What the user types.
const NAME: &str = if cfg!(windows) { "nexum.cmd" } else { "nexum" };

/// Whether the user's own terminals have the command.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CommandStatus {
    pub installed: bool,
    /// The folder it goes in.
    pub folder: PathBuf,
    /// Whether the user's terminals look in that folder.
    pub on_path: bool,
}

/// The folder of the user's own programs. On Windows, the one that is on every user's PATH.
fn folder() -> PathBuf {
    let home = crate::commands::home_dir();
    if cfg!(windows) {
        let local = std::env::var_os("LOCALAPPDATA");
        let local = local.map_or_else(|| home.join("AppData").join("Local"), PathBuf::from);
        return local.join("Microsoft").join("WindowsApps");
    }
    home.join(".local").join("bin")
}

/// What the link starts: the small program, or the app itself where there is none (an AppImage,
/// whose inside is gone when the app ends, and a development build).
fn target() -> std::io::Result<PathBuf> {
    if let Some(image) = std::env::var_os("APPIMAGE") {
        return Ok(image.into());
    }
    let app = std::env::current_exe()?;
    let small = app.with_file_name(PROGRAM);
    Ok(if small.is_file() { small } else { app })
}

/// Whether `file` is a `nexum` Nexum made: its link, or on Windows its script.
fn ours(file: &Path) -> bool {
    if cfg!(windows) {
        return std::fs::read_to_string(file).is_ok_and(|t| t.starts_with(SCRIPT));
    }
    std::fs::read_link(file).is_ok_and(|to| {
        let name = to.file_name().unwrap_or_default().to_string_lossy();
        name.to_lowercase().starts_with("nexum")
    })
}

/// How the script on Windows starts.
const SCRIPT: &str = "@rem NexumAI Studio\r\n";

/// Links the command in `dir`. A program of someone else's with its name stays.
pub fn link(dir: &Path) -> std::io::Result<()> {
    link_to(dir, &target()?)
}

fn link_to(dir: &Path, target: &Path) -> std::io::Result<()> {
    let file = dir.join(NAME);
    if file.symlink_metadata().is_ok() {
        if !ours(&file) {
            let why = format!("{} is another program", file.display());
            return Err(Error::new(ErrorKind::AlreadyExists, why));
        }
        std::fs::remove_file(&file)?;
    }
    #[cfg(unix)]
    std::os::unix::fs::symlink(target, &file)?;
    // A link needs special rights on Windows; a script does not.
    #[cfg(windows)]
    std::fs::write(&file, format!("{SCRIPT}@\"{}\" %*\r\n", target.display()))?;
    Ok(())
}

/// Whether the user's terminals have the command.
pub fn status() -> CommandStatus {
    let folder = folder();
    let path = std::env::var_os("PATH").unwrap_or_default();
    CommandStatus {
        installed: ours(&folder.join(NAME)),
        on_path: std::env::split_paths(&path).any(|p| p == folder),
        folder,
    }
}

/// Puts the command in the user's terminals, or takes it away.
pub fn set(on: bool) -> std::io::Result<CommandStatus> {
    let folder = folder();
    if on {
        std::fs::create_dir_all(&folder)?;
        link(&folder)?;
    } else if ours(&folder.join(NAME)) {
        std::fs::remove_file(folder.join(NAME))?;
    }
    Ok(status())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_link_is_renewed_but_never_replaces_another_program() {
        let d = tempfile::tempdir().unwrap();
        let app = d.path().join("nexum-cli");
        link_to(d.path(), &d.path().join("nexum-old")).unwrap();
        link_to(d.path(), &app).unwrap();
        let file = d.path().join(NAME);
        assert!(ours(&file));
        #[cfg(unix)]
        assert_eq!(std::fs::read_link(&file).unwrap(), app);
        std::fs::remove_file(&file).unwrap();
        std::fs::write(&file, "someone else's").unwrap();
        assert!(link_to(d.path(), &app).is_err());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "someone else's");
    }
}
