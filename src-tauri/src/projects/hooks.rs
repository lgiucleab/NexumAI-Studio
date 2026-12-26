//! Worktree hooks, Orca's setup and archive scripts: a setup script runs in every new worktree
//! (in a "Setup" terminal tab) and an archive script runs before a worktree is deleted. Scripts
//! come from the repo's `nexum.yaml` (or an Orca repo's `orca.yaml`), shared with the team, or
//! from a local script saved on this device only. A script from the repo file never runs until
//! the user approves its exact content (or trusts the project); local scripts are the user's own.

use crate::storage::{Db, StorageError};
use aws_lc_rs::digest;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::time::Duration;
use uuid::Uuid;

pub use super::repos::RepoSettings;

/// The repo files read, first match wins: Nexum's own, then Orca's (same schema).
pub const REPO_FILES: [&str; 2] = ["nexum.yaml", "orca.yaml"];
/// Orca's parse limits: a bigger file is refused, a longer string field is skipped.
const MAX_FILE: u64 = 256 * 1024;
const MAX_STRING: usize = 64 * 1024;
/// Shared folders read from the file; later ones are ignored.
const MAX_SHARED: usize = 100;
/// Machines read from the file; later ones are ignored.
const MAX_MACHINES: usize = 50;
/// The longest a hidden script (archive, or an automation's setup) may run.
pub const HIDDEN_TIMEOUT: Duration = Duration::from_secs(5 * 60);

/// Which hook.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum HookKind {
    Setup,
    Archive,
}

/// What the repo file says. Every field is optional; an invalid one is skipped.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RepoHooks {
    pub setup: Option<String>,
    pub archive: Option<String>,
    /// `setupAgentStartupPolicy`: `wait-for-setup` is true, `start-immediately` false.
    pub wait_for_setup: Option<bool>,
    /// `worktree.sharedDirectories`: ignored folders linked into new worktrees (not shown in
    /// the UI, so not in the bindings).
    #[serde(skip)]
    pub shared_directories: Vec<String>,
    /// `machines`: only those with both of their commands. They have a list of their own.
    #[serde(skip)]
    pub machines: Vec<Machine>,
}

/// A cloud machine the repo file can make (`machines:`, `ssh::machines`).
#[derive(Debug, Clone, PartialEq)]
pub struct Machine {
    pub name: String,
    pub create: String,
    pub destroy: String,
}

impl Machine {
    /// What the user approves: both commands, since making one is a promise to end it.
    pub fn plan(&self) -> HookPlan {
        let end = |s: &str| s.trim_end().to_owned();
        let both = format!(
            "# create\n{}\n\n# destroy\n{}",
            end(&self.create),
            end(&self.destroy)
        );
        HookPlan {
            hash: Some(tagged_hash("machine", &both)),
            file_script: Some(both.clone()),
            script: both,
        }
    }
}

/// When a new worktree runs setup by default.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum SetupPolicy {
    Ask,
    #[default]
    Run,
    Skip,
}

/// Which scripts run when both the repo file and a local script exist.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum CommandSource {
    File,
    Local,
    Both,
}

/// A project's hook settings on this device (never synced: local scripts stay here).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct HookSettings {
    pub setup_policy: SetupPolicy,
    /// `None` follows the repo file (else don't wait); a value here wins, as in Orca.
    pub wait_for_setup: Option<bool>,
    /// `None` = Orca's default: local scripts when one exists, else the repo file.
    pub source: Option<CommandSource>,
    pub local_setup: Option<String>,
    pub local_archive: Option<String>,
    /// "Always trust": run any content of this project's repo file without asking.
    pub always_trust: bool,
    /// Hashes of repo-file scripts the user approved ("Always trust" for one content).
    pub approved: Vec<String>,
    /// "Shared paths": files and folders new worktrees get from the main checkout, relative
    /// to its root.
    pub shared_paths: Vec<String>,
    /// What new worktrees start from: a branch's full ref; `None` = the branch checked out.
    pub base_ref: Option<String>,
    /// Worktree cleanup: the app's rules, none, or the project's own (`cleanup_rules`).
    pub cleanup: crate::cleanup::ProjectCleanup,
    pub cleanup_rules: crate::cleanup::CleanupRules,
    /// Choices for the repositories of a folder that holds several; one not listed has the
    /// defaults.
    pub repos: Vec<RepoSettings>,
    /// Format on save: only what the user typed here, never a command from the repository.
    pub format: crate::formatter::FormatSettings,
}

/// A hook ready to run: the whole script, and the repo-file part that needs approval.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HookPlan {
    pub script: String,
    /// The repo file's script when it is part of `script`; it runs only once approved.
    pub file_script: Option<String>,
    /// [`content_hash`] of `file_script`, the value an approval names.
    pub hash: Option<String>,
}

/// Parses a repo file. Invalid fields are skipped while valid siblings apply; a file that is
/// not YAML (duplicate keys included) is an error.
pub fn parse_repo_file(text: &str) -> Result<RepoHooks, String> {
    use serde_yaml_ng::Value;
    let root: Value = serde_yaml_ng::from_str(text).map_err(|e| e.to_string())?;
    // A usable script: a non-blank string within Orca's size limit.
    let script = |v: Option<&Value>| match v {
        Some(Value::String(s)) if !s.trim().is_empty() && s.len() <= MAX_STRING => Some(s.clone()),
        _ => None,
    };
    let scripts = root.get("scripts").filter(|v| v.is_mapping());
    Ok(RepoHooks {
        setup: script(scripts.and_then(|m| m.get("setup"))),
        archive: script(scripts.and_then(|m| m.get("archive"))),
        wait_for_setup: match root.get("setupAgentStartupPolicy").and_then(Value::as_str) {
            Some("wait-for-setup") => Some(true),
            Some("start-immediately") => Some(false),
            _ => None,
        },
        shared_directories: root
            .get("worktree")
            .and_then(|w| w.get("sharedDirectories"))
            .and_then(Value::as_sequence)
            .into_iter()
            .flatten()
            .take(MAX_SHARED)
            .filter_map(|v| super::worktree_files::clean_path(v.as_str()?))
            .collect(),
        machines: root
            .get("machines")
            .and_then(Value::as_mapping)
            .into_iter()
            .flatten()
            .take(MAX_MACHINES)
            .filter_map(|(name, m)| {
                Some(Machine {
                    name: script(Some(name))?.trim().to_owned(),
                    create: script(m.get("create"))?,
                    destroy: script(m.get("destroy"))?,
                })
            })
            .collect(),
    })
}

/// Reads the first repo file in `dir`: its name and contents, or `None` when there is none.
pub fn read_repo_file(dir: &Path) -> Result<Option<(String, RepoHooks)>, String> {
    for name in REPO_FILES {
        let path = dir.join(name);
        let Ok(meta) = std::fs::metadata(&path) else {
            continue;
        };
        if meta.len() > MAX_FILE {
            return Err(format!("{name} is larger than 256 KiB"));
        }
        let text = std::fs::read_to_string(&path).map_err(|e| format!("{name}: {e}"))?;
        return parse_repo_file(&text)
            .map(|h| Some((name.to_owned(), h)))
            .map_err(|e| format!("{name}: {e}"));
    }
    Ok(None)
}

/// The text a hook runs, from the repo file and the local script per `settings.source`.
pub fn plan(kind: HookKind, file: Option<&RepoHooks>, settings: &HookSettings) -> Option<HookPlan> {
    let (file_script, local) = match kind {
        HookKind::Setup => (
            file.and_then(|f| f.setup.clone()),
            settings.local_setup.clone(),
        ),
        HookKind::Archive => (
            file.and_then(|f| f.archive.clone()),
            settings.local_archive.clone(),
        ),
    };
    let local = local.filter(|s| !s.trim().is_empty());
    let source = settings.source.unwrap_or(if local.is_some() {
        CommandSource::Local
    } else {
        CommandSource::File
    });
    let file_script = file_script.filter(|_| source != CommandSource::Local);
    let local = local.filter(|_| source != CommandSource::File);
    let script = match (&file_script, &local) {
        (Some(f), Some(l)) => format!("{}\n{l}", f.trim_end_matches('\n')),
        (Some(s), None) | (None, Some(s)) => s.clone(),
        (None, None) => return None,
    };
    Some(HookPlan {
        script,
        hash: file_script.as_deref().map(|f| content_hash(kind, f)),
        file_script,
    })
}

/// The value an approval names: the kind and the exact script text, hashed.
pub fn content_hash(kind: HookKind, script: &str) -> String {
    let tag = match kind {
        HookKind::Setup => "setup",
        HookKind::Archive => "archive",
    };
    tagged_hash(tag, script)
}

/// `text` hashed for one use only: approved as one kind of script, it is not approved as another.
fn tagged_hash(tag: &str, text: &str) -> String {
    let d = digest::digest(&digest::SHA256, format!("{tag}\0{text}").as_bytes());
    hex::encode(d.as_ref())
}

/// Whether `plan` may run without asking.
pub fn trusted(plan: &HookPlan, settings: &HookSettings) -> bool {
    match &plan.hash {
        None => true,
        Some(h) => settings.always_trust || settings.approved.contains(h),
    }
}

/// Whether `plan` may run: trusted, or approved once for exactly this content.
pub fn may_run(plan: &HookPlan, settings: &HookSettings, approved_once: Option<&str>) -> bool {
    trusted(plan, settings) || (approved_once.is_some() && plan.hash.as_deref() == approved_once)
}

/// Whether the agent waits for setup: the local setting wins, else the repo file, else no.
pub fn wait_for_setup(file: Option<&RepoHooks>, settings: &HookSettings) -> bool {
    settings
        .wait_for_setup
        .or(file.and_then(|f| f.wait_for_setup))
        .unwrap_or(false)
}

/// The environment a hook runs with: Nexum's names, plus Orca's and Conductor's for the
/// same values, so scripts written for those tools work unchanged.
pub fn env_vars(root: &Path, worktree: &Path) -> Vec<(OsString, OsString)> {
    let name = worktree
        .file_name()
        .map(|n| n.to_os_string())
        .unwrap_or_else(|| worktree.as_os_str().to_os_string());
    let (root, tree) = (root.as_os_str(), worktree.as_os_str());
    [
        ("NEXUM_ROOT_PATH", root),
        ("NEXUM_WORKTREE_PATH", tree),
        ("NEXUM_WORKSPACE_NAME", &name),
        ("ORCA_ROOT_PATH", root),
        ("ORCA_WORKTREE_PATH", tree),
        ("ORCA_WORKSPACE_NAME", &name),
        ("CONDUCTOR_ROOT_PATH", root),
        ("CONDUCTOR_WORKSPACE_PATH", tree),
        ("CONDUCTOR_WORKSPACE_NAME", &name),
        ("GHOSTX_ROOT_PATH", root),
    ]
    .into_iter()
    .map(|(k, v)| (k.into(), v.to_os_string()))
    .collect()
}

/// The POSIX runner for `script`: the program to start, its arguments and the file to write.
/// Runs with `set -e` under `/bin/sh`, or under the POSIX shell a leading `#!` names (its
/// options replayed through `set`); another interpreter's `#!` runs the script as written.
pub fn posix_runner(script: &str, file: &Path) -> (PathBuf, Vec<OsString>, String) {
    const SHELLS: [&str; 6] = ["sh", "bash", "zsh", "dash", "ksh", "ash"];
    let first = script.lines().next().unwrap_or("");
    let file_arg = file.as_os_str().to_os_string();
    let Some(shebang) = first.trim_start().strip_prefix("#!") else {
        return (
            PathBuf::from("/bin/sh"),
            vec![file_arg],
            format!("set -e\n{script}"),
        );
    };
    let mut words = shebang.split_whitespace();
    let mut interp = words.next().unwrap_or("sh");
    // `#!/usr/bin/env [-S] bash -e`: the interpreter is the word after env.
    if interp.rsplit('/').next() == Some("env") {
        interp = words.find(|w| !w.starts_with('-')).unwrap_or("sh");
    }
    let name = interp.rsplit('/').next().unwrap_or(interp).to_owned();
    if !SHELLS.contains(&name.as_str()) {
        let env = PathBuf::from("/usr/bin/env");
        return (env, vec![name.into(), file_arg], script.to_owned());
    }
    let options: String = words
        .filter(|w| w.len() > 1 && (w.starts_with('-') || w.starts_with('+')))
        .map(|w| format!("set {w}\n"))
        .collect();
    let body = script.split_once('\n').map_or("", |(_, rest)| rest);
    let env = PathBuf::from("/usr/bin/env");
    (
        env,
        vec![name.into(), file_arg],
        format!("set -e\n{options}{body}"),
    )
}

/// The Windows runner text for `script`: a `.cmd` file that stops at the first failing line,
/// with `call` before each plain command so `npm`-style `.cmd` shims return. A script with a
/// `#!` line is refused (cmd cannot run it).
pub fn windows_runner(script: &str) -> String {
    const CHECK: &str = "if errorlevel 1 exit /b\r\n";
    const HEADER: &str = "@echo off\r\nsetlocal EnableExtensions DisableDelayedExpansion\r\n";
    let mut out = HEADER.to_owned();
    if script.trim_start().starts_with("#!") {
        out.push_str("echo Nexum: this script starts with #! and needs a POSIX shell; cmd.exe cannot run it. 1>&2\r\nexit /b 1\r\n");
        return out;
    }
    // A subroutine, so the final exit /b reports the script's own code.
    out.push_str("call :nexum_hook\r\nexit /b %errorlevel%\r\n:nexum_hook\r\n");
    // shortcut: a line-based reading of cmd syntax (no ^ continuations, one block per line
    // pair); Orca parses cmd fully. Upgrade if users report scripts that cmd runs but this breaks.
    let mut depth = 0usize;
    for raw in script.lines() {
        let line = raw.trim();
        let lower = line.to_ascii_lowercase();
        let word = lower.split([' ', '\t', '(']).next().unwrap_or("");
        if line.is_empty() {
            out.push_str("\r\n");
            continue;
        }
        let comment = word == "rem" || line.starts_with("::") || line.starts_with(':');
        let builtin = comment
            || line.starts_with('(')
            || line.starts_with(')')
            || line.starts_with('@')
            || matches!(
                word,
                "if" | "for"
                    | "set"
                    | "cd"
                    | "chdir"
                    | "pushd"
                    | "popd"
                    | "echo"
                    | "call"
                    | "goto"
                    | "exit"
                    | "setlocal"
                    | "endlocal"
            );
        out.push_str(&if builtin {
            line.to_owned()
        } else {
            format!("call {line}")
        });
        out.push_str("\r\n");
        if line.starts_with(')') {
            depth = depth.saturating_sub(1);
        }
        if !comment && line.ends_with('(') {
            depth += 1;
        } else if !comment && depth == 0 {
            out.push_str(CHECK);
        }
    }
    out
}

/// This project's settings, or the defaults.
pub fn settings(db: &Db, project_id: Uuid) -> Result<HookSettings, StorageError> {
    let json: Option<String> = db.with(|c| {
        c.query_row(
            "SELECT settings FROM project_hooks WHERE project_id = ?1",
            [project_id.to_string()],
            |r| r.get(0),
        )
        .optional()
    })?;
    // Unreadable settings (a newer app's shape) fall back to the defaults rather than fail.
    Ok(json
        .and_then(|j| serde_json::from_str(&j).ok())
        .unwrap_or_default())
}

/// Saves this project's settings.
pub fn save_settings(db: &Db, project_id: Uuid, s: &HookSettings) -> Result<(), StorageError> {
    let json = serde_json::to_string(s).expect("settings serialize");
    db.with(|c| {
        c.execute(
            "INSERT INTO project_hooks (project_id, settings) VALUES (?1, ?2)
             ON CONFLICT(project_id) DO UPDATE SET settings = excluded.settings",
            params![project_id.to_string(), json],
        )
    })?;
    Ok(())
}

/// Runs an archive script hidden, in `worktree`. A nonzero exit, a timeout or a failed start
/// is an error carrying the script's last output, and keeps the worktree.
pub async fn run_archive(script: &str, root: &Path, worktree: &Path) -> Result<(), String> {
    run_hidden(script, worktree, env_vars(root, worktree), HIDDEN_TIMEOUT)
        .await
        .map_err(|e| e.to_string())
}

/// Why [`run_hidden`] failed.
#[derive(Debug, thiserror::Error)]
pub enum ScriptError {
    /// It ended with a code of its own; its last output.
    #[error("exit {0}\n{1}")]
    Exit(i32, String),
    #[error("the script did not finish within {} seconds", .0.as_secs())]
    Timeout(std::time::Duration),
    /// It could not start, or was killed.
    #[error("{0}")]
    Broken(String),
}

/// Runs `script` hidden in `dir`, with `env` added. Past `limit` it is stopped, with all it
/// started.
pub async fn run_hidden(
    script: &str,
    dir: &Path,
    env: Vec<(OsString, OsString)>,
    limit: std::time::Duration,
) -> Result<(), ScriptError> {
    run_output(script, dir, env, limit, None).await.map(|_| ())
}

/// [`run_hidden`], giving what the script printed on stdout. It is also stopped by `stop`.
pub async fn run_output(
    script: &str,
    dir: &Path,
    env: Vec<(OsString, OsString)>,
    limit: std::time::Duration,
    stop: Option<crate::process::StopSignal>,
) -> Result<String, ScriptError> {
    use tokio::process::Command;
    let broken = |e: std::io::Error| ScriptError::Broken(e.to_string());
    // The runner file lives only for this run.
    let stem = std::env::temp_dir().join(format!("nexum-script-{}", Uuid::now_v7()));
    let file = stem.with_extension(if cfg!(windows) { "cmd" } else { "sh" });
    let mut cmd = if cfg!(windows) {
        std::fs::write(&file, windows_runner(script)).map_err(broken)?;
        let mut c = Command::new(crate::commands::default_shell());
        c.arg("/C").arg(&file);
        c
    } else {
        let (program, args, text) = posix_runner(script, &file);
        std::fs::write(&file, text).map_err(broken)?;
        let mut c = Command::new(program);
        c.args(args);
        c
    };
    cmd.current_dir(dir).envs(env);
    let mut quiet = |_: &[u8]| {};
    let watch = stop.map(|stop| crate::process::Watch {
        stderr: &mut quiet,
        stop,
    });
    let out = crate::process::output_watched(cmd, None, limit, watch).await;
    let _ = std::fs::remove_file(&file);
    let out = out.map_err(|e| match e {
        crate::process::RunError::Timeout => ScriptError::Timeout(limit),
        e => ScriptError::Broken(e.to_string()),
    })?;
    if out.status.success() {
        return Ok(String::from_utf8_lossy(&out.stdout).into_owned());
    }
    // The last lines of output (stderr after stdout), enough to see why it failed.
    let text = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    let lines: Vec<&str> = text.lines().collect();
    let tail = lines[lines.len().saturating_sub(20)..].join("\n");
    Err(match out.status.code() {
        Some(code) => ScriptError::Exit(code, tail),
        None => ScriptError::Broken(tail),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::test_db;

    const FILE: &str = "scripts:\n  setup: |\n    bun install\n    cp \"$NEXUM_ROOT_PATH/.env\" .env\n  archive: docker compose down\nsetupAgentStartupPolicy: wait-for-setup\n";

    #[test]
    fn parse_reads_scripts_and_the_startup_policy() {
        let h = parse_repo_file(FILE).unwrap();
        assert_eq!(
            h.setup.as_deref(),
            Some("bun install\ncp \"$NEXUM_ROOT_PATH/.env\" .env\n")
        );
        assert_eq!(h.archive.as_deref(), Some("docker compose down"));
        assert_eq!(h.wait_for_setup, Some(true));
        let h = parse_repo_file("setupAgentStartupPolicy: start-immediately\n").unwrap();
        assert_eq!(h.wait_for_setup, Some(false));
    }

    #[test]
    fn parse_skips_invalid_fields_and_keeps_valid_siblings() {
        let h = parse_repo_file(
            "scripts:\n  setup: 5\n  archive: make clean\nsetupAgentStartupPolicy: later\nother: 1\n",
        )
        .unwrap();
        assert_eq!(h.setup, None);
        assert_eq!(h.archive.as_deref(), Some("make clean"));
        assert_eq!(h.wait_for_setup, None);
        // Blank scripts count as none; `scripts` that isn't a map is skipped.
        let h = parse_repo_file("scripts:\n  setup: \"  \"\n").unwrap();
        assert_eq!(h.setup, None);
        assert_eq!(
            parse_repo_file("scripts: hi\n").unwrap(),
            RepoHooks::default()
        );
        assert_eq!(parse_repo_file("").unwrap(), RepoHooks::default());
    }

    #[test]
    fn machines_need_both_commands_and_an_approval_of_their_own() {
        let h = parse_repo_file(
            "machines:\n  sandbox:\n    create: ./up.sh\n    destroy: ./down.sh\n  half:\n    create: ./up.sh\n  5: x\n",
        )
        .unwrap();
        let [m] = &h.machines[..] else {
            panic!("{:?}", h.machines);
        };
        assert_eq!(m.name, "sandbox");
        let plan = m.plan();
        assert_eq!(plan.script, "# create\n./up.sh\n\n# destroy\n./down.sh");
        assert!(!trusted(&plan, &HookSettings::default()));
        // Another `destroy` has to be approved again.
        let mut other = m.clone();
        other.destroy = "rm -rf ~".into();
        let settings = HookSettings {
            approved: vec![plan.hash.clone().unwrap()],
            ..HookSettings::default()
        };
        assert!(trusted(&plan, &settings) && !trusted(&other.plan(), &settings));
        assert!(!may_run(
            &other.plan(),
            &HookSettings::default(),
            plan.hash.as_deref()
        ));
        assert_eq!(parse_repo_file("machines: [1]\n").unwrap().machines, []);
    }

    #[test]
    fn parse_rejects_duplicate_keys_and_skips_oversized_strings() {
        assert!(parse_repo_file("scripts:\n  setup: a\n  setup: b\n").is_err());
        assert!(parse_repo_file("scripts: [\n").is_err());
        let big = "x".repeat(MAX_STRING + 1);
        let h = parse_repo_file(&format!("scripts:\n  setup: {big}\n  archive: ok\n")).unwrap();
        assert_eq!(h.setup, None);
        assert_eq!(h.archive.as_deref(), Some("ok"));
    }

    #[test]
    fn read_prefers_nexum_yaml_then_orca_yaml_and_refuses_huge_files() {
        let d = tempfile::tempdir().unwrap();
        assert_eq!(read_repo_file(d.path()).unwrap(), None);
        std::fs::write(d.path().join("orca.yaml"), "scripts:\n  setup: orca\n").unwrap();
        let (name, h) = read_repo_file(d.path()).unwrap().unwrap();
        assert_eq!(
            (name.as_str(), h.setup.as_deref()),
            ("orca.yaml", Some("orca"))
        );
        std::fs::write(d.path().join("nexum.yaml"), "scripts:\n  setup: nexum\n").unwrap();
        let (name, h) = read_repo_file(d.path()).unwrap().unwrap();
        assert_eq!(
            (name.as_str(), h.setup.as_deref()),
            ("nexum.yaml", Some("nexum"))
        );
        std::fs::write(
            d.path().join("nexum.yaml"),
            "#".repeat(MAX_FILE as usize + 1),
        )
        .unwrap();
        assert!(read_repo_file(d.path()).is_err());
    }

    #[test]
    fn plan_follows_the_command_source() {
        let file = RepoHooks {
            setup: Some("from-file".into()),
            ..Default::default()
        };
        let mut s = HookSettings::default();
        // No local script: the file's, which needs approval.
        let p = plan(HookKind::Setup, Some(&file), &s).unwrap();
        assert_eq!(p.script, "from-file");
        assert_eq!(p.file_script.as_deref(), Some("from-file"));
        assert_eq!(p.hash, Some(content_hash(HookKind::Setup, "from-file")));
        // A local script exists and no source was chosen: local only, no approval.
        s.local_setup = Some("local".into());
        let p = plan(HookKind::Setup, Some(&file), &s).unwrap();
        assert_eq!(
            (p.script.as_str(), p.file_script, p.hash),
            ("local", None, None)
        );
        s.source = Some(CommandSource::Both);
        assert_eq!(
            plan(HookKind::Setup, Some(&file), &s).unwrap().script,
            "from-file\nlocal"
        );
        s.source = Some(CommandSource::File);
        assert_eq!(
            plan(HookKind::Setup, Some(&file), &s).unwrap().script,
            "from-file"
        );
        s.source = Some(CommandSource::Local);
        assert_eq!(plan(HookKind::Setup, None, &s).unwrap().script, "local");
        // Nothing to run.
        assert_eq!(plan(HookKind::Archive, Some(&file), &s), None);
        assert_eq!(plan(HookKind::Setup, None, &HookSettings::default()), None);
    }

    #[test]
    fn approval_is_per_exact_content_unless_the_project_is_trusted() {
        let file = RepoHooks {
            setup: Some("a".into()),
            ..Default::default()
        };
        let mut s = HookSettings::default();
        let p = plan(HookKind::Setup, Some(&file), &s).unwrap();
        assert!(!trusted(&p, &s));
        s.approved.push(p.hash.clone().unwrap());
        assert!(trusted(&p, &s));
        // Changed content needs a new approval; the kind is part of the hash.
        let changed = RepoHooks {
            setup: Some("b".into()),
            ..Default::default()
        };
        assert!(!trusted(
            &plan(HookKind::Setup, Some(&changed), &s).unwrap(),
            &s
        ));
        assert_ne!(
            content_hash(HookKind::Setup, "a"),
            content_hash(HookKind::Archive, "a")
        );
        s.always_trust = true;
        assert!(trusted(
            &plan(HookKind::Setup, Some(&changed), &s).unwrap(),
            &s
        ));
        // Local-only plans never need approval.
        let local = HookSettings {
            local_setup: Some("x".into()),
            ..Default::default()
        };
        assert!(trusted(
            &plan(HookKind::Setup, None, &local).unwrap(),
            &local
        ));
    }

    #[test]
    fn a_run_once_approval_must_name_the_current_content() {
        let file = RepoHooks {
            setup: Some("a".into()),
            ..Default::default()
        };
        let s = HookSettings::default();
        let p = plan(HookKind::Setup, Some(&file), &s).unwrap();
        assert!(!may_run(&p, &s, None));
        assert!(!may_run(&p, &s, Some("stale")));
        assert!(may_run(&p, &s, p.hash.as_deref()));
    }

    #[test]
    fn the_local_wait_setting_wins_over_the_repo_file() {
        let file = RepoHooks {
            wait_for_setup: Some(true),
            ..Default::default()
        };
        let mut s = HookSettings::default();
        assert!(!wait_for_setup(None, &s));
        assert!(wait_for_setup(Some(&file), &s));
        s.wait_for_setup = Some(false);
        assert!(!wait_for_setup(Some(&file), &s));
    }

    #[test]
    fn env_vars_name_the_paths_for_nexum_orca_and_conductor() {
        let env = env_vars(Path::new("/code/app"), Path::new("/wt/fix-login"));
        let get = |k: &str| {
            env.iter()
                .find(|(n, _)| n == k)
                .map(|(_, v)| v.to_string_lossy().into_owned())
        };
        assert_eq!(get("NEXUM_ROOT_PATH").as_deref(), Some("/code/app"));
        assert_eq!(get("NEXUM_WORKTREE_PATH").as_deref(), Some("/wt/fix-login"));
        assert_eq!(get("NEXUM_WORKSPACE_NAME").as_deref(), Some("fix-login"));
        assert_eq!(get("ORCA_ROOT_PATH").as_deref(), Some("/code/app"));
        assert_eq!(get("ORCA_WORKTREE_PATH").as_deref(), Some("/wt/fix-login"));
        assert_eq!(
            get("CONDUCTOR_WORKSPACE_PATH").as_deref(),
            Some("/wt/fix-login")
        );
        assert_eq!(get("GHOSTX_ROOT_PATH").as_deref(), Some("/code/app"));
    }

    #[test]
    fn posix_runner_uses_sh_with_set_e_or_the_shebang_shell() {
        let f = Path::new("/tmp/r.sh");
        let (prog, args, text) = posix_runner("bun install\nbun run build\n", f);
        assert_eq!(prog, PathBuf::from("/bin/sh"));
        assert_eq!(args, vec![OsString::from("/tmp/r.sh")]);
        assert!(text.starts_with("set -e\n"), "{text}");
        assert!(text.contains("bun install\nbun run build"), "{text}");
        // A POSIX shell named by #! runs it, with its options replayed after set -e.
        let (prog, args, text) = posix_runner("#!/usr/bin/env bash -u\necho hi\n", f);
        assert_eq!(prog, PathBuf::from("/usr/bin/env"));
        assert_eq!(
            args,
            vec![OsString::from("bash"), OsString::from("/tmp/r.sh")]
        );
        assert!(text.starts_with("set -e\nset -u\n"), "{text}");
        assert!(!text.contains("#!"), "{text}");
        // Another interpreter runs the script as written.
        let (prog, args, text) = posix_runner("#!/usr/bin/env python3\nprint(1)\n", f);
        assert_eq!(prog, PathBuf::from("/usr/bin/env"));
        assert_eq!(
            args,
            vec![OsString::from("python3"), OsString::from("/tmp/r.sh")]
        );
        assert_eq!(text, "#!/usr/bin/env python3\nprint(1)\n");
    }

    #[test]
    fn windows_runner_calls_each_command_and_stops_on_errors() {
        let text = windows_runner("npm install\r\nrem a note\nif exist .env (\n  copy a b\n)\n");
        assert!(text.starts_with("@echo off\r\n"), "{text}");
        assert!(
            text.contains("call npm install\r\nif errorlevel 1 exit /b"),
            "{text}"
        );
        assert!(text.contains("rem a note\r\n"), "{text}");
        assert!(!text.contains("call rem"), "{text}");
        assert!(!text.contains("call if"), "{text}");
        // Inside a ( ) block commands are called, but the check waits for the block's end.
        assert!(
            text.contains("call copy a b\r\n)\r\nif errorlevel 1 exit /b"),
            "{text}"
        );
        let refused = windows_runner("#!/bin/bash\necho hi\n");
        assert!(refused.contains("exit /b 1"), "{refused}");
        assert!(!refused.contains("echo hi"), "{refused}");
    }

    #[test]
    fn settings_round_trip_and_go_with_their_project() {
        let (_d, db) = test_db();
        let p = super::super::add(&db, Path::new("/code/a")).unwrap();
        assert_eq!(settings(&db, p.id).unwrap(), HookSettings::default());
        let s = HookSettings {
            setup_policy: SetupPolicy::Ask,
            wait_for_setup: Some(true),
            source: Some(CommandSource::Both),
            local_setup: Some("make".into()),
            local_archive: None,
            always_trust: false,
            approved: vec!["h".into()],
            shared_paths: vec![".env".into()],
            base_ref: None,
            cleanup: crate::cleanup::ProjectCleanup::Custom,
            cleanup_rules: crate::cleanup::CleanupRules {
                merged: true,
                ..Default::default()
            },
            repos: vec![RepoSettings {
                name: "api".into(),
                remote: Some("fork".into()),
                ..Default::default()
            }],
            format: crate::formatter::FormatSettings {
                on: true,
                command: "fmt ${file}".into(),
                files: "*.ts".into(),
            },
        };
        save_settings(&db, p.id, &s).unwrap();
        assert_eq!(settings(&db, p.id).unwrap(), s);
        super::super::remove(&db, p.id).unwrap();
        let rows: i64 = db
            .with(|c| c.query_row("SELECT count(*) FROM project_hooks", [], |r| r.get(0)))
            .unwrap();
        assert_eq!(rows, 0);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn run_archive_reports_a_failing_script_and_its_output() {
        let d = tempfile::tempdir().unwrap();
        run_archive("touch done", d.path(), d.path()).await.unwrap();
        assert!(d.path().join("done").exists());
        let e = run_archive("echo no such service: db\nexit 3", d.path(), d.path())
            .await
            .unwrap_err();
        assert!(e.contains("no such service: db"), "{e}");
        // set -e: a failing line stops the script.
        let e = run_archive("false\ntouch after", d.path(), d.path()).await;
        assert!(e.is_err());
        assert!(!d.path().join("after").exists());
        // The environment names the worktree.
        run_archive("echo \"$NEXUM_WORKTREE_PATH\" > where", d.path(), d.path())
            .await
            .unwrap();
        let w = std::fs::read_to_string(d.path().join("where")).unwrap();
        assert_eq!(w.trim(), d.path().to_string_lossy());
    }
}
