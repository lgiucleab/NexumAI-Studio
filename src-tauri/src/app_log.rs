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

/// How a line's time is written; as text it sorts by time.
const TIME: &str = "%Y-%m-%dT%H:%M:%SZ";

/// The log's folder and the last line, with when it was written.
struct Log {
    dir: PathBuf,
    last: Mutex<Option<(String, Instant)>>,
    /// The crash that ended the run before this one, until it is asked about.
    crash: Mutex<Option<String>>,
}

static LOG: OnceLock<Log> = OnceLock::new();

/// The folder of the logs in the app's data folder.
pub fn folder(data_dir: &Path) -> PathBuf {
    data_dir.join("logs")
}

/// Starts the log, and writes where the app is when it crashes.
pub fn start(data_dir: &Path) {
    let dir = folder(data_dir);
    let log = Log {
        crash: Mutex::new(last_crash(&dir)),
        dir,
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

/// The crash that ended the last run (`<file>:<line> <message>`), given once.
pub fn take_crash() -> Option<String> {
    let mut crash = LOG.get()?.crash.lock().unwrap_or_else(|e| e.into_inner());
    crash.take()
}

/// The crash in the newest line: a release build ends with it, so nothing follows it.
fn last_crash(dir: &Path) -> Option<String> {
    let text = std::fs::read_to_string(dir.join("app.log")).ok()?;
    let (_, line) = text.lines().last()?.split_once(' ')?;
    Some(line.strip_prefix("crash ")?.to_string())
}

/// The problems written since `since`, oldest first, each `<time> <line>`; one that repeats
/// without another between is there once, with its last time.
pub fn problems(dir: &Path, since: chrono::DateTime<chrono::Utc>) -> Vec<String> {
    let since = since.format(TIME).to_string();
    let read = |name| std::fs::read_to_string(dir.join(name)).unwrap_or_default();
    let text = read("app.old.log") + &read("app.log");
    let mut found: Vec<(&str, &str)> = vec![];
    for (at, line) in text.lines().filter_map(|l| l.split_once(' ')) {
        if at < since.as_str() || line.starts_with("app start") {
            continue;
        }
        if found.last().is_some_and(|(_, l)| *l == line) {
            found.pop();
        }
        found.push((at, line));
    }
    let all = found.iter();
    all.map(|(at, line)| format!("{at} {line}")).collect()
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
    let now = chrono::Utc::now().format(TIME);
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
    fn problems_are_the_new_ones_without_starts_and_repeats() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(
            d.path().join("app.old.log"),
            "2026-01-01T00:00:00Z ssh lost 7\n2026-03-01T00:00:00Z ssh lost 7\n",
        )
        .unwrap();
        std::fs::write(
            d.path().join("app.log"),
            "2026-03-01T01:00:00Z app start 1.0.0\n2026-03-01T02:00:00Z phone relay lost\n\
             2026-03-01T03:00:00Z phone relay lost\n",
        )
        .unwrap();
        let since = "2026-02-01T00:00:00Z".parse().unwrap();
        assert_eq!(
            problems(d.path(), since),
            [
                "2026-03-01T00:00:00Z ssh lost 7",
                "2026-03-01T03:00:00Z phone relay lost"
            ]
        );
    }

    #[test]
    fn only_a_crash_that_ended_the_run_is_asked_about() {
        let d = tempfile::tempdir().unwrap();
        assert_eq!(last_crash(d.path()), None);
        append(d.path(), "crash src/a.rs:7 a fixed text").unwrap();
        assert_eq!(
            last_crash(d.path()).as_deref(),
            Some("src/a.rs:7 a fixed text")
        );
        append(d.path(), "app start 1.0.0").unwrap();
        assert_eq!(last_crash(d.path()), None);
    }

    #[test]
    fn a_librarys_place_has_no_folder_of_who_built_it() {
        let built = "/Users/ada/.cargo/registry/src/index-1/tokio-1.0/src/a/b.rs";
        assert_eq!(place(built), "tokio-1.0/src/a/b.rs");
        assert_eq!(place("src\\lib.rs"), "src/lib.rs");
    }
}
