//! Anonymous usage data (spec step 2.19): opt-in, off by default. Events are a
//! closed list of strict types with no free text, sent to PostHog EU Cloud with
//! GeoIP off. The project key comes from `NEXUM_POSTHOG_KEY` at build time; a
//! build without it, or a computer with `DO_NOT_TRACK`, `NEXUM_TELEMETRY_DISABLED`
//! or a CI marker set, sends nothing. The choice and the random install id are
//! kept on this device in `telemetry.json`, never synced.
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

pub mod commands;

use crate::adapters::ClientKind;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

/// Where the events go.
const ENDPOINT: &str = "https://eu.i.posthog.com/capture/";
/// At most this many events per minute: a loop gone wrong can't flood anyone.
pub const BURST_CAP: usize = 60;

/// One thing that happened, with only enum, number or yes/no details.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(
    tag = "event",
    content = "properties",
    rename_all = "snake_case",
    deny_unknown_fields
)]
#[serde(rename = "TelemetryEvent")]
pub enum Event {
    AppOpened,
    SessionCreated {
        agent_kind: ClientKind,
    },
    AgentStarted {
        agent_kind: ClientKind,
        surface: Surface,
    },
    MessageSent {
        agent_kind: ClientKind,
    },
    AgentError {
        agent_kind: ClientKind,
        error_class: ErrorClass,
    },
    ProjectAdded {
        method: AddMethod,
        is_git_repo: bool,
    },
    /// How many panes are open after the split (2 to 4).
    PaneSplit {
        panes: u8,
    },
    SettingChanged(SettingChange),
    TelemetryOptedIn,
}

/// Where an agent runs.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum Surface {
    Chat,
    Terminal,
}

/// What kind of error an agent hit; never its message.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum ErrorClass {
    SignIn,
    Limit,
    Network,
    Crash,
    Other,
}

/// How a project was added.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum AddMethod {
    Folder,
    Clone,
    Empty,
}

/// A setting and its new value, for settings with fixed choices only.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(
    tag = "setting",
    content = "value",
    rename_all = "snake_case",
    deny_unknown_fields
)]
pub enum SettingChange {
    Theme(ThemeChoice),
    Language(LanguageChoice),
    UseSystemSsh(bool),
}

/// The theme choices.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum ThemeChoice {
    System,
    Dark,
    Light,
}

/// The interface language choices.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, specta::Type)]
pub enum LanguageChoice {
    #[serde(rename = "system")]
    System,
    #[serde(rename = "en")]
    En,
    #[serde(rename = "zh")]
    Zh,
    #[serde(rename = "zh-Hant")]
    ZhHant,
    #[serde(rename = "ko")]
    Ko,
    #[serde(rename = "ja")]
    Ja,
    #[serde(rename = "es")]
    Es,
    #[serde(rename = "fr")]
    Fr,
    #[serde(rename = "pt")]
    Pt,
    #[serde(rename = "ru")]
    Ru,
    #[serde(rename = "tr")]
    Tr,
    #[serde(rename = "de")]
    De,
}

impl ErrorClass {
    /// The category of an agent's error message (the message itself is never sent).
    pub fn of(message: &str) -> ErrorClass {
        let m = message.to_lowercase();
        let any = |words: &[&str]| words.iter().any(|w| m.contains(w));
        if any(&[
            "login",
            "log in",
            "sign in",
            "signed in",
            "authenticat",
            "unauthorized",
            "401",
        ]) {
            ErrorClass::SignIn
        } else if any(&["limit", "quota", "429"]) {
            ErrorClass::Limit
        } else if any(&[
            "network",
            "connect",
            "timed out",
            "timeout",
            "dns",
            "unreachable",
            "offline",
        ]) {
            ErrorClass::Network
        } else {
            ErrorClass::Other
        }
    }
}

/// What the Privacy settings show.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
#[serde(rename = "TelemetryStatus")]
pub struct Status {
    /// The user's choice.
    pub enabled: bool,
    /// Whether this build and this computer can send at all.
    pub available: bool,
    /// The environment variable that turned it off on this computer, if one did, or `policy`.
    pub blocked_by: Option<String>,
    pub install_id: String,
}

/// `blocked_by` when the organization turned it off.
const BY_POLICY: &str = "policy";

/// The environment variable that turns telemetry off here, if any.
pub fn blocked_by(env: impl Fn(&str) -> Option<String>) -> Option<&'static str> {
    // Opt-out variables count when set to anything but an off value.
    let truthy = |v: String| !matches!(v.trim().to_lowercase().as_str(), "" | "0" | "false" | "no");
    for name in ["DO_NOT_TRACK", "NEXUM_TELEMETRY_DISABLED"] {
        if env(name).is_some_and(truthy) {
            return Some(name);
        }
    }
    // As Orca: any CI marker with a value, even a build id, means an automated run.
    const CI: [&str; 8] = [
        "CI",
        "GITHUB_ACTIONS",
        "GITLAB_CI",
        "CIRCLECI",
        "BUILDKITE",
        "TF_BUILD",
        "JENKINS_URL",
        "TEAMCITY_VERSION",
    ];
    CI.into_iter()
        .find(|name| env(name).is_some_and(|v| !v.trim().is_empty()))
}

/// What `telemetry.json` keeps.
#[derive(Debug, Default, Serialize, Deserialize)]
struct Saved {
    enabled: bool,
    install_id: String,
}

/// A random (version 4) UUID; no clock or machine data in it.
fn new_id() -> String {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).expect("the OS gives random bytes");
    uuid::Builder::from_random_bytes(bytes)
        .into_uuid()
        .to_string()
}

/// The OS kernel release (`uname -r`, or the Windows build), as Orca's `os_release`.
pub(crate) fn os_release() -> String {
    #[cfg(unix)]
    let out = std::process::Command::new("uname").arg("-r").output();
    #[cfg(windows)]
    let out = std::process::Command::new("cmd")
        .args(["/C", "ver"])
        .output();
    let text = out
        .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
        .unwrap_or_default();
    // `ver` says "Microsoft Windows [Version 10.0.26100.1]": keep the number only.
    let version: String = text
        .trim()
        .rsplit(' ')
        .next()
        .unwrap_or("")
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        .take(64)
        .collect();
    if version.is_empty() {
        "unknown".into()
    } else {
        version
    }
}

/// Sends one capture body (an HTTP post in the app; a recorder in tests).
type Sink = Box<dyn Fn(Value) + Send + Sync>;

/// Telemetry for one app run.
pub struct Telemetry {
    file: PathBuf,
    saved: Mutex<Saved>,
    key: Option<&'static str>,
    blocked: Option<&'static str>,
    /// Properties every event carries; the session id is new each run.
    common: serde_json::Map<String, Value>,
    /// The current minute's start and how many events it sent.
    window: Mutex<(Instant, usize)>,
    sink: Sink,
}

impl Telemetry {
    /// Loads the saved choice and id from `dir` (making an id the first time).
    pub fn open(
        dir: &Path,
        key: Option<&'static str>,
        blocked: Option<&'static str>,
        sink: Sink,
    ) -> Telemetry {
        let file = dir.join("telemetry.json");
        let mut saved: Saved = std::fs::read(&file)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        let fresh = saved.install_id.is_empty();
        if fresh {
            saved.install_id = new_id();
        }
        let common = serde_json::json!({
            "app_version": env!("CARGO_PKG_VERSION"),
            "platform": std::env::consts::OS,
            "arch": std::env::consts::ARCH,
            "os_release": os_release(),
            "session_id": new_id(),
            // PostHog: no person profiles, no location from the IP address.
            "$process_person_profile": false,
            "$geoip_disable": true,
            "$lib": "nexum",
        });
        let t = Telemetry {
            file,
            saved: Mutex::new(saved),
            key,
            blocked,
            common: common.as_object().cloned().unwrap_or_default(),
            window: Mutex::new((Instant::now(), 0)),
            sink,
        };
        if fresh {
            t.save();
        }
        t
    }

    /// Writes the choice and the id; a failed write only loses them for next run.
    fn save(&self) {
        let saved = self.saved.lock().unwrap();
        if let Some(dir) = self.file.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(&self.file, serde_json::to_vec(&*saved).unwrap_or_default());
    }

    /// What the Privacy settings show.
    pub fn status(&self) -> Status {
        let saved = self.saved.lock().unwrap();
        Status {
            enabled: saved.enabled,
            available: self.key.is_some() && self.blocked.is_none(),
            blocked_by: self.blocked.map(str::to_owned),
            install_id: saved.install_id.clone(),
        }
    }

    /// Turns sending on or off; turning it on sends `telemetry_opted_in`.
    pub fn set_enabled(&self, on: bool) {
        let was = std::mem::replace(&mut self.saved.lock().unwrap().enabled, on);
        self.save();
        if on && !was {
            self.track(Event::TelemetryOptedIn);
        }
    }

    /// Makes a new random install id.
    pub fn reset_id(&self) {
        self.saved.lock().unwrap().install_id = new_id();
        self.save();
    }

    /// Sends `event` if the user turned telemetry on and nothing blocks it.
    pub fn track(&self, event: Event) {
        let (Some(key), None) = (self.key, self.blocked) else {
            return;
        };
        let (enabled, id) = {
            let saved = self.saved.lock().unwrap();
            (saved.enabled, saved.install_id.clone())
        };
        if !enabled || matches!(event, Event::PaneSplit { panes } if !(2..=4).contains(&panes)) {
            return;
        }
        {
            let mut window = self.window.lock().unwrap();
            if window.0.elapsed() >= Duration::from_secs(60) {
                *window = (Instant::now(), 0);
            }
            if window.1 >= BURST_CAP {
                return;
            }
            window.1 += 1;
        }
        let Ok(Value::Object(mut tagged)) = serde_json::to_value(&event) else {
            return;
        };
        let mut properties = self.common.clone();
        properties.insert("install_id".into(), Value::String(id.clone()));
        if let Some(Value::Object(own)) = tagged.remove("properties") {
            properties.extend(own);
        }
        (self.sink)(serde_json::json!({
            "api_key": key,
            "event": tagged.remove("event").unwrap_or_default(),
            "distinct_id": id,
            "properties": properties,
        }));
    }
}

/// This run's telemetry, once `start` has run.
static GLOBAL: OnceLock<Telemetry> = OnceLock::new();

/// Sets up telemetry for this run from `data_dir` and records the launch.
pub fn start(data_dir: &Path) {
    // An empty variable at build time means no key, like an unset one.
    let key = option_env!("NEXUM_POSTHOG_KEY").filter(|k| !k.is_empty());
    let blocked = if crate::policy::get().no_telemetry {
        Some(BY_POLICY)
    } else {
        blocked_by(|name| std::env::var(name).ok())
    };
    let t = GLOBAL.get_or_init(|| Telemetry::open(data_dir, key, blocked, Box::new(post)));
    t.track(Event::AppOpened);
}

/// This run's telemetry, if started.
pub fn global() -> Option<&'static Telemetry> {
    GLOBAL.get()
}

/// Records `event` (a no-op unless the user turned telemetry on).
pub fn track(event: Event) {
    if let Some(t) = GLOBAL.get() {
        t.track(event);
    }
}

/// Posts one capture body to PostHog in the background; a failure is dropped.
fn post(body: Value) {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    let client = CLIENT.get_or_init(reqwest::Client::new).clone();
    tauri::async_runtime::spawn(async move {
        let _ = client
            .post(ENDPOINT)
            .header("content-type", "application/json")
            .body(body.to_string())
            .timeout(Duration::from_secs(10))
            .send()
            .await;
    });
}

#[cfg(test)]
mod tests;
