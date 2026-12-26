//! Terminals and agents that go on while the app is closed (Phase 5 row 1). They run in
//! `nexum-helper`, the program that also runs them on SSH hosts: it is started from a copy in the
//! app's own data folder, holds no sign-in, opens no port, and ends by itself when idle.

use crate::ssh::SshError;
use crate::ssh::helper::Helper;
use crate::ssh::link::Line;
use crate::ssh::place;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// The helper's file name.
const NAME: &str = if cfg!(windows) {
    "nexum-helper.exe"
} else {
    "nexum-helper"
};
/// How long the app waits for it at the start, and for its goodbye at the end.
const START_LIMIT: Duration = Duration::from_secs(3);
const QUIT_LIMIT: Duration = Duration::from_secs(4);
/// How long until another try when it can not be reached: twice as long each time, up to this.
const LONGEST_PAUSE: Duration = Duration::from_secs(60);

/// What the app remembers of a program it leaves there.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Tag {
    /// The folder it was started in.
    pub cwd: PathBuf,
    /// The tab that shows it, as the interface wrote it down.
    pub tab: String,
}

/// How many agents work and how many terminals are open.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, specta::Type)]
pub struct Count {
    pub agents: u32,
    pub terminals: u32,
}

/// What runs now: all of it, and the part that goes on when the app quits.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, specta::Type)]
pub struct Work {
    pub all: Count,
    pub background: Count,
    /// The version of the program it goes on in; None when there is none.
    pub version: Option<u32>,
}

/// The helper on this computer.
pub struct Background {
    helper: Arc<Helper>,
    /// Whether programs go on without the app.
    on: AtomicBool,
    /// Keeps the line to it up.
    line: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
}

impl Default for Background {
    fn default() -> Self {
        Self {
            helper: Arc::new(Helper::here()),
            on: AtomicBool::new(false),
            line: Mutex::default(),
        }
    }
}

/// The helper that came with the app; a development build finds the one Cargo put beside it.
fn bundled() -> Option<PathBuf> {
    let file = std::env::current_exe().ok()?.with_file_name(NAME);
    file.is_file().then_some(file)
}

/// Puts a copy of `from` in `dir`, unless it is there: an update replaces the app's own files
/// while the helper runs, and an AppImage's are gone with the app.
fn install(from: &Path, dir: &Path) -> std::io::Result<PathBuf> {
    let (to, new) = (dir.join(NAME), dir.join("new"));
    if std::fs::read(from)? != std::fs::read(&to).unwrap_or_default() {
        std::fs::create_dir_all(dir)?;
        // Not over the one that runs: it keeps its file until it ends.
        std::fs::copy(from, &new)?;
        if cfg!(windows) && to.exists() {
            // There it can be moved while it runs, but not replaced.
            let old = (0..)
                .map(|n| dir.join(format!("old-{n}.exe")))
                // One that still runs from an earlier update keeps its name.
                .find(|old| std::fs::remove_file(old).is_ok() || !old.exists());
            if let Some(old) = old {
                std::fs::rename(&to, old)?;
            }
        }
        std::fs::rename(&new, &to)?;
    }
    Ok(to)
}

impl Background {
    /// Sets whether programs go on without the app, and gets ready for it. `data_dir` is the
    /// app's. Returns once the helper is there, or is known not to come.
    pub async fn start(&self, data_dir: &Path, on: bool) {
        self.set(on);
        if let Some(helper) = bundled() {
            self.start_from(helper, data_dir, on).await;
        }
    }

    /// [`Self::start`] with the helper's file `from`.
    pub async fn start_from(&self, from: PathBuf, data_dir: &Path, on: bool) {
        self.set(on);
        let dir = data_dir.join("background");
        let runs = self.line.lock().unwrap().is_some();
        if !on {
            // Left by an app that crashed. What this app started goes on until it quits.
            if !runs && dir.join("socket").exists() {
                let _ = command(&from, "stop", &dir).status().await;
            }
            if !runs {
                // The text of terminals that went with the computer.
                let _ = std::fs::remove_dir_all(dir.join("kept"));
            }
            return;
        }
        if !runs {
            let task = tauri::async_runtime::spawn(keep_line(self.helper.clone(), from, dir));
            *self.line.lock().unwrap() = Some(task);
        }
        let connected = async {
            while !self.helper.connected() {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        };
        let _ = tokio::time::timeout(START_LIMIT, connected).await;
    }

    /// The user quits for good: nothing goes on without the app this time.
    pub fn end(&self) {
        self.set(false);
    }

    /// Whether agents and terminals go on without the app, here and on hosts.
    pub fn on(&self) -> bool {
        self.on.load(Ordering::SeqCst)
    }

    /// Files the choice, for here and for hosts.
    fn set(&self, on: bool) {
        self.on.store(on, Ordering::SeqCst);
        place::keep(on);
    }

    /// Whether it is still on its way.
    pub fn starting(&self) -> bool {
        self.line.lock().unwrap().is_some() && !self.helper.connected()
    }

    /// The helper for a program that shall go on without the app; None when it runs in the app.
    pub fn helper(&self) -> Option<Arc<Helper>> {
        let on = self.on() && self.helper.connected();
        on.then(|| self.helper.clone())
    }

    /// Which version of the helper runs: one from before an update may.
    pub fn version(&self) -> Option<u32> {
        self.helper().map(|h| h.version())
    }

    /// The app quits: what runs there goes on, or ends too when that is off.
    pub async fn leave(&self) {
        if self.helper.connected() {
            let heard = async {
                if self.on() {
                    // The answer says that all asked before it was heard.
                    let _ = self.helper.list().await;
                } else {
                    let _ = self.helper.quit().await;
                }
            };
            let _ = tokio::time::timeout(QUIT_LIMIT, heard).await;
        }
        // Or it would still take what a program says last, which nobody would see.
        if let Some(line) = self.line.lock().unwrap().take() {
            line.abort();
        }
    }
}

/// `helper what dir`, without a window of its own.
fn command(helper: &Path, what: &str, dir: &Path) -> tokio::process::Command {
    let mut cmd = tokio::process::Command::new(helper);
    cmd.arg(what).arg(dir).stdin(Stdio::null());
    cmd.stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    cmd
}

/// Keeps `helper` connected to the program in `dir`, a copy of `from`, which starts when needed.
async fn keep_line(helper: Arc<Helper>, from: PathBuf, dir: PathBuf) {
    let mut pause = Duration::from_millis(250);
    loop {
        match reach(&helper, &from, &dir).await {
            Ok(line) => {
                pause = Duration::from_millis(250);
                line.await;
            }
            Err(e) => crate::app_log::note("background", e.code(), None),
        }
        tokio::time::sleep(pause).await;
        pause = (pause * 2).min(LONGEST_PAUSE);
    }
}

/// One line to it; the future runs until it drops.
async fn reach(
    helper: &Arc<Helper>,
    from: &Path,
    dir: &Path,
) -> Result<impl Future<Output = ()> + Send + use<>, SshError> {
    let (own, to) = (from.to_path_buf(), dir.to_path_buf());
    let copy = tokio::task::spawn_blocking(move || install(&own, &to));
    let copy = copy.await.map_err(std::io::Error::other)??;
    let mut cmd = command(&copy, "connect", dir);
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()?;
    let line = Line {
        from: Box::new(child.stdout.take().expect("piped")),
        to: Box::new(child.stdin.take().expect("piped")),
        ssh: None,
    };
    match helper.join(line).await {
        Ok(joined) => Ok(async move {
            let _child = child;
            joined.await;
        }),
        Err(e) => {
            // One from another version of the app that this one can not talk to makes room.
            if matches!(e, SshError::Version(_)) {
                let _ = command(&copy, "stop", dir).status().await;
            }
            Err(e)
        }
    }
}
