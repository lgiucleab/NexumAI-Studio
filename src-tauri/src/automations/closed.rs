//! Automations with the app closed (Phase 4 §6.7.1, choice 1): the system's own timer (launchd,
//! a systemd user timer or Task Scheduler) starts the program every minute with `--automations`.
//! It reads one small file and ends at once unless a run is due; then it runs without a window
//! until the last run ends. The app and such a run never work at the same time: each holds a
//! lock file, and the run gives way when the app opens, which then goes on with its chats.

use super::{RunStatus, runner};
use crate::commands::Ready;
use crate::events::AgentEvent;
use crate::sessions::{self, SessionStatus};
use crate::storage::{Db, now_ms};
use std::fs::{File, TryLockError};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

/// The argument that starts a run without a window; the data folder follows it.
pub const ARGUMENT: &str = "--automations";
/// Held by the app while it is open.
const APP_LOCK: &str = "app.lock";
/// Held by a run without a window.
const RUN_LOCK: &str = "automations.lock";
/// When the next run is due (Unix ms), so the timer needs no database to know.
const NEXT: &str = "automations.next";
/// How long the opening app waits for such a run to give way.
const GIVE_WAY: Duration = Duration::from_secs(15);

/// How long it tries for its own lock, which such a run looks at for an instant.
const OWN_LOCK: Duration = Duration::from_secs(1);

/// A lock file, held until dropped.
struct Held(File);

impl Drop for Held {
    /// Closing the file is not enough: a program being started at this instant still has a copy.
    fn drop(&mut self) {
        let _ = self.0.unlock();
    }
}

/// Takes the lock `name`; None when another process has it.
fn lock(data_dir: &Path, name: &str) -> std::io::Result<Option<Held>> {
    let file = File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(data_dir.join(name))?;
    match file.try_lock() {
        Ok(()) => Ok(Some(Held(file))),
        Err(TryLockError::WouldBlock) => Ok(None),
        Err(TryLockError::Error(e)) => Err(e),
    }
}

/// The app opens: takes its lock, held until the process ends, and waits for a run without a
/// window to give way.
pub fn take_over(data_dir: &Path) {
    let _ = std::fs::create_dir_all(data_dir);
    let start = std::time::Instant::now();
    let free = |name, limit| {
        loop {
            match lock(data_dir, name) {
                Ok(None) if start.elapsed() < limit => {
                    std::thread::sleep(Duration::from_millis(20));
                }
                // A lock that can't be made must not keep the app from opening.
                got => return got.ok().flatten(),
            }
        }
    };
    // Kept, and so locked, for the life of the process.
    std::mem::forget(free(APP_LOCK, OWN_LOCK));
    drop(free(RUN_LOCK, GIVE_WAY));
}

/// Whether the app that keeps its data in `data_dir` is open.
pub fn app_is_open(data_dir: &Path) -> bool {
    matches!(lock(data_dir, APP_LOCK), Ok(None))
}

/// Writes when the next run with the app closed is due, or removes the file.
pub fn write_next(db: &Db, data_dir: &Path) {
    let file = data_dir.join(NEXT);
    let _ = match super::next_while_closed(db) {
        Ok(Some(at)) => std::fs::write(file, at.to_string()),
        _ => std::fs::remove_file(file),
    };
}

/// Whether the timer's call has something to do.
fn due(data_dir: &Path, now: i64) -> bool {
    std::fs::read_to_string(data_dir.join(NEXT))
        .ok()
        .and_then(|t| t.trim().parse::<i64>().ok())
        .is_some_and(|at| at <= now)
}

/// The timer's call: runs what is due without a window, if the app is closed.
pub fn main(data_dir: PathBuf) {
    if !due(&data_dir, now_ms()) || matches!(lock(&data_dir, APP_LOCK), Ok(None) | Err(_)) {
        return;
    }
    let Ok(Some(_held)) = lock(&data_dir, RUN_LOCK) else {
        return;
    };
    crate::adapters::discovery::adopt_login_shell_path();
    crate::install_tls_provider();
    let Ok(runtime) = tokio::runtime::Runtime::new() else {
        return;
    };
    runtime.block_on(async {
        if let Ok(ready) = Ready::open_closed(&data_dir) {
            let app_opened = || !matches!(lock(&data_dir, APP_LOCK), Ok(Some(_)));
            run_due(&Arc::new(ready), app_opened).await;
        }
    });
}

/// Runs what is due, and what becomes due meanwhile, until nothing goes on or `app_opened`.
pub async fn run_due(ready: &Arc<Ready>, app_opened: impl Fn() -> bool) {
    let _ = super::settle(&ready.db);
    let mut feed = ready.sessions.subscribe();
    let mut runs = tokio::task::JoinSet::new();
    let mut asked = Vec::new();
    let mut tick = tokio::time::interval(Duration::from_secs(1));
    loop {
        tokio::select! {
            _ = tick.tick() => {
                if app_opened() {
                    break;
                }
                for (a, run) in super::claim_due(&ready.db, now_ms(), true).unwrap_or_default() {
                    let r = ready.clone();
                    runs.spawn(async move {
                        let runner = runner::Runner {
                            svc: &r.sessions,
                            db: &r.db,
                            data_dir: &r.data_dir,
                            sink: &|_| Arc::new(|_: &AgentEvent| {}),
                            changed: &|| {},
                        };
                        runner.run(a, run).await;
                    });
                }
                write_next(&ready.db, &ready.data_dir);
                while runs.try_join_next().is_some() {}
                if runs.is_empty() && !super::any_running(&ready.db).unwrap_or(false) {
                    break;
                }
            }
            // An event lost to a full queue is made up for by the next one of its chat.
            Ok((chat, event)) = feed.recv() => {
                // One a rule answered never waited.
                if let AgentEvent::PermissionRequest { id, .. } = &event
                    && ready.sessions.asks(chat, id)
                {
                    wait_for_app(ready, chat).await;
                    asked.push(chat);
                } else {
                    let _ = runner::note(&ready.db, chat, &event);
                }
            }
        }
    }
    runs.shutdown().await;
    ready.sessions.shutdown_all().await;
    // The shutdown counts them as stopped.
    for chat in asked {
        go_on_later(ready, chat);
    }
}

/// Nobody can answer a question here: stops the chat, which the app goes on with, asking again,
/// when it opens.
async fn wait_for_app(ready: &Ready, chat: Uuid) {
    if let Ok(Some(run)) = super::run_of(&ready.db, chat) {
        let _ = super::finish(&ready.db, run.id, RunStatus::Waiting, None, None);
    }
    let _ = ready.sessions.stop(chat).await;
    go_on_later(ready, chat);
}

/// Leaves `chat` as one the end of the app cut off, which the next start goes on with
/// (`sessions::take_cut_off`).
fn go_on_later(ready: &Ready, chat: Uuid) {
    let _ = sessions::set_status(&ready.db, chat, SessionStatus::Running);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_timers_call_ends_at_once_unless_a_run_is_due() {
        let d = tempfile::tempdir().unwrap();
        assert!(!due(d.path(), 100));
        std::fs::write(d.path().join(NEXT), "100").unwrap();
        assert!(!due(d.path(), 99));
        assert!(due(d.path(), 100));
        std::fs::write(d.path().join(NEXT), "soon").unwrap();
        assert!(!due(d.path(), 100));
    }

    #[test]
    fn a_lock_is_one_holders_until_it_lets_go() {
        let d = tempfile::tempdir().unwrap();
        let held = lock(d.path(), RUN_LOCK).unwrap();
        assert!(held.is_some());
        assert!(lock(d.path(), RUN_LOCK).unwrap().is_none());
        drop(held);
        assert!(lock(d.path(), RUN_LOCK).unwrap().is_some());
    }

    #[test]
    fn the_opening_app_waits_for_a_run_to_give_way() {
        let d = tempfile::tempdir().unwrap();
        let held = lock(d.path(), RUN_LOCK).unwrap();
        let folder = d.path().to_path_buf();
        let app = std::thread::spawn(move || take_over(&folder));
        // What the run looks at: the app has its lock.
        while matches!(lock(d.path(), APP_LOCK), Ok(Some(_))) {
            std::thread::sleep(Duration::from_millis(1));
        }
        std::thread::sleep(Duration::from_millis(120));
        assert!(!app.is_finished());
        drop(held);
        app.join().unwrap();
    }
}
