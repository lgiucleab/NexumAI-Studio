//! What the user's organization decided (Phase 4 §6.9.6, B3): usage data off, how the app updates,
//! which CLIs may start, how little they may ask, and what is off (phone, sync, bots…). macOS managed preferences, the Windows policy registry, or
//! `/etc/nexum/policy.json` on Linux; all only an administrator can write. Read once, at start.
//! One that can't be read or understood counts as the strictest, and the app says so.
//! The macOS and Windows places follow Orca (https://github.com/stablyai/orca), MIT,
//! Copyright (c) 2026 Lovecast Inc.

use crate::adapters::agents::AGENTS;
use crate::adapters::{AdapterError, ClientKind};
use crate::commands::ApiError;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::sync::OnceLock;

/// How the app updates, as in Settings › General.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum UpdateMode {
    Off,
    Check,
    Install,
}

/// What an organization can switch off.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Feature {
    Phone,
    Sync,
    Bots,
    CookieImport,
    AutoAccountSwitch,
}

/// The least a chat may ask, from the strictest: only plans, asks before edits, accepts edits.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MaxMode {
    Plan,
    Ask,
    AcceptEdits,
}

/// The modes a CLI's chats may have, from the strictest; None is the CLI's own default.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ModeLimit {
    pub client: ClientKind,
    pub modes: Vec<Option<String>>,
}

/// What is decided; a field that is not leaves the choice to the user.
#[derive(Debug, Clone, Default, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Policy {
    /// No usage data leaves this computer. (`telemetry: true` decides nothing: only the user can
    /// turn it on.)
    pub no_telemetry: bool,
    pub updates: Option<UpdateMode>,
    /// The only CLIs that may start.
    pub allowed: Option<Vec<ClientKind>>,
    /// What is off.
    pub denied: Vec<Feature>,
    /// The modes chats may have; empty leaves them to the user. A CLI that is not in it only has
    /// its own default.
    pub modes: Vec<ModeLimit>,
    /// The organization's name, to show.
    pub organization: Option<String>,
    pub problem: Option<Problem>,
}

/// A policy that can't be used.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Problem {
    /// Where it is.
    pub place: String,
    /// What is wrong, in English, for the administrator.
    pub reason: String,
}

/// The keys as an administrator writes them. One that is misspelled must not go unnoticed.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Keys {
    telemetry: Option<bool>,
    updates: Option<UpdateMode>,
    allowed_clis: Option<Vec<String>>,
    phone: Option<bool>,
    sync: Option<bool>,
    bots: Option<bool>,
    cookie_import: Option<bool>,
    auto_account_switch: Option<bool>,
    max_permission_mode: Option<MaxMode>,
    organization: Option<String>,
}

/// Every feature, off.
const ALL: [Feature; 5] = [
    Feature::Phone,
    Feature::Sync,
    Feature::Bots,
    Feature::CookieImport,
    Feature::AutoAccountSwitch,
];

impl Policy {
    /// The strictest: for a policy at `place` that can't be used because of `reason`.
    fn broken(place: &str, reason: impl ToString) -> Self {
        Self {
            no_telemetry: true,
            updates: Some(UpdateMode::Check),
            allowed: Some(vec![]),
            denied: ALL.to_vec(),
            modes: limits(MaxMode::Plan),
            organization: None,
            problem: Some(Problem {
                place: place.into(),
                reason: reason.to_string(),
            }),
        }
    }

    /// The policy that `found` at `place` spells out.
    fn from_keys(place: &str, found: Result<Map<String, Value>, String>) -> Self {
        let keys = found.and_then(|map| {
            serde_json::from_value::<Keys>(Value::Object(map)).map_err(|e| e.to_string())
        });
        match keys {
            Ok(k) => Self {
                no_telemetry: k.telemetry == Some(false),
                updates: k.updates,
                // A name this version doesn't know allows nothing here.
                allowed: k
                    .allowed_clis
                    .map(|names| names.iter().filter_map(|n| client(n)).collect()),
                denied: [
                    k.phone,
                    k.sync,
                    k.bots,
                    k.cookie_import,
                    k.auto_account_switch,
                ]
                .into_iter()
                .zip(ALL)
                .filter_map(|(on, feature)| (on == Some(false)).then_some(feature))
                .collect(),
                modes: k.max_permission_mode.map(limits).unwrap_or_default(),
                organization: k.organization.filter(|o| !o.trim().is_empty()),
                problem: None,
            },
            Err(e) => Self::broken(place, e),
        }
    }

    /// Whether `client` may start.
    fn allows(&self, client: ClientKind) -> bool {
        self.allowed.as_ref().is_none_or(|a| a.contains(&client))
    }

    /// The mode a chat of `client` gets that wants `mode`: that one, else the least strict allowed.
    fn mode(&self, client: ClientKind, mode: Option<String>) -> Option<String> {
        if self.modes.is_empty() {
            return mode;
        }
        // The modes of the others are not known before they run: they get their own default.
        let limit = self.modes.iter().find(|l| l.client == client)?;
        if limit.modes.contains(&mode) {
            mode
        } else {
            limit.modes.last().cloned().flatten()
        }
    }
}

/// The modes each CLI is known to have, from the strictest (None = its own default), and how much
/// each lets it do. Codex's default is whatever its own settings say, so it is no limit at all.
pub fn known_modes(client: ClientKind) -> &'static [(Option<&'static str>, MaxMode)] {
    use MaxMode::{AcceptEdits, Ask, Plan};
    match client {
        ClientKind::Claude => &[
            (Some("plan"), Plan),
            (None, Ask),
            (Some("acceptEdits"), AcceptEdits),
        ],
        ClientKind::OpenCode => &[(Some("plan"), Plan), (Some("build"), AcceptEdits)],
        ClientKind::Codex => &[(Some("read-only"), Plan), (Some("auto"), AcceptEdits)],
        _ => &[],
    }
}

/// The modes `max` leaves.
fn limits(max: MaxMode) -> Vec<ModeLimit> {
    [ClientKind::Claude, ClientKind::OpenCode, ClientKind::Codex]
        .into_iter()
        .map(|client| ModeLimit {
            client,
            modes: known_modes(client)
                .iter()
                .filter(|(_, needs)| *needs <= max)
                .map(|(mode, _)| mode.map(String::from))
                .collect(),
        })
        .collect()
}

/// The CLI called `name`: Nexum's name for it, or its program's.
fn client(name: &str) -> Option<ClientKind> {
    let name = name.trim();
    serde_json::from_value(name.into())
        .ok()
        .or_else(|| AGENTS.iter().find(|a| a.binary == name).map(|a| a.client))
}

/// The policy of this computer.
pub fn get() -> &'static Policy {
    static POLICY: OnceLock<Policy> = OnceLock::new();
    POLICY.get_or_init(read)
}

/// Whether `client` may start here.
pub fn allows(client: ClientKind) -> bool {
    get().allows(client)
}

/// Fails when `client` may not start here.
pub fn check(client: ClientKind) -> Result<(), AdapterError> {
    if allows(client) {
        Ok(())
    } else {
        Err(AdapterError::NotAllowed(client))
    }
}

/// Whether `feature` is off here.
pub fn denied(feature: Feature) -> bool {
    get().denied.contains(&feature)
}

/// Fails when `feature` is off here.
pub fn permit(feature: Feature) -> Result<(), ApiError> {
    if denied(feature) {
        return Err(ApiError::new("policy.denied", "off by policy"));
    }
    Ok(())
}

/// The permission mode a chat of `client` gets here that wants `mode`.
pub fn mode(client: ClientKind, mode: Option<String>) -> Option<String> {
    get().mode(client, mode)
}

/// What the settings show as decided.
#[tauri::command]
pub fn policy_get() -> Policy {
    get().clone()
}

/// The JSON object in `text`.
#[cfg_attr(windows, allow(dead_code))]
fn object(text: &[u8]) -> Result<Map<String, Value>, String> {
    serde_json::from_slice(text).map_err(|e| e.to_string())
}

/// Whether there is a file at `path`, which only an administrator can have written.
#[cfg(unix)]
fn official(path: &std::path::Path) -> Result<bool, String> {
    use std::os::unix::fs::MetadataExt;
    match std::fs::metadata(path) {
        // Followed when it is a link: some systems link all of /etc.
        Ok(m) if m.is_file() && m.uid() == 0 && m.mode() & 0o022 == 0 => Ok(true),
        Ok(_) => Err("it must be a file of root's that nobody else can change".into()),
        Err(e)
            if matches!(
                e.kind(),
                std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory
            ) =>
        {
            Ok(false)
        }
        Err(e) => Err(e.to_string()),
    }
}

/// Linux: a JSON file.
#[cfg(target_os = "linux")]
fn read() -> Policy {
    const PLACE: &str = "/etc/nexum/policy.json";
    let path = std::path::Path::new(PLACE);
    let found = match official(path) {
        Ok(false) => return Policy::default(),
        Ok(true) => std::fs::read(path).map_err(|e| e.to_string()),
        Err(e) => Err(e),
    };
    Policy::from_keys(PLACE, found.and_then(|text| object(&text)))
}

/// macOS: the managed preferences of the computer, else of this user (Orca's order).
#[cfg(target_os = "macos")]
fn read() -> Policy {
    const DIR: &str = "/Library/Managed Preferences";
    const FILE: &str = "io.github.lgiucleab.nexum.plist";
    if !std::path::Path::new(DIR).is_dir() {
        return Policy::default();
    }
    // Asked of the system: the environment is the user's to change.
    let user = said("/usr/bin/id", &["-un"]).unwrap_or_default();
    let user = String::from_utf8_lossy(&user).trim().to_string();
    for place in [format!("{DIR}/{FILE}"), format!("{DIR}/{user}/{FILE}")] {
        let found = match official(std::path::Path::new(&place)) {
            Ok(false) => continue,
            Ok(true) => said("/usr/bin/plutil", &["-convert", "json", "-o", "-", &place]),
            Err(e) => Err(e),
        };
        let keys = found.and_then(|text| object(&text)).map(own_keys);
        return Policy::from_keys(&place, keys);
    }
    Policy::default()
}

/// Without what the management system itself writes next to the settings.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn own_keys(mut map: Map<String, Value>) -> Map<String, Value> {
    map.retain(|k, _| !k.starts_with("Payload"));
    map
}

/// What a system tool prints.
#[cfg(target_os = "macos")]
fn said(program: &str, args: &[&str]) -> Result<Vec<u8>, String> {
    let out = std::process::Command::new(program)
        .args(args)
        .output()
        .map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(out.stdout)
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

/// Windows: the values of the policy key.
#[cfg(windows)]
fn read() -> Policy {
    use windows_registry::{LOCAL_MACHINE, Type};
    const KEY: &str = r"SOFTWARE\Policies\NexumAI\Studio";
    /// "File not found", as the registry says it.
    const ABSENT: i32 = 0x8007_0002_u32 as i32;
    let key = match LOCAL_MACHINE.open(KEY) {
        Ok(key) => key,
        Err(e) if e.code().0 == ABSENT => return Policy::default(),
        Err(e) => return Policy::broken(KEY, e),
    };
    let found = key.values().map_err(|e| e.to_string()).and_then(|all| {
        all.map(|(name, value)| {
            let value = match value.ty() {
                Type::U32 => u32::try_from(value).map(Value::from),
                Type::MultiString => Vec::<String>::try_from(value).map(Value::from),
                _ => String::try_from(value).map(Value::from),
            };
            Ok(from_registry(&name, value.map_err(|e| e.to_string())?))
        })
        .collect()
    });
    Policy::from_keys(KEY, found)
}

/// A registry value as the JSON file would have it: 0 and 1 for no and yes, a list as several
/// strings or one with commas, and names in any case, as Windows takes them.
#[cfg_attr(not(windows), allow(dead_code))]
fn from_registry(name: &str, value: Value) -> (String, Value) {
    const YES_NO: [&str; 6] = [
        "telemetry",
        "phone",
        "sync",
        "bots",
        "cookieImport",
        "autoAccountSwitch",
    ];
    let known = [
        "updates",
        "allowedClis",
        "maxPermissionMode",
        "organization",
    ];
    let name = known
        .iter()
        .chain(&YES_NO)
        .find(|k| k.eq_ignore_ascii_case(name))
        .map_or(name, |k| k);
    let value = match (name, &value) {
        (name, Value::Number(n)) if YES_NO.contains(&name) && matches!(n.as_u64(), Some(0 | 1)) => {
            (n.as_u64() == Some(1)).into()
        }
        ("allowedClis", Value::String(s)) => s.split(',').map(str::trim).collect::<Vec<_>>().into(),
        _ => value,
    };
    (name.into(), value)
}

#[cfg(test)]
mod tests {
    //! What a policy decides, and that nothing slips through a broken one.
    use super::*;
    use serde_json::json;

    /// The policy that this JSON text is.
    fn of(text: &str) -> Policy {
        Policy::from_keys("here", object(text.as_bytes()))
    }

    #[test]
    fn it_decides_only_what_it_names() {
        assert_eq!(of("{}"), Policy::default());
        assert_eq!(of(r#"{"telemetry":true}"#), Policy::default());
        let p = of(
            r#"{"telemetry":false,"updates":"check","allowedClis":["claude","opencode","new-one"]}"#,
        );
        assert!(p.no_telemetry && p.problem.is_none());
        assert_eq!(p.updates, Some(UpdateMode::Check));
        assert_eq!(
            p.allowed,
            Some(vec![ClientKind::Claude, ClientKind::OpenCode])
        );
        assert!(p.allows(ClientKind::Claude) && !p.allows(ClientKind::Codex));
        assert!(Policy::default().allows(ClientKind::Codex));
    }

    #[test]
    fn a_broken_one_is_the_strictest() {
        for text in [
            "",
            "[]",
            r#"{"telemetry":"no"}"#,
            r#"{"updates":"never"}"#,
            r#"{"allowedClis":"claude"}"#,
            r#"{"allowedCLIs":["claude"]}"#,
            r#"{"phone":"off"}"#,
            r#"{"maxPermissionMode":"bypassPermissions"}"#,
        ] {
            let p = of(text);
            assert!(p.no_telemetry, "{text}");
            assert_eq!(p.updates, Some(UpdateMode::Check), "{text}");
            assert!(!p.allows(ClientKind::Claude), "{text}");
            assert_eq!(p.denied, ALL, "{text}");
            let edits = p.mode(ClientKind::Claude, Some("acceptEdits".into()));
            assert_eq!(edits.as_deref(), Some("plan"), "{text}");
            assert_eq!(p.problem.unwrap().place, "here", "{text}");
        }
    }

    #[test]
    fn what_is_off_is_off_and_the_rest_is_the_users() {
        let p = of(r#"{"phone":false,"sync":true,"cookieImport":false,"organization":"Acme"}"#);
        assert_eq!(p.denied, [Feature::Phone, Feature::CookieImport]);
        assert_eq!(p.organization.as_deref(), Some("Acme"));
        assert_eq!(
            of(r#"{"phone":true,"organization":" "}"#),
            Policy::default()
        );
    }

    #[test]
    fn a_chat_never_asks_less_than_the_limit() {
        let mode = |max: &str, client, wants: Option<&str>| {
            of(&format!(r#"{{"maxPermissionMode":"{max}"}}"#)).mode(client, wants.map(String::from))
        };
        let is = |s: &str| Some(s.to_string());
        use ClientKind::{Claude, Codex, Gemini, OpenCode};
        assert_eq!(mode("ask", Claude, Some("acceptEdits")), None);
        assert_eq!(mode("ask", Claude, Some("plan")), is("plan"));
        assert_eq!(mode("plan", Claude, None), is("plan"));
        assert_eq!(
            mode("acceptEdits", Claude, Some("bypassPermissions")),
            is("acceptEdits")
        );
        // They have no mode that asks before each edit.
        assert_eq!(mode("ask", Codex, Some("auto")), is("read-only"));
        assert_eq!(mode("ask", OpenCode, None), is("plan"));
        // Its own settings may ask nothing at all.
        assert_eq!(mode("acceptEdits", Codex, None), is("auto"));
        assert_eq!(mode("acceptEdits", Gemini, Some("yolo")), None);
        let free = Policy::default().mode(Claude, Some("bypassPermissions".into()));
        assert_eq!(free, is("bypassPermissions"));
    }

    #[test]
    fn registry_values_and_managed_preferences_say_the_same() {
        let map = [
            from_registry("Telemetry", json!(0)),
            from_registry("updates", json!("off")),
            from_registry("allowedclis", json!("claude, codex")),
            from_registry("Phone", json!(0)),
            from_registry("maxpermissionmode", json!("ask")),
        ];
        let p = Policy::from_keys("key", Ok(map.into_iter().collect()));
        assert!(p.no_telemetry);
        assert_eq!(p.updates, Some(UpdateMode::Off));
        assert_eq!(p.allowed, Some(vec![ClientKind::Claude, ClientKind::Codex]));
        assert_eq!(p.denied, [Feature::Phone]);
        assert_eq!(p.modes.len(), 3);
        // 2 is no yes or no.
        let odd = [from_registry("telemetry", json!(2))];
        let p = Policy::from_keys("key", Ok(odd.into_iter().collect()));
        assert!(p.problem.is_some());
        let mac = object(br#"{"PayloadUUID":"x","updates":"off"}"#).unwrap();
        assert!(
            Policy::from_keys("plist", Ok(own_keys(mac)))
                .problem
                .is_none()
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_file_the_user_could_change_does_not_count() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("policy.json");
        assert_eq!(official(&file), Ok(false));
        std::fs::write(&file, "{}").unwrap();
        // The tests may run as root, whose own file counts.
        let mine = std::os::unix::fs::MetadataExt::uid(&std::fs::metadata(&file).unwrap()) != 0;
        assert_eq!(official(&file).is_err(), mine);
    }
}
