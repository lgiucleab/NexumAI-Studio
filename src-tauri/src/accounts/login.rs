//! Sign-in and status for every provider, always through the official CLI:
//! the login runs in the built-in terminal, or hidden where it only opens the
//! browser (Claude Code), and the status comes from the CLI's own status
//! command where it has one. The others
//! have none, and Nexum never looks at where a CLI keeps its login (rule 2), so
//! their status is unknown.

use super::claude::{self, AccountStatus, LaunchSpec};
use crate::adapters::agents::spec;
use crate::adapters::discovery::account_env;
use crate::adapters::{AccountRef, AdapterError, ClientKind};
use crate::process::{StopSignal, raised, spawn_tree};
use std::ffi::OsString;
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

/// The command that signs `account` in.
/// A CLI without a login subcommand asks when it starts.
pub fn login_command(cli: &Path, account: &AccountRef) -> LaunchSpec {
    LaunchSpec {
        program: cli.to_path_buf(),
        args: spec(account.client)
            .login
            .iter()
            .map(OsString::from)
            .collect(),
        env: account_env(account.client, cli, account.config_dir.as_deref()),
    }
}

/// How long a hidden sign-in waits for the user to finish in the browser.
pub const SIGN_IN_LIMIT: Duration = Duration::from_secs(600);

/// Runs a [`login_command`] with no window: the CLI opens the browser and keeps the login itself.
/// True when it says it worked; false when it failed, took longer than `limit` or was stopped.
/// What it prints (a sign-in link) is never read (rule 2).
pub async fn sign_in(
    spec: LaunchSpec,
    stop: StopSignal,
    limit: Duration,
) -> Result<bool, AdapterError> {
    let mut cmd = tokio::process::Command::new(&spec.program);
    cmd.args(&spec.args)
        .envs(spec.env)
        .current_dir(crate::commands::home_dir())
        // Held open below: a closed input can end the CLI before the browser answers.
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    let mut child = spawn_tree(cmd).map_err(AdapterError::spawn)?;
    let _input = child.stdin().take();
    let ended = tokio::select! {
        status = child.wait() => Some(status.map_err(AdapterError::Io)?.success()),
        () = tokio::time::sleep(limit) => None,
        () = raised(stop) => None,
    };
    match ended {
        Some(worked) => {
            // The job would close with us, and with it a browser the CLI had to start.
            #[cfg(windows)]
            std::mem::forget(child);
            Ok(worked)
        }
        None => {
            let _ = child.start_kill();
            let _ = child.wait().await;
            Ok(false)
        }
    }
}

/// Asks the CLI whether `account` is signed in. `None` means the CLI cannot
/// tell (all but Claude Code and Codex). `extra_env` is for tests.
pub async fn auth_status(
    cli: &Path,
    account: &AccountRef,
    extra_env: &[(OsString, OsString)],
) -> Result<Option<AccountStatus>, AdapterError> {
    match account.client {
        ClientKind::Claude => claude::auth_status(cli, account, extra_env).await.map(Some),
        ClientKind::Codex => {
            let mut cmd = tokio::process::Command::new(cli);
            cmd.args(["login", "status"])
                .envs(account_env(
                    account.client,
                    cli,
                    account.config_dir.as_deref(),
                ))
                .envs(extra_env.iter().cloned());
            let out = claude::status_output(cmd, account).await?;
            // Codex prints its status on stderr; read both streams.
            let text = format!(
                "{}{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            );
            Ok(Some(parse_codex_status(&text, out.status.success())))
        }
        _ => Ok(None),
    }
}

/// Reads `codex login status` output ("Logged in using ChatGPT", "Logged in
/// using an API key - sk-…", "Not logged in"). Only the method's kind is
/// kept: anything after it (a masked key) is dropped.
pub fn parse_codex_status(text: &str, exit_ok: bool) -> AccountStatus {
    let line = text
        .lines()
        .map(str::trim)
        .find(|l| l.starts_with("Logged in"));
    match line {
        Some(l) if exit_ok => {
            let rest = l.trim_start_matches("Logged in").trim_start();
            let rest = rest.strip_prefix("using").unwrap_or(rest).trim();
            let method = if rest.contains("API key") {
                Some("API key".to_string())
            } else {
                // e.g. "ChatGPT"; cut at a separator so nothing extra leaks.
                rest.split(" - ")
                    .next()
                    .map(str::trim)
                    .filter(|m| !m.is_empty())
                    .map(String::from)
            };
            AccountStatus {
                signed_in: true,
                method,
            }
        }
        _ => AccountStatus {
            signed_in: false,
            method: None,
        },
    }
}
