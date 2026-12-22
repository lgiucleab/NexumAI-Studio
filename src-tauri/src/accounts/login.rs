//! Sign-in and status for every provider, always through the official CLI:
//! the login runs in the built-in terminal, and the status comes from the
//! CLI's own status command where it has one. The others
//! have none, and Nexum never looks at where a CLI keeps its login (rule 2), so
//! their status is unknown.

use super::claude::{self, AccountStatus, LaunchSpec};
use crate::adapters::agents::spec;
use crate::adapters::discovery::account_env;
use crate::adapters::{AccountRef, AdapterError, ClientKind};
use crate::process::{RunError, output_within};
use std::ffi::OsString;
use std::path::Path;
use std::time::Duration;

/// How long a status command may take.
const STATUS_TIMEOUT: Duration = Duration::from_secs(10);

/// The command that signs `account` in, to run in the built-in terminal.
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
            let out = output_within(cmd, None, STATUS_TIMEOUT)
                .await
                .map_err(|e| match e {
                    RunError::Timeout => AdapterError::Protocol("login status timed out".into()),
                    RunError::Spawn(e) | RunError::Io(e) => AdapterError::Spawn(e.to_string()),
                })?;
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
