//! What went wrong in the app, in a small file on this computer (Settings → About → Diagnostics).
//! A line is made only of words written in this code and one number, so nothing the user typed, no
//! path, no name and no token can get in.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

/// The size at which the file becomes the old one; there are two at most.
const MAX_BYTES: u64 = 1_000_000;
/// The same line is written once in this time: some things are tried again every few seconds.
const AGAIN: Duration = Duration::from_secs(60);

/// The log's folder and the last line, with when it was written.
struct Log {
    dir: PathBuf,
    last: Mutex<Option<(String, Instant)>>,
}

static LOG: OnceLock<Log> = OnceLock::new();

/// The folder of the logs in the app's data folder.
pub fn folder(data_dir: &Path) -> PathBuf {
    data_dir.join("logs")
}

/// Starts the log, and writes where the app is when it crashes.
pub fn start(data_dir: &Path) {
    let log = Log {
        dir: folder(data_dir),
        last: Mutex::new(None),
    };
    if LOG.set(log).is_err() {
        return;
    }
    let before = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if let Some(at) = info.location() {
            write(&format!(
                "crash {}:{} {}",
                place(at.file()),
                at.line(),
                // A message made while running can hold the user's text; one from the code can't.
                info.payload().downcast_ref::<&str>().unwrap_or(&"")
            ));
        }
        before(info);
    }));
    note("app start", env!("CARGO_PKG_VERSION"), None);
}

/// Writes one line: the part of the app, what happened (an error's code) and a number.
pub fn note(part: &'static str, what: &'static str, number: Option<i64>) {
    let number = number.map(|n| format!(" {n}")).unwrap_or_default();
    write(&format!("{part} {what}{number}"));
}

/// The end of a source file's path: a library's starts with the folder it was built in.
fn place(file: &str) -> String {
    let parts: Vec<&str> = file.split(['/', '\\']).collect();
    parts[parts.len().saturating_sub(4)..].join("/")
}

/// Writes the line unless it was just written; a log that can't be written is left out.
fn write(line: &str) {
    let Some(log) = LOG.get() else {
        return;
    };
    {
        let mut last = log.last.lock().unwrap_or_else(|e| e.into_inner());
        if matches!(&*last, Some((l, at)) if l == line && at.elapsed() < AGAIN) {
            return;
        }
        *last = Some((line.to_string(), Instant::now()));
    }
    let _ = append(&log.dir, line);
}

/// Adds the line with its time; a full file first takes the old one's place.
fn append(dir: &Path, line: &str) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let file = dir.join("app.log");
    if std::fs::metadata(&file).is_ok_and(|m| m.len() >= MAX_BYTES) {
        std::fs::rename(&file, dir.join("app.old.log"))?;
    }
    let now = chrono::Utc::now().format("%Y-%m-%dT%H:%M:%SZ");
    let mut out = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(file)?;
    writeln!(out, "{now} {line}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_full_file_takes_the_old_ones_place() {
        let d = tempfile::tempdir().unwrap();
        let (now, old) = (d.path().join("app.log"), d.path().join("app.old.log"));
        std::fs::write(&old, "older").unwrap();
        std::fs::write(&now, vec![b'x'; MAX_BYTES as usize]).unwrap();
        append(d.path(), "ssh lost").unwrap();
        assert!(
            std::fs::read_to_string(&now)
                .unwrap()
                .ends_with("Z ssh lost\n")
        );
        assert_eq!(std::fs::metadata(&old).unwrap().len(), MAX_BYTES);
        assert_eq!(std::fs::read_dir(d.path()).unwrap().count(), 2);
    }

    #[test]
    fn a_crash_leaves_its_place_but_no_text_made_while_running() {
        let d = tempfile::tempdir().unwrap();
        start(d.path());
        let secret = "ada@example.com";
        let _ = std::panic::catch_unwind(|| panic!("no such chat: {secret}"));
        let _ = std::panic::catch_unwind(|| panic!("a fixed text"));
        note("agent claude", "ended", Some(1));
        let text = std::fs::read_to_string(folder(d.path()).join("app.log")).unwrap();
        assert!(!text.contains(secret), "{text}");
        // Other tests may crash on purpose meanwhile.
        assert_eq!(text.matches("crash src/app_log.rs:").count(), 2, "{text}");
        assert!(text.contains("a fixed text"));
        assert!(text.contains("agent claude ended 1"));
    }

    #[test]
    fn a_librarys_place_has_no_folder_of_who_built_it() {
        let built = "/Users/ada/.cargo/registry/src/index-1/tokio-1.0/src/a/b.rs";
        assert_eq!(place(built), "tokio-1.0/src/a/b.rs");
        assert_eq!(place("src\\lib.rs"), "src/lib.rs");
    }
}
