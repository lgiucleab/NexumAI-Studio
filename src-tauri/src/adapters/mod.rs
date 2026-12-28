//! The adapter layer: every agent CLI behind a common interface, so sessions,
//! UI and storage never care which CLI is running. Claude Code, Codex and Pi
//! have an adapter each; all others share the ACP one. `agents` holds what
//! differs between them.
//!
//! The spec's single trait is split in two: `AgentAdapter` knows how to start
//! a CLI, `AgentSession` controls one running process. One adapter spawns many
//! sessions (one per account × project).

pub mod acp;
pub mod acp_agent;
pub mod agents;
pub(crate) mod child;
pub mod claude;
pub mod codex;
pub mod discovery;
pub mod install;
pub mod limit;
mod line_diff;
pub mod mcp;
pub mod mcp_apps;
pub mod models;
pub mod pi;
pub mod pty;
pub mod update;

use crate::accounts::claude::LaunchSpec;
use crate::events::{AgentEvent, GoalStep, PermissionDecision, PlanAnswer, UsageInfo};
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use uuid::Uuid;

/// Which official CLI a session uses.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum ClientKind {
    Claude,
    Codex,
    Gemini,
    OpenCode,
    Copilot,
    Cursor,
    Grok,
    Droid,
    Kiro,
    Antigravity,
    Kimi,
    Qwen,
    Kilo,
    Goose,
    Auggie,
    Hermes,
    Mimo,
    Dsh,
    Pi,
    Omp,
}

/// The minimum an adapter needs to know about an account to launch its CLI.
#[derive(Debug, Clone)]
pub struct AccountRef {
    pub id: Uuid,
    pub client: ClientKind,
    /// The account's config folder. `None` means the CLI's own default folder
    /// (e.g. the user's existing `~/.claude` login), so no isolation variable is set.
    pub config_dir: Option<PathBuf>,
}

impl AccountRef {
    /// The host it is signed in on; None for an account of this computer.
    pub fn host(&self) -> Option<Uuid> {
        self.config_dir.as_deref().and_then(crate::ssh::place::host)
    }
}

/// Per-session launch options.
#[derive(Debug, Clone, Default)]
pub struct SpawnOptions {
    pub model: Option<String>,
    /// CLI conversation id to resume (`--resume <id>` for Claude).
    pub resume: Option<String>,
    /// With `resume`: continue in a new conversation that starts as a copy
    /// of it (`--fork-session` for Claude), leaving the original untouched.
    pub fork: bool,
    /// With `fork`: the copy ends at this [`AgentEvent::Point`] ("Rewind to here").
    pub at: Option<String>,
    pub permission_mode: Option<String>,
    /// Reasoning effort (`--effort` for Claude: low … max). None = the CLI's default.
    pub effort: Option<String>,
    pub extra_args: Vec<String>,
    /// More variables for the CLI: which chat it is, for the `nexum` command.
    pub extra_env: Vec<(OsString, OsString)>,
    /// The CLI view's first message (Claude, Codex); the chat sends its own.
    pub prompt: Option<String>,
    /// Set: the CLI goes on while the app is closed.
    pub keep: Option<child::Keep>,
}

/// What an adapter can do, so the UI can hide what does not apply.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct Capabilities {
    pub chat: bool,
    pub permissions: bool,
    pub usage: bool,
    pub resume: bool,
    /// True when the client has no reliable chat mode and runs in a PTY instead.
    pub terminal_only: bool,
}

/// What happened to a message sent while a turn was running.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Steer {
    /// It joined the running turn: one `TurnEnd` covers both.
    Joined,
    /// It gets a turn, and a `TurnEnd`, of its own.
    OwnTurn,
}

/// The event for a permission request the CLI no longer waits for.
fn taken_back(id: String) -> AgentEvent {
    AgentEvent::PermissionAnswered {
        id,
        decision: PermissionDecision::Deny,
        automatic: false,
        answers: vec![],
    }
}

/// A running session plus the stream of its normalized events.
/// The receiver is handed out once, at spawn, so exactly one consumer owns it.
pub struct Spawned {
    pub session: Box<dyn AgentSession>,
    pub events: tokio::sync::mpsc::Receiver<AgentEvent>,
}

/// Errors an adapter can report.
#[derive(Debug, thiserror::Error)]
pub enum AdapterError {
    #[error("{0:?} CLI not found")]
    CliNotFound(ClientKind),
    /// The user's organization doesn't let it start (`policy.rs`).
    #[error("{0:?} is not allowed by the organization")]
    NotAllowed(ClientKind),
    #[error("failed to start the CLI: {0}")]
    Spawn(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
    /// The CLI is older than the oldest version whose chat works.
    #[error("{client:?} {found} is too old, it needs {needed}")]
    TooOld {
        client: ClientKind,
        found: String,
        needed: &'static str,
    },
    #[error("unexpected CLI output: {0}")]
    Protocol(String),
    /// The host the chat's folder is on is not connected.
    #[error("the host is not connected")]
    HostAway,
    /// The app closes, and the CLI goes on without it.
    #[error("the app closes")]
    Left,
    #[error("not supported by this client: {0}")]
    Unsupported(&'static str),
}

impl AdapterError {
    /// The CLI could not be started.
    pub fn spawn(e: std::io::Error) -> Self {
        match e.kind() {
            std::io::ErrorKind::NotConnected => Self::HostAway,
            _ => Self::Spawn(e.to_string()),
        }
    }
}

/// The command that opens `client`'s own terminal screen, on the conversation
/// in `options.resume` when the CLI can reopen one by id.
fn interactive_spec(
    client: ClientKind,
    cli_override: Option<&Path>,
    account: &AccountRef,
    options: &SpawnOptions,
    extra_env: &[(OsString, OsString)],
) -> Result<LaunchSpec, AdapterError> {
    crate::policy::check(client)?;
    let spec = agents::spec(client);
    let cli = match spec.tui {
        Some(tui) if account.host().is_some() => tui.into(),
        Some(tui) => {
            discovery::find_program(tui, cli_override).ok_or(AdapterError::CliNotFound(client))?
        }
        None => discovery::cli_of(account, cli_override)?,
    };
    let mut env = discovery::account_env(client, &cli, account.config_dir.as_deref());
    env.extend(extra_env.iter().cloned());
    let args = match (&options.resume, spec.resume) {
        (Some(id), Some(agents::Resume::Arg(flag))) => vec![flag.into(), id.into()],
        (Some(id), Some(agents::Resume::Joined(flag))) => vec![format!("{flag}={id}").into()],
        _ => vec![],
    };
    Ok(LaunchSpec {
        program: cli,
        args,
        env,
    })
}

/// Knows how to launch one kind of CLI.
#[async_trait]
pub trait AgentAdapter: Send + Sync {
    /// Static capabilities of this client.
    fn supports(&self) -> Capabilities;
    /// Launches the CLI for `account` in `project_dir`.
    async fn spawn(
        &self,
        account: &AccountRef,
        project_dir: &Path,
        options: SpawnOptions,
    ) -> Result<Spawned, AdapterError>;
    /// Goes on with a CLI that ran in `project_dir` without the app; `memory` is what
    /// [`AgentSession::memory`] last said.
    async fn rejoin(
        &self,
        _piped: child::Piped,
        _project_dir: &Path,
        _memory: serde_json::Value,
    ) -> Result<Spawned, AdapterError> {
        Err(AdapterError::Unsupported("going on without the app"))
    }
    /// The command that runs the CLI interactively (the CLI view) for
    /// `account`, with the same options; `new_id` names a new conversation.
    fn interactive(
        &self,
        account: &AccountRef,
        options: &SpawnOptions,
        new_id: Option<&str>,
    ) -> Result<LaunchSpec, AdapterError>;
    /// Runs the CLI once, non-interactively, in `dir`: `prompt` as the
    /// instruction, `stdin` as its input, on `model` (None = the CLI's default).
    /// Returns the reply text, trimmed.
    async fn one_shot(
        &self,
        account: &AccountRef,
        dir: &Path,
        model: Option<&str>,
        prompt: &str,
        stdin: &str,
    ) -> Result<String, AdapterError>;
}

/// Controls one running CLI process.
#[async_trait]
pub trait AgentSession: Send {
    /// Sends a user message (and optional attachment paths).
    async fn send_message(
        &mut self,
        text: &str,
        attachments: &[PathBuf],
    ) -> Result<(), AdapterError>;
    /// Sends a user message while a turn is running. CLIs that can't take one
    /// mid-turn stop that turn first.
    async fn steer(&mut self, text: &str, attachments: &[PathBuf]) -> Result<Steer, AdapterError>;
    /// Answers a `PermissionRequest` event.
    async fn answer_permission(
        &mut self,
        id: &str,
        decision: PermissionDecision,
    ) -> Result<(), AdapterError>;
    /// Answers a `PermissionRequest` whose tool is `QUESTION_TOOL`: one list per question, in
    /// order, empty for a skipped one. Only CLIs that ask need it.
    async fn answer_question(
        &mut self,
        id: &str,
        _answers: &[Vec<String>],
    ) -> Result<(), AdapterError> {
        Err(AdapterError::Protocol(format!("no open question {id}")))
    }
    /// Answers a `PermissionRequest` whose tool is `PLAN_TOOL`. Only Claude has it.
    async fn answer_plan(&mut self, id: &str, _answer: &PlanAnswer) -> Result<(), AdapterError> {
        Err(AdapterError::Protocol(format!("no open plan {id}")))
    }
    /// Sets, pauses, goes on with or removes the goal it works towards by itself. Only Codex has it.
    async fn goal(&mut self, _step: GoalStep) -> Result<(), AdapterError> {
        Err(AdapterError::Unsupported("goals"))
    }
    /// The CLI's MCP servers, for `/mcp`; `None` when it can't tell.
    fn mcp(&self) -> Option<mcp::McpHandle> {
        None
    }
    /// The CLI's process on this computer; `None` on a host.
    fn pid(&self) -> Option<u32> {
        None
    }
    /// What [`AgentAdapter::rejoin`] needs; `None` when the CLI can't go on without the app.
    fn memory(&self) -> Option<child::Memory> {
        None
    }
    /// How many of the last messages sent the CLI has not read yet; `None` when it can't tell.
    fn unread(&self) -> Option<usize> {
        None
    }
    /// Latest limits data seen in this session, if any.
    fn usage(&self) -> Option<UsageInfo>;
    /// Stops the current turn without ending the session.
    async fn interrupt(&mut self) -> Result<(), AdapterError>;
    /// Ends the session and makes sure the child process is gone.
    async fn shutdown(&mut self) -> Result<(), AdapterError>;
}
