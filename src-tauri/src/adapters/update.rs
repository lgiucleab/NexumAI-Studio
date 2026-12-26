//! Keeps the agents current: runs a CLI's own update command (`claude update`, `opencode upgrade`)
//! when that CLI isn't running, so new models arrive without the user doing anything. Settings →
//! General turns it off.

use super::agents::AGENTS;
use super::discovery::{account_env, find_cli};
use super::{ClientKind, child};
use crate::process::output_within;
use std::path::Path;
use std::time::Duration;
use tokio::process::Command;

/// How an agent's update went.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Updated,
    /// It had the newest version.
    Current,
    /// Left alone, because it is running.
    Busy,
    Failed,
}

/// One agent's update.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, specta::Type)]
pub struct AgentUpdate {
    pub client: ClientKind,
    pub outcome: Outcome,
}

/// How long an update may take; it downloads the whole CLI.
const LIMIT: Duration = Duration::from_secs(10 * 60);

/// One round of updates at a time.
static UPDATING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Whether `names`, one program per line, has `binary`. A copy inside another app's bundle is that
/// app's own and isn't touched by an update.
fn has(names: &str, binary: &str) -> bool {
    names
        .lines()
        .map(|l| {
            l.trim()
                .split("\",\"")
                .next()
                .unwrap_or_default()
                .trim_matches('"')
        })
        .filter(|p| !p.contains(".app/Contents/"))
        .filter_map(|p| Path::new(p).file_name()?.to_str())
        .any(|n| n.strip_suffix(".exe").unwrap_or(n) == binary)
}

/// The names of the programs on this computer, one per line; `None` when they can't be listed.
async fn programs() -> Option<String> {
    let mut cmd = if cfg!(windows) {
        let mut c = Command::new("tasklist");
        c.args(["/FO", "CSV", "/NH"]);
        c
    } else {
        let mut c = Command::new("ps");
        c.args(["-axo", "comm="]);
        c
    };
    cmd.kill_on_drop(true);
    let out = output_within(cmd, None, Duration::from_secs(5))
        .await
        .ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Updates every installed agent that has an update command, is allowed here, and isn't running
/// (`busy` says which ones a chat uses); says how each went. Nothing while a round is on its way.
// shortcut: a chat started during the update may meet a CLI half replaced and has to be sent
// again; hold new chats back if that ever shows.
pub async fn update_all(busy: &[ClientKind]) -> Vec<AgentUpdate> {
    let Ok(_one) = UPDATING.try_lock() else {
        return vec![];
    };
    let mut done = Vec::new();
    for a in AGENTS.iter().filter(|a| !a.update.is_empty()) {
        if crate::policy::check(a.client).is_err() {
            continue;
        }
        let Some(cli) = find_cli(a.client, None) else {
            continue;
        };
        let mut said = |outcome| {
            done.push(AgentUpdate {
                client: a.client,
                outcome,
            })
        };
        // Unlisted counts as running.
        if busy.contains(&a.client) || programs().await.is_none_or(|p| has(&p, a.binary)) {
            said(Outcome::Busy);
            continue;
        }
        let env = account_env(a.client, &cli, None);
        let before = child::version(a.client, &cli, &env).await;
        let mut cmd = Command::new(&cli);
        cmd.args(a.update)
            .envs(env.iter().map(|(k, v)| (k, v)))
            .current_dir(std::env::temp_dir());
        // One that fails (no network, no rights) keeps the version it has; the next round tries again.
        let out = output_within(cmd, None, LIMIT).await;
        if child::version(a.client, &cli, &env).await != before {
            said(Outcome::Updated);
        } else if out.is_ok_and(|o| o.status.success()) {
            said(Outcome::Current);
        } else {
            crate::app_log::note(a.binary, "update failed", None);
            said(Outcome::Failed);
        }
    }
    done
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_agent_updates_only_with_the_words_its_own_help_shows() {
        let with = AGENTS.iter().filter(|a| !a.update.is_empty());
        assert_eq!(
            with.map(|a| (a.client, a.update)).collect::<Vec<_>>(),
            [
                (ClientKind::Claude, ["update"].as_slice()),
                (ClientKind::Codex, ["update"].as_slice()),
                (ClientKind::OpenCode, ["upgrade"].as_slice())
            ]
        );
    }

    #[test]
    fn a_running_cli_is_found_by_its_name() {
        assert!(has("/bin/zsh\nclaude\n", "claude"));
        assert!(has("/Users/me/.bun/bin/codex\n", "codex"));
        assert!(has("\"claude.exe\",\"4242\",\"Console\"\r\n", "claude"));
        assert!(!has("/bin/zsh\nclaude-helper\n", "claude"));
        assert!(!has("", "claude"));
    }

    #[test]
    fn another_apps_own_copy_does_not_count() {
        let theirs = "/Users/me/Library/Application Support/X/claude.app/Contents/MacOS/claude\n";
        assert!(!has(theirs, "claude"));
        assert!(has(&format!("{theirs}claude\n"), "claude"));
    }
}
