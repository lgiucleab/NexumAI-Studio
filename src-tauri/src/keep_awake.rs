//! Keep the computer awake (Orca's coffee button, Phase 3 item 3): a mode of
//! On, Agent (while any chat is running) or Off, plus "keep the screen on".
//! A chat marked "keep awake" holds the request in any mode while it runs.
//! No extra crate: macOS runs `caffeinate`, Linux `systemd-inhibit` when it
//! is installed, and Windows is asked by a thread of Nexum's. All three end on
//! their own if Nexum dies.

use crate::commands::{ApiError, AppState};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

/// How often the running chats are checked.
const INTERVAL: Duration = Duration::from_secs(5);

/// When the computer is kept awake. By default while an agent works, so none is cut off by sleep.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum AwakeMode {
    On,
    #[default]
    Agent,
    Off,
}

/// The mode, whether the screen stays on too, and whether a request is held now.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AwakeStatus {
    pub mode: AwakeMode,
    pub screen: bool,
    pub active: bool,
}

/// The chosen mode and screen choice; the UI sends them at start and on change.
static CHOICE: Mutex<(AwakeMode, bool)> = Mutex::new((AwakeMode::Agent, false));

/// Lets a request go.
type Release = Box<dyn FnOnce() + Send>;

/// What lets the held request go, and whether it keeps the screen on.
static HELD: Mutex<Option<(Release, bool)>> = Mutex::new(None);

/// Whether to hold the request: On always; Agent while a chat runs; any mode
/// while a chat marked "keep awake" runs.
pub fn wants(mode: AwakeMode, any_running: bool, awake_chat_running: bool) -> bool {
    awake_chat_running
        || match mode {
            AwakeMode::On => true,
            AwakeMode::Agent => any_running,
            AwakeMode::Off => false,
        }
}

/// Starts the background check that holds or releases the request.
pub fn start(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            check(&app);
            tokio::time::sleep(INTERVAL).await;
        }
    });
}

/// Holds or releases the request for the current choice and chats; tells the
/// UI when that changes.
fn check(app: &AppHandle) {
    let (running, awake) = match &app.state::<AppState>().0 {
        Ok(r) => crate::sessions::running_awake(&r.db).unwrap_or((false, false)),
        Err(_) => (false, false),
    };
    let (mode, screen) = *CHOICE.lock().unwrap();
    let was = is_held();
    hold(wants(mode, running, awake), screen);
    if was != is_held() {
        let _ = app.emit("keep-awake://changed", status());
    }
}

/// Whether the request is held now.
fn is_held() -> bool {
    HELD.lock().unwrap().is_some()
}

/// The current mode, screen choice and whether the request is held.
pub fn status() -> AwakeStatus {
    let (mode, screen) = *CHOICE.lock().unwrap();
    AwakeStatus {
        mode,
        screen,
        active: is_held(),
    }
}

/// Holds (`on`) or releases the request; a changed screen choice restarts
/// the helper. Must run inside the async runtime (the helper is a tokio child).
pub fn hold(on: bool, screen: bool) {
    let mut held = HELD.lock().unwrap();
    let target = on.then_some(screen);
    if held.as_ref().map(|(_, s)| *s) == target {
        return;
    }
    if let Some((release, _)) = held.take() {
        release();
    }
    if on {
        // A helper that can't start (not installed) is skipped silently.
        *held = request(screen).map(|release| (release, screen));
    }
}

/// Releases the request (app exit).
pub fn release() {
    if let Some((release, _)) = HELD.lock().unwrap().take() {
        release();
    }
}

/// Saves the mode and screen choice and applies them now; returns the status.
#[tauri::command]
pub fn keep_awake_set(
    app: AppHandle,
    mode: AwakeMode,
    screen: bool,
) -> Result<AwakeStatus, ApiError> {
    *CHOICE.lock().unwrap() = (mode, screen);
    check(&app);
    Ok(status())
}

/// Asks the system to stay awake, through a helper program.
#[cfg(unix)]
fn request(screen: bool) -> Option<Release> {
    let mut child = crate::process::spawn_tree(inhibitor(screen)?).ok()?;
    // Kills the helper's whole process group.
    Some(Box::new(move || {
        let _ = child.start_kill();
    }))
}

/// Asks Windows to stay awake. It ties the request to the thread that made it, so one waits here
/// until the request is let go.
#[cfg(windows)]
fn request(screen: bool) -> Option<Release> {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn SetThreadExecutionState(flags: u32) -> u32;
    }
    const CONTINUOUS: u32 = 0x8000_0000;
    const SYSTEM: u32 = 0x1;
    const DISPLAY: u32 = 0x2;
    let flags = CONTINUOUS | SYSTEM | if screen { DISPLAY } else { 0 };
    let (release, released) = std::sync::mpsc::channel::<()>();
    let (tell, told) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        // SAFETY: it takes only flags, and they are ones it documents. 0 means refused.
        let held = unsafe { SetThreadExecutionState(flags) } != 0;
        let _ = tell.send(held);
        if held {
            // Ends when `release` is dropped.
            let _ = released.recv();
            // SAFETY: as above.
            unsafe { SetThreadExecutionState(CONTINUOUS) };
        }
    });
    told.recv()
        .unwrap_or(false)
        .then(|| Box::new(move || drop(release)) as Release)
}

/// The command that keeps the computer awake until killed or Nexum exits.
#[cfg(target_os = "macos")]
fn inhibitor(screen: bool) -> Option<tokio::process::Command> {
    // -i: no idle sleep; -d: no display sleep; -w: until this process (Nexum) exits.
    let mut cmd = tokio::process::Command::new("caffeinate");
    cmd.arg(if screen { "-di" } else { "-i" })
        .arg("-w")
        .arg(std::process::id().to_string());
    Some(cmd)
}

/// The command that keeps the computer awake until killed or Nexum exits.
#[cfg(target_os = "linux")]
fn inhibitor(screen: bool) -> Option<tokio::process::Command> {
    let inhibit = which::which("systemd-inhibit").ok()?;
    let mut cmd = tokio::process::Command::new(inhibit);
    // `idle` also keeps the screen from blanking; `sleep` alone only blocks suspend.
    // `tail --pid` instead of `sleep infinity`: it ends with Nexum, so a
    // crash can't leave the lock held.
    cmd.arg(if screen {
        "--what=idle:sleep"
    } else {
        "--what=sleep"
    })
    .args(["--why=A Nexum agent is working", "tail", "-f", "/dev/null"])
    .arg(format!("--pid={}", std::process::id()));
    Some(cmd)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn on_always_holds_agent_only_while_a_chat_runs_off_never() {
        assert!(wants(AwakeMode::On, false, false));
        assert!(wants(AwakeMode::Agent, true, false));
        assert!(!wants(AwakeMode::Agent, false, false));
        assert!(!wants(AwakeMode::Off, true, false));
    }

    #[test]
    fn a_keep_awake_chat_holds_in_any_mode() {
        assert!(wants(AwakeMode::Off, true, true));
    }

    #[tokio::test]
    async fn the_request_is_held_until_it_is_let_go() {
        // `systemd-inhibit` may be missing.
        let can = cfg!(not(target_os = "linux")) || which::which("systemd-inhibit").is_ok();
        hold(true, false);
        assert_eq!(is_held(), can);
        // Another screen choice asks anew.
        hold(true, true);
        assert_eq!(is_held(), can);
        hold(false, true);
        assert!(!is_held());
    }

    #[test]
    fn the_mode_is_lowercase_on_the_wire() {
        assert_eq!(
            serde_json::to_string(&AwakeMode::Agent).unwrap(),
            "\"agent\""
        );
        assert_eq!(AwakeMode::default(), AwakeMode::Agent);
    }
}
