//! The models an account's CLI offers, asked of the CLI itself, so a new model shows up with no
//! new version of Nexum. No message is sent and nothing is spent: Claude Code lists them in its
//! answer to `initialize`, Codex in `model/list`. The other CLIs name theirs when a chat starts.

use super::child::{self, Next};
use super::{AccountRef, AdapterError, ClientKind};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::ffi::OsString;
use std::path::Path;
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

/// How long the CLI may take to answer.
const LIMIT: Duration = Duration::from_secs(15);

/// Model ids, as the CLI's `--model` takes them, in the CLI's own order.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct ModelList {
    /// The newest of each kind: the menu's main rows.
    pub main: Vec<String>,
    /// Older ones, under "More models".
    pub more: Vec<String>,
}

/// Asks `account`'s CLI for its models; None when that CLI can't be asked.
/// `cli_override` and `extra_env` are for tests.
pub async fn list(
    account: &AccountRef,
    cli_override: Option<&Path>,
    extra_env: &[(OsString, OsString)],
) -> Result<Option<ModelList>, AdapterError> {
    let client = account.client;
    let (args, asks): (&[&str], Vec<Value>) = match client {
        ClientKind::Claude => (
            // No settings and no MCP servers: only the list is wanted.
            &[
                "-p",
                "--input-format",
                "stream-json",
                "--output-format",
                "stream-json",
                "--verbose",
                "--strict-mcp-config",
                "--setting-sources",
                "",
            ],
            vec![json!({"type": "control_request", "request_id": "models",
                "request": {"subtype": "initialize"}})],
        ),
        ClientKind::Codex => (
            &["app-server"],
            vec![
                json!({"id": 1, "method": "initialize", "params": {"clientInfo": {"name": "nexum",
                    "title": "NexumAI Studio", "version": env!("CARGO_PKG_VERSION")}}}),
                json!({"method": "initialized"}),
                json!({"id": 2, "method": "model/list", "params": {}}),
            ],
        ),
        _ => return Ok(None),
    };
    let (cli, env) = child::cli_and_env(client, cli_override, account, extra_env)?;
    let mut cmd = Command::new(&cli);
    cmd.args(args).envs(env).current_dir(match account.host() {
        Some(host) => crate::ssh::place::root(host),
        None => crate::commands::home_dir(),
    });
    let mut run = child::start(cmd, None).await?;
    let answer = tokio::time::timeout(LIMIT, async {
        for ask in &asks {
            run.stdin.write_all(format!("{ask}\n").as_bytes()).await?;
        }
        run.stdin.flush().await?;
        let mut line = Vec::new();
        while run.stdout.next(&mut line).await == Next::Line {
            let found = serde_json::from_slice::<Value>(&line)
                .ok()
                .and_then(|v| match client {
                    ClientKind::Claude => claude(&v),
                    _ => codex(&v),
                });
            if found.is_some() {
                return Ok(found);
            }
        }
        Ok::<_, std::io::Error>(None)
    })
    .await;
    let _ = run.child.lock().await.start_kill();
    Ok(answer
        .map_err(|_| AdapterError::Protocol("the model list timed out".into()))?
        .map_err(AdapterError::Io)?
        .filter(|l| !l.main.is_empty() || !l.more.is_empty()))
}

/// Claude's list: the newest version of each family is a main one, in the CLI's own order. An alias
/// ("opus") counts as the model it stands for, which may not be the newest: Claude Code lists a new
/// model by its full id before it moves the alias.
fn claude(answer: &Value) -> Option<ModelList> {
    if answer["type"] != "control_response" {
        return None;
    }
    let mut ids: Vec<&str> = Vec::new();
    for m in answer["response"]["response"]["models"].as_array()? {
        let Some(value) = m["value"].as_str().filter(|v| *v != "default") else {
            continue;
        };
        let id = match m["resolvedModel"].as_str() {
            Some(id) if !value.starts_with("claude-") => id,
            _ => value,
        };
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    let mut main: Vec<&str> = Vec::new();
    for &id in &ids {
        let (family, version) = claude_version(id);
        match main.iter_mut().find(|m| claude_version(m).0 == family) {
            Some(newest) if claude_version(newest).1 < version => *newest = id,
            Some(_) => {}
            None => main.push(id),
        }
    }
    let more = ids.iter().filter(|id| !main.contains(id));
    Some(ModelList {
        more: more.map(|id| id.to_string()).collect(),
        main: main.iter().map(|id| id.to_string()).collect(),
    })
}

/// `claude-opus-5-6` → ("opus", [5, 6]); a date at the end is no part of the version.
fn claude_version(id: &str) -> (&str, Vec<u32>) {
    let name = id.strip_prefix("claude-").unwrap_or(id);
    let (family, version) = name.split_once('-').unwrap_or((name, ""));
    let numbers = version.split('-').map_while(|n| n.parse().ok());
    (family, numbers.take_while(|n| *n < 1000).collect())
}

/// Codex's list (newest first), without the models it hides. `gpt-6.2-sol` is the newest "sol";
/// an earlier one, or one with no such name, is an older model.
fn codex(answer: &Value) -> Option<ModelList> {
    if answer["id"] != 2 {
        return None;
    }
    let kind = |id: &str| {
        id.strip_prefix("gpt-")?
            .split_once('-')
            .map(|k| k.1.to_string())
    };
    let mut kinds = Vec::new();
    let (main, more) = shown(&answer["result"]).into_iter().partition(|id| {
        let new = kind(id).filter(|k| !kinds.contains(k));
        let is_new = new.is_some();
        kinds.extend(new);
        is_new
    });
    Some(ModelList { main, more })
}

/// The ids in a `model/list` answer that Codex does not hide.
pub(super) fn shown(result: &Value) -> Vec<String> {
    let all = result["data"].as_array().into_iter().flatten();
    all.filter(|m| m["hidden"] != true)
        .filter_map(|m| m["model"].as_str().map(String::from))
        .collect()
}
