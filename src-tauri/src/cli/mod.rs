//! The `nexum` command (Phase 4 §6.7.4), for people and for the agents in Nexum's own chats and
//! terminals. It is a thin client: it hands its words to the open app over the computer's own
//! loopback, with a key only this user can read, and prints the answer. The app does the work, so
//! the command can never do more than the app. After Orca's `src/cli/`.
//!
//! It never answers a permission, never deletes, and gives no chat more permissions than a new
//! one has: an agent may run it. What it prints is English, like the CLIs beside it.

pub mod args;
pub mod client;
pub mod commands;
pub mod install;
pub mod run;
pub mod server;
#[cfg(test)]
mod tests;

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use uuid::Uuid;

/// The chat whose agent or terminal runs the command.
pub const CHAT_VAR: &str = "NEXUM_CHAT";
/// The app's data folder, for a command started by the app.
pub const DATA_VAR: &str = "NEXUM_DATA";
/// The app's identifier, which names its data folder (`tauri.conf.json`).
const IDENTIFIER: &str = "io.github.lgiucleab.nexum";
/// Where the open app says how to reach it, in its data folder.
const ADDRESS: &str = "nexum-cli.json";

/// How to reach the open app.
#[derive(Serialize, Deserialize)]
struct Address {
    port: u16,
    key: String,
}

/// What the command sends: one line of JSON.
#[derive(Serialize, Deserialize)]
struct Request {
    key: String,
    args: Vec<String>,
    /// The chat it runs in.
    chat: Option<Uuid>,
    /// The folder it runs in.
    cwd: PathBuf,
}

/// What the app answers: one line of JSON.
#[derive(Debug, Serialize, Deserialize)]
struct Reply {
    /// The command's exit code; anything but 0 goes to stderr.
    code: i32,
    text: String,
}

/// The app's data folder, as Tauri names it.
fn data_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os(DATA_VAR) {
        return dir.into();
    }
    let home = crate::commands::home_dir();
    let base = if cfg!(target_os = "macos") {
        home.join("Library").join("Application Support")
    } else if cfg!(windows) {
        std::env::var_os("APPDATA").map_or_else(|| home.join("AppData").join("Roaming"), Into::into)
    } else {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .unwrap_or_else(|| home.join(".local").join("share"))
    };
    base.join(IDENTIFIER)
}

/// At start-up: puts `nexum` first on the PATH of everything the app starts.
/// Must run before any other thread exists.
pub fn offer() {
    let data = data_dir();
    let bin = data.join("bin");
    if std::fs::create_dir_all(&bin).is_err() || install::link(&bin).is_err() {
        return;
    }
    let current = std::env::var_os("PATH").unwrap_or_default();
    if let Some(path) = crate::adapters::discovery::merge_paths(&bin.into(), &current) {
        // SAFETY: called first thing in `run`, before Tauri or tokio start any thread.
        unsafe {
            std::env::set_var("PATH", path);
            std::env::set_var(DATA_VAR, data);
        }
    }
}

/// The variable that tells the command which chat it runs in.
pub fn chat_env(chat: Uuid) -> (std::ffi::OsString, std::ffi::OsString) {
    (CHAT_VAR.into(), chat.to_string().into())
}

/// Writes `text` to a file only this user can read.
fn write_private(file: &Path, text: &str) -> std::io::Result<()> {
    use std::io::Write;
    let _ = std::fs::remove_file(file);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(file)?.write_all(text.as_bytes())
}
