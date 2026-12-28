//! Claude Code adapter. Runs `claude -p` in stream-json mode (one long-lived
//! process per session, several turns over stdin) and translates its JSON
//! lines into normalized [`AgentEvent`]s.
//!
//! Format notes (Claude Code 2.1.330, recorded in `tests/fixtures/claude/`):
//! - `system/init` carries the `session_id` that `--resume` needs.
//! - With `--include-partial-messages`, text arrives as `stream_event`
//!   `content_block_delta`/`text_delta`; the later full `assistant` message
//!   repeats it, so assistant *text* is ignored to avoid duplicates, while its
//!   complete `tool_use` blocks become `ToolCall`s.
//! - `user` messages carry `tool_result` blocks plus a `tool_use_result`
//!   object with a `structuredPatch` for file edits.
//! - `rate_limit_event` carries the five-hour and seven-day windows.
//! - `result` ends a turn.
//! - With `--permission-prompt-tool stdio`, permission prompts arrive as
//!   `control_request` (`subtype: "can_use_tool"`) and are answered with a
//!   `control_response` line on stdin.

use super::child::{self, Next, Piped, SharedChild, Wire, exit_code, for_each_line};
use super::mcp::McpHandle;
use super::{
    AccountRef, AdapterError, AgentAdapter, AgentSession, Capabilities, ClientKind, SpawnOptions,
    Spawned, Steer, discovery,
};
use crate::events::{
    AgentEvent, BackgroundEnd, BackgroundKind, PermissionDecision, PlanAnswer, UsageInfo,
};
use crate::process::{RunError, output_within};
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tokio::sync::mpsc;

/// Launches Claude Code sessions.
#[derive(Debug, Clone, Default)]
pub struct ClaudeAdapter {
    /// Explicit path to the `claude` executable (user setting); `None` = discovery.
    pub cli_override: Option<PathBuf>,
    /// Extra environment for the child process (used by tests; never credentials).
    pub extra_env: Vec<(OsString, OsString)>,
}

#[async_trait]
impl AgentAdapter for ClaudeAdapter {
    fn supports(&self) -> Capabilities {
        Capabilities {
            chat: true,
            permissions: true,
            usage: true,
            resume: true,
            terminal_only: false,
        }
    }

    fn interactive(
        &self,
        account: &AccountRef,
        options: &SpawnOptions,
        new_id: Option<&str>,
    ) -> Result<crate::accounts::claude::LaunchSpec, AdapterError> {
        let cli = discovery::cli_of(account, self.cli_override.as_deref())?;
        let mut env = child_env(&cli, account);
        env.extend(self.extra_env.iter().cloned());
        Ok(crate::accounts::claude::LaunchSpec {
            args: interactive_args(options, new_id),
            program: cli,
            env,
        })
    }

    async fn one_shot(
        &self,
        account: &AccountRef,
        dir: &Path,
        model: Option<&str>,
        prompt: &str,
        stdin: &str,
    ) -> Result<String, AdapterError> {
        let cli = discovery::cli_of(account, self.cli_override.as_deref())?;
        let mut cmd = tokio::process::Command::new(&cli);
        cmd.args(one_shot_args(prompt, model))
            .current_dir(dir)
            .envs(child_env(&cli, account))
            .envs(self.extra_env.iter().map(|(k, v)| (k, v)));
        // Past the limit the whole tree goes: on Windows the real CLI is a
        // grandchild of the npm shim, and would otherwise keep using the account.
        let out = output_within(cmd, Some(stdin.into()), ONE_SHOT_TIMEOUT)
            .await
            .map_err(|e| match e {
                RunError::Io(e) => AdapterError::Io(e),
                RunError::Timeout => AdapterError::Spawn("the CLI took too long".into()),
                RunError::Spawn(e) => AdapterError::spawn(e),
            })?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(AdapterError::Spawn(err));
        }
        // Windows replies may end lines with \r\n; commit messages use \n.
        Ok(String::from_utf8_lossy(&out.stdout)
            .replace("\r\n", "\n")
            .trim()
            .to_string())
    }

    async fn spawn(
        &self,
        account: &AccountRef,
        project_dir: &Path,
        options: SpawnOptions,
    ) -> Result<Spawned, AdapterError> {
        let cli = discovery::cli_of(account, self.cli_override.as_deref())?;
        let mut cmd = build_command(&cli, account, project_dir, &options);
        cmd.envs(options.extra_env.iter().map(|(k, v)| (k, v)));
        cmd.envs(self.extra_env.iter().map(|(k, v)| (k, v)));
        let piped = child::start(cmd, options.keep).await?;
        Ok(follow(piped, State::default(), false))
    }

    async fn rejoin(
        &self,
        piped: Piped,
        _project_dir: &Path,
        memory: Value,
    ) -> Result<Spawned, AdapterError> {
        Ok(follow(piped, child::recall(memory)?, true))
    }
}

/// What the reader keeps for the session.
#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct State {
    /// Open permission requests: request id → tool input.
    pending: HashMap<String, Value>,
    /// The last message Claude itself wrote, which a rewound conversation can end at.
    last: Option<String>,
    /// Ids of the messages sent that Claude has not started on, in order.
    unread: Vec<String>,
    /// This Claude says when it starts on a message (older ones don't).
    tells: bool,
}

impl State {
    /// Notes what Claude says about a message: anything but `queued` means it waits no more.
    fn heard(&mut self, line: &str) {
        // Most lines are streamed pieces: only the few that can match are parsed again.
        if !line.contains(r#""command_lifecycle""#) {
            return;
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            return;
        };
        if v["type"] == "command_lifecycle" {
            self.tells = true;
            if v["state"] != "queued" {
                self.unread.retain(|id| v["command_uuid"] != id.as_str());
            }
        }
    }
}

/// Talks to a running CLI, which `again` says is one that ran without the app.
fn follow(piped: Piped, state: State, again: bool) -> Spawned {
    let Piped {
        child,
        stdin,
        stdout,
        stderr,
    } = piped;
    let wire = if again {
        Wire::again(stdin)
    } else {
        Wire::new(stdin)
    };
    let (tx, rx) = mpsc::channel(256);
    let usage = Arc::new(Mutex::new(None));
    let state = Arc::new(Mutex::new(state));

    // stdout → normalized events. Usage is cached so `usage()` can answer
    // without the caller tracking events; permission inputs are kept because
    // an "allow" reply must echo the tool input back to the CLI. When stdout
    // closes, the CLI is gone: report its exit so the UI never waits forever.
    let (out_tx, out_usage, out_state, out_child, out_wire) = (
        tx.clone(),
        usage.clone(),
        state.clone(),
        child.clone(),
        wire.clone(),
    );
    tokio::spawn(async move {
        let end = for_each_line(
            stdout,
            |line| {
                settle(&out_wire, line);
                let mut events = parse_line(line);
                let mut state = out_state.lock().unwrap();
                state.heard(line);
                if let Some(id) = point(line) {
                    state.last = Some(id);
                }
                // Known just before the turn ends, so the session keeps it with the turn.
                if let (Some(id), Some(i)) = (
                    &state.last,
                    events
                        .iter()
                        .position(|e| matches!(e, AgentEvent::TurnEnd { .. })),
                ) {
                    events.insert(i, AgentEvent::Point { id: id.clone() });
                }
                for event in &events {
                    match event {
                        AgentEvent::Usage(u) => *out_usage.lock().unwrap() = Some(u.clone()),
                        AgentEvent::PermissionRequest { id, input, .. } => {
                            state.pending.insert(id.clone(), input.clone());
                        }
                        _ => {}
                    }
                }
                events
            },
            &out_tx,
        )
        .await;
        out_wire.end(&end);
        if end == Next::Left {
            return;
        }
        let code = exit_code(&out_child).await;
        let _ = out_tx.send(AgentEvent::Exited { code }).await;
    });
    // stderr → Error events, so CLI warnings and crashes are visible.
    tokio::spawn(async move {
        for_each_line(
            stderr,
            |line| {
                if line.trim().is_empty() {
                    vec![]
                } else {
                    vec![AgentEvent::Error {
                        message: line.to_string(),
                    }]
                }
            },
            &tx,
        )
        .await;
    });

    Spawned {
        session: Box::new(ClaudeSession {
            child,
            wire,
            usage,
            state,
            next_request: 0,
        }),
        events: rx,
    }
}

/// One running `claude -p` process.
pub struct ClaudeSession {
    child: SharedChild,
    wire: Wire,
    usage: Arc<Mutex<Option<UsageInfo>>>,
    state: Arc<Mutex<State>>,
    /// Counter for the ids of stop requests, which nothing waits for.
    next_request: u64,
}

/// Hands the reply to one of our control requests (`nexum-<id>`) to whoever waits for it.
fn settle(wire: &Wire, line: &str) {
    // Most lines are streamed pieces: only the few that can match are parsed again.
    if !line.contains(r#""control_response""#) {
        return;
    }
    let Ok(v) = serde_json::from_str::<Value>(line) else {
        return;
    };
    let r = &v["response"];
    let id = r["request_id"]
        .as_str()
        .and_then(|id| id.strip_prefix("nexum-")?.parse::<u64>().ok());
    if let (true, Some(id)) = (v["type"] == "control_response", id) {
        let result = match r["subtype"].as_str() {
            Some("success") => Ok(r["response"].clone()),
            _ => Err(AdapterError::Protocol(
                r["error"].as_str().unwrap_or_default().into(),
            )),
        };
        wire.settle(&id.into(), result);
    }
}

#[async_trait]
impl AgentSession for ClaudeSession {
    fn pid(&self) -> Option<u32> {
        child::pid(&self.child)
    }

    async fn send_message(
        &mut self,
        text: &str,
        attachments: &[PathBuf],
    ) -> Result<(), AdapterError> {
        // With an id, Claude says when it starts on the message (`command_lifecycle`).
        let id = uuid::Uuid::new_v4().to_string();
        let line = encode_user_message_with(text, attachments)?;
        let line = line.replacen('{', &format!(r#"{{"uuid":"{id}","#), 1);
        self.state.lock().unwrap().unread.push(id);
        self.wire.write_line(&line).await
    }

    /// Claude reads it at its next step, or after the turn if there is none:
    /// `Idle` settles the count when it joined.
    async fn steer(&mut self, text: &str, attachments: &[PathBuf]) -> Result<Steer, AdapterError> {
        self.send_message(text, attachments).await?;
        Ok(Steer::OwnTurn)
    }

    async fn answer_permission(
        &mut self,
        id: &str,
        decision: PermissionDecision,
    ) -> Result<(), AdapterError> {
        let input = self
            .state
            .lock()
            .unwrap()
            .pending
            .remove(id)
            .ok_or_else(|| AdapterError::Protocol(format!("no open permission request {id}")))?;
        self.wire
            .write_line(&encode_permission_response(id, decision, &input))
            .await
    }

    async fn answer_question(
        &mut self,
        id: &str,
        answers: &[Vec<String>],
    ) -> Result<(), AdapterError> {
        let input = self
            .state
            .lock()
            .unwrap()
            .pending
            .remove(id)
            .ok_or_else(|| AdapterError::Protocol(format!("no open question {id}")))?;
        let input = with_answers(input, answers);
        self.wire
            .write_line(&encode_permission_response(
                id,
                PermissionDecision::Allow,
                &input,
            ))
            .await
    }

    async fn answer_plan(&mut self, id: &str, answer: &PlanAnswer) -> Result<(), AdapterError> {
        let input = self
            .state
            .lock()
            .unwrap()
            .pending
            .remove(id)
            .ok_or_else(|| AdapterError::Protocol(format!("no open plan {id}")))?;
        self.wire
            .write_line(&encode_plan_response(id, answer, &input))
            .await
    }

    fn mcp(&self) -> Option<McpHandle> {
        Some(McpHandle::Claude(self.wire.clone()))
    }

    fn memory(&self) -> Option<child::Memory> {
        child::memory(&self.state)
    }

    fn unread(&self) -> Option<usize> {
        let state = self.state.lock().unwrap();
        state.tells.then_some(state.unread.len())
    }

    fn usage(&self) -> Option<UsageInfo> {
        self.usage.lock().unwrap().clone()
    }

    async fn interrupt(&mut self) -> Result<(), AdapterError> {
        self.next_request += 1;
        let req = serde_json::json!({
            "type": "control_request",
            "request_id": format!("nexum-stop-{}", self.next_request),
            // Waiting messages too, or it would start on the next one at once.
            "request": { "subtype": "interrupt", "cancel_queued": true },
        });
        self.wire.write(&req).await
    }

    async fn shutdown(&mut self) -> Result<(), AdapterError> {
        // 1. Stop the current turn (closing stdin alone lets a running turn,
        //    tools included, carry on). Best effort: the CLI may be gone already.
        let _ = self.interrupt().await;
        // 2. Closing stdin asks the CLI to exit; then the whole tree goes.
        self.wire.close().await;
        child::stop(&self.child).await;
        Ok(())
    }
}

/// How long a one-shot run may take.
const ONE_SHOT_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(120);

/// Arguments for a one-shot run: print mode, plain text reply, on `model` if given.
pub fn one_shot_args(prompt: &str, model: Option<&str>) -> Vec<OsString> {
    ["-p", prompt, "--output-format", "text"]
        .into_iter()
        .chain(model.into_iter().flat_map(|m| ["--model", m]))
        .map(OsString::from)
        .collect()
}

/// Tells the chat's Claude how to show a chart; the shape is `src/features/chat/chart.ts`'s. The
/// other CLIs have no way to add to their instructions without replacing the user's own.
const CHART_NOTE: &str = r#"This chat can draw charts. When numbers over time or across categories are clearer as a chart, write a fenced code block with the language `chart` holding only JSON: {"type":"bar" or "line","title":"…","unit":"ms","x":["Mon","Tue"],"series":[{"name":"p50","data":[12,15]}]}. Each series has one number (or null) per x; at most 8 series. Mermaid blocks are drawn too."#;

/// Arguments that put Claude Code in multi-turn stream-json mode.
pub fn build_args(opts: &SpawnOptions) -> Vec<OsString> {
    let mut args: Vec<OsString> = [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        // Permission prompts come to Nexum over the same stdout/stdin pipe as
        // `control_request`/`control_response` lines (spike 3), so no MCP server,
        // socket or extra process is needed.
        "--permission-prompt-tool",
        "stdio",
        "--append-system-prompt",
        CHART_NOTE,
        // What it thinks, in short, for the chat. It is billed the same without it. A setting and
        // not `--thinking-display`: an older CLI would not start with a flag it does not know.
        "--settings",
        r#"{"showThinkingSummaries":true}"#,
    ]
    .into_iter()
    .map(OsString::from)
    .collect();
    let mut flag = |name: &str, value: &Option<String>| {
        if let Some(v) = value {
            args.push(name.into());
            args.push(v.into());
        }
    };
    flag("--resume", &opts.resume);
    flag("--model", &opts.model);
    flag("--permission-mode", &opts.permission_mode);
    // Claude defaults to medium effort; the other CLIs keep their own default.
    let effort = opts.effort.clone().unwrap_or_else(|| "medium".into());
    flag("--effort", &Some(effort));
    if opts.fork && opts.resume.is_some() {
        args.push("--fork-session".into());
        if let Some(at) = &opts.at {
            args.push("--resume-session-at".into());
            args.push(at.into());
        }
    }
    args.extend(opts.extra_args.iter().map(OsString::from));
    args
}

/// The id of a message Claude itself wrote (not a subagent), which a rewound
/// conversation can end at.
fn point(line: &str) -> Option<String> {
    // Most lines are streamed pieces: only the few that can match are parsed again.
    if !line.contains(r#""assistant""#) {
        return None;
    }
    let v: Value = serde_json::from_str(line).ok()?;
    if v["type"] != "assistant" || !v["parent_tool_use_id"].is_null() {
        return None;
    }
    v["uuid"].as_str().map(String::from)
}

/// Arguments for the interactive CLI (the CLI view, in a PTY): no print
/// mode or JSON streams. A chat that already has a CLI id resumes it; a new
/// one starts under `new_id` so the chat can resume it afterwards.
pub fn interactive_args(opts: &SpawnOptions, new_id: Option<&str>) -> Vec<OsString> {
    let mut args = Vec::new();
    let mut flag = |name: &str, value: Option<&str>| {
        if let Some(v) = value {
            args.push(OsString::from(name));
            args.push(OsString::from(v));
        }
    };
    match &opts.resume {
        Some(id) => flag("--resume", Some(id)),
        None => flag("--session-id", new_id),
    }
    flag("--model", opts.model.as_deref());
    flag("--effort", Some(opts.effort.as_deref().unwrap_or("medium")));
    flag("--permission-mode", opts.permission_mode.as_deref());
    // A fork starts its copy under `new_id`, so the chat can resume the copy.
    if let (true, Some(_), Some(id)) = (opts.fork, &opts.resume, new_id) {
        args.extend(["--fork-session", "--session-id", id].map(OsString::from));
    }
    args.extend(opts.extra_args.iter().map(OsString::from));
    args.extend(opts.prompt.iter().map(OsString::from));
    args
}

/// Builds the full command for a session without starting it, so tests can
/// check program, arguments, environment and working folder.
pub fn build_command(
    cli: &Path,
    account: &AccountRef,
    project_dir: &Path,
    opts: &SpawnOptions,
) -> tokio::process::Command {
    let mut cmd = tokio::process::Command::new(cli);
    cmd.args(build_args(opts))
        .current_dir(project_dir)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        // If Nexum crashes or drops the session, the CLI must not outlive it.
        .kill_on_drop(true);
    cmd.envs(child_env(cli, account));
    // Reports when it is done with every message, not only with each turn.
    cmd.env("CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS", "1");
    // A subagent's words, not only its tool calls (an older CLI ignores this).
    cmd.env("CLAUDE_CODE_FORWARD_SUBAGENT_TEXT", "1");
    cmd
}

/// Environment variables every Claude child process (session, status,
/// sign-in) gets on top of Nexum's own.
pub fn child_env(cli: &Path, account: &AccountRef) -> Vec<(OsString, OsString)> {
    discovery::account_env(ClientKind::Claude, cli, account.config_dir.as_deref())
}

/// Encodes one user message as a stream-json input line (with trailing newline).
pub fn encode_user_message(text: &str) -> String {
    let msg = serde_json::json!({
        "type": "user",
        "message": { "role": "user", "content": text },
    });
    // serde_json escapes newlines inside strings, so this is always one line.
    format!("{msg}\n")
}

/// Encodes a user message with attachments as content blocks (images and
/// PDFs as base64, Markdown as a text document), the text last. Without
/// attachments it is [`encode_user_message`].
pub fn encode_user_message_with(text: &str, attachments: &[PathBuf]) -> std::io::Result<String> {
    use base64::Engine;
    if attachments.is_empty() {
        return Ok(encode_user_message(text));
    }
    let b64 = |b: &[u8]| base64::engine::general_purpose::STANDARD.encode(b);
    let mut content = Vec::with_capacity(attachments.len() + 1);
    for path in attachments {
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default();
        let mime = crate::attachments::mime_of(name).unwrap_or("text/plain");
        let bytes = crate::sealed::read(path)?;
        content.push(match mime {
            "application/pdf" => serde_json::json!({"type": "document",
                "source": {"type": "base64", "media_type": mime, "data": b64(&bytes)}}),
            m if m.starts_with("text/") => serde_json::json!({"type": "document",
                "source": {"type": "text", "media_type": "text/plain",
                    "data": String::from_utf8_lossy(&bytes)}, "title": name}),
            _ => serde_json::json!({"type": "image",
                "source": {"type": "base64", "media_type": mime, "data": b64(&bytes)}}),
        });
    }
    // An empty text block is refused, and a message may be attachments alone.
    if !text.is_empty() {
        content.push(serde_json::json!({"type": "text", "text": text}));
    }
    let msg = serde_json::json!({"type": "user", "message": {"role": "user", "content": content}});
    Ok(format!("{msg}\n"))
}

/// The input of an `AskUserQuestion` call with the user's answers in it, as the tool reads them:
/// question text → label, several joined with commas; a skipped question is left out.
fn with_answers(mut input: Value, answers: &[Vec<String>]) -> Value {
    let given: serde_json::Map<String, Value> = input["questions"]
        .as_array()
        .into_iter()
        .flatten()
        .zip(answers)
        .filter(|(_, a)| !a.is_empty())
        .filter_map(|(q, a)| Some((q["question"].as_str()?.to_string(), a.join(", ").into())))
        .collect();
    if let Some(o) = input.as_object_mut() {
        o.insert("answers".into(), given.into());
    }
    input
}

/// Encodes the answer to a `can_use_tool` control request as a stdin line.
/// `input` is the tool input from the request; allowing returns it unchanged.
pub fn encode_permission_response(
    request_id: &str,
    decision: PermissionDecision,
    input: &Value,
) -> String {
    let response = match decision {
        // "Always allow" is remembered by Nexum per project (phase 1), never
        // written into the account's CLI settings, so the CLI just sees "allow".
        PermissionDecision::Allow | PermissionDecision::AlwaysAllow => {
            serde_json::json!({ "behavior": "allow", "updatedInput": input })
        }
        PermissionDecision::Deny => {
            serde_json::json!({ "behavior": "deny", "message": "Denied by the user in Nexum" })
        }
    };
    control_response(request_id, response)
}

/// Encodes the answer to a plan. Allowing it takes the CLI out of plan mode by itself.
fn encode_plan_response(request_id: &str, answer: &PlanAnswer, input: &Value) -> String {
    let mut response = match answer {
        PlanAnswer::KeepPlanning { message } if !message.trim().is_empty() => {
            serde_json::json!({ "behavior": "deny", "message": message })
        }
        PlanAnswer::KeepPlanning { .. } => serde_json::json!({
            "behavior": "deny",
            "message": "The user wants to keep planning. Ask what to change.",
        }),
        _ => serde_json::json!({ "behavior": "allow", "updatedInput": input }),
    };
    if *answer == PlanAnswer::StartAcceptingEdits {
        response["updatedPermissions"] = serde_json::json!([
            { "type": "setMode", "mode": "acceptEdits", "destination": "session" }
        ]);
    }
    control_response(request_id, response)
}

/// A stdin line that answers the CLI's request `request_id`.
fn control_response(request_id: &str, response: Value) -> String {
    let line = serde_json::json!({
        "type": "control_response",
        "response": { "subtype": "success", "request_id": request_id, "response": response },
    });
    format!("{line}\n")
}

/// Translates one stdout line into zero or more normalized events.
pub fn parse_line(line: &str) -> Vec<AgentEvent> {
    let line = line.trim();
    if line.is_empty() {
        return vec![];
    }
    let unknown = || {
        vec![AgentEvent::Unknown {
            raw: line.to_string(),
        }]
    };
    let Ok(v) = serde_json::from_str::<Value>(line) else {
        return unknown();
    };
    let str_of = |v: &Value| v.as_str().map(str::to_string);
    match v["type"].as_str() {
        Some("system") => match v["subtype"].as_str() {
            Some("init") => {
                let names = |key: &str| {
                    v[key]
                        .as_array()
                        .map(|a| a.iter().filter_map(str_of).collect())
                        .unwrap_or_default()
                };
                vec![AgentEvent::SessionStarted {
                    cli_session_id: str_of(&v["session_id"]).unwrap_or_default(),
                    model: str_of(&v["model"]),
                    // `slash_commands` already leaves out `terminal_slash_commands`.
                    commands: names("slash_commands"),
                    skills: names("skills"),
                    models: vec![],
                    modes: vec![],
                }]
            }
            Some("session_state_changed") if v["state"] == "idle" => vec![AgentEvent::Idle],
            Some("task_started" | "task_updated" | "task_notification") => {
                task_event(&v).into_iter().collect()
            }
            // status, hooks, commands_changed, post_turn_summary: nothing for the UI yet.
            _ => vec![],
        },
        Some("stream_event") => {
            let delta = &v["event"]["delta"];
            // A subagent's words come whole, in its own messages.
            if !v["parent_tool_use_id"].is_null() {
                vec![]
            } else if v["event"]["type"] == "content_block_delta" {
                // Thinking is empty when the CLI keeps it to itself.
                let words = |key: &str| str_of(&delta[key]).filter(|t| !t.is_empty());
                match delta["type"].as_str() {
                    Some("text_delta") => words("text").map(|text| AgentEvent::TextDelta { text }),
                    Some("thinking_delta") => {
                        words("thinking").map(|text| AgentEvent::Thinking { text })
                    }
                    _ => None,
                }
                .into_iter()
                .collect()
            } else {
                vec![]
            }
        }
        Some("assistant") => {
            let own = v["parent_tool_use_id"].is_null();
            let events = content_blocks(&v).filter_map(|b| match b["type"].as_str() {
                Some("tool_use") => Some(AgentEvent::ToolCall {
                    id: str_of(&b["id"]).unwrap_or_default(),
                    name: str_of(&b["name"]).unwrap_or_default(),
                    input: b["input"].clone(),
                }),
                // The chat's own words were streamed already.
                Some("text") if !own => {
                    str_of(&b["text"]).map(|text| AgentEvent::TextDelta { text })
                }
                _ => None,
            });
            events.map(|e| placed(&v, e)).collect()
        }
        Some("user") => {
            let results = content_blocks(&v).filter(|b| b["type"] == "tool_result");
            let mut out: Vec<AgentEvent> = results
                .map(|b| AgentEvent::ToolResult {
                    id: str_of(&b["tool_use_id"]).unwrap_or_default(),
                    output: b["content"].clone(),
                    is_error: b["is_error"].as_bool().unwrap_or(false),
                })
                .map(|e| placed(&v, e))
                .collect();
            // Only an MCP tool answers with more than what the chat shows.
            let all = &v["tool_use_result"];
            if let [AgentEvent::ToolResult { id, .. }] = out.as_slice()
                && (all["structuredContent"].is_object() || all["_meta"].is_object())
            {
                let (id, result) = (id.clone(), all.clone());
                out.insert(
                    0,
                    AgentEvent::McpAnswer {
                        id,
                        result,
                        app: None,
                    },
                );
            }
            // A file a subagent changed is one the turn changed.
            out.extend(diff_from_tool_result(&v["tool_use_result"]));
            out
        }
        Some("rate_limit_event") => vec![AgentEvent::Usage(usage_from_rate_limit(
            &v["rate_limit_info"],
        ))],
        Some("control_request") if v["request"]["subtype"] == "can_use_tool" => {
            vec![AgentEvent::PermissionRequest {
                id: str_of(&v["request_id"]).unwrap_or_default(),
                tool: str_of(&v["request"]["tool_name"]).unwrap_or_default(),
                input: v["request"]["input"].clone(),
            }]
        }
        // Acknowledgements of our own control requests (e.g. interrupt).
        Some("control_response") => vec![],
        Some("result") => {
            // Failures before the turn starts (e.g. an unknown `--resume` id)
            // only explain themselves in `errors`.
            let errors: Vec<&str> = v["errors"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect();
            let mut events = Vec::new();
            if !errors.is_empty() {
                events.push(AgentEvent::Error {
                    message: errors.join("\n"),
                });
            } else if v["is_error"].as_bool() == Some(true) {
                // Otherwise a failed turn's `result` is its reason (an API error,
                // a limit); on success it is the reply, already shown.
                if let Some(text) = str_of(&v["result"]).filter(|t| !t.trim().is_empty()) {
                    events.push(super::limit::event(text, chrono::Utc::now()));
                }
            }
            // Context use: everything the model saw plus what it wrote in the
            // turn's last call, out of the largest window among the models used.
            // `usage` adds up every API call of the turn; the last call alone is
            // what the context now holds. `iterations` lists the calls.
            let u = v["usage"]["iterations"]
                .as_array()
                .and_then(|calls| calls.last())
                .unwrap_or(&v["usage"]);
            let context_tokens = [
                "input_tokens",
                "cache_creation_input_tokens",
                "cache_read_input_tokens",
                "output_tokens",
            ]
            .iter()
            .map(|k| u[*k].as_u64())
            .try_fold(0u64, |sum, n| n.map(|n| sum + n));
            let context_window = v["modelUsage"]
                .as_object()
                .into_iter()
                .flat_map(|m| m.values())
                .filter_map(|m| m["contextWindow"].as_u64())
                .max();
            // `total_cost_usd` is the conversation's running total, carried
            // across resumes; the per-model costs since the last result are
            // this turn's own.
            // shortcut: falls back to the running total when the field is
            // missing (older CLIs), which over-counts; drop it once unsupported.
            let since_last = v["model_usage_since_last_result"].as_object().map(|m| {
                m.values()
                    .filter_map(|u| u["costUSD"].as_f64())
                    .sum::<f64>()
            });
            events.push(AgentEvent::TurnEnd {
                cost_usd: since_last.or(v["total_cost_usd"].as_f64()),
                is_error: v["is_error"].as_bool().unwrap_or(false),
                duration_ms: v["duration_ms"].as_u64(),
                context_tokens,
                context_window,
            });
            events
        }
        _ => unknown(),
    }
}

/// `event` as the chat's own, or inside the subagent whose message `v` is.
fn placed(v: &Value, event: AgentEvent) -> AgentEvent {
    match v["parent_tool_use_id"].as_str() {
        Some(parent) => AgentEvent::Subagent {
            parent: parent.into(),
            model: v["message"]["model"].as_str().map(String::from),
            event: Box::new(event),
        },
        None => event,
    }
}

/// The start or end of a background task, from a `task_*` line.
fn task_event(v: &Value) -> Option<AgentEvent> {
    let id = v["task_id"].as_str()?.to_string();
    if v["subtype"] == "task_started" {
        // The CLI's own housekeeping, which it does not show either.
        if v["ambient"] == true || v["skip_transcript"] == true {
            return None;
        }
        let kind = match v["task_type"].as_str() {
            Some("local_agent" | "local_subagent" | "subagent" | "teammate") => {
                BackgroundKind::Agent
            }
            Some("local_bash" | "shell" | "background_shell") => BackgroundKind::Shell,
            Some("monitor") => BackgroundKind::Monitor,
            None if v["subagent_type"].is_string() => BackgroundKind::Agent,
            _ => BackgroundKind::Other,
        };
        return Some(AgentEvent::TaskStarted {
            id,
            tool: v["tool_use_id"].as_str().map(String::from),
            kind,
            title: v["description"].as_str().unwrap_or_default().into(),
        });
    }
    // `task_updated` carries what changed in `patch`, `task_notification` the end itself.
    let state = match v["patch"]["status"].as_str().or(v["status"].as_str())? {
        "completed" => BackgroundEnd::Done,
        "failed" => BackgroundEnd::Failed,
        "killed" | "stopped" => BackgroundEnd::Stopped,
        _ => return None,
    };
    Some(AgentEvent::TaskEnded { id, state })
}

/// Iterates the content blocks of an `assistant`/`user` message (empty when
/// the content is a plain string).
fn content_blocks(v: &Value) -> impl Iterator<Item = &Value> {
    v["message"]["content"].as_array().into_iter().flatten()
}

/// Builds a unified diff from Claude's `tool_use_result` (Write/Edit tools).
/// New files have an empty `structuredPatch`, so their content becomes all `+` lines.
fn diff_from_tool_result(r: &Value) -> Option<AgentEvent> {
    let path = PathBuf::from(r["filePath"].as_str()?);
    let mut unified = String::new();
    if r["type"] == "create" {
        let content = r["content"].as_str().unwrap_or_default();
        let lines: Vec<&str> = content.lines().collect();
        unified.push_str(&format!("@@ -0,0 +1,{} @@\n", lines.len()));
        for l in lines {
            unified.push_str(&format!("+{l}\n"));
        }
    } else {
        for h in r["structuredPatch"].as_array()? {
            unified.push_str(&format!(
                "@@ -{},{} +{},{} @@\n",
                h["oldStart"], h["oldLines"], h["newStart"], h["newLines"]
            ));
            for l in h["lines"].as_array().into_iter().flatten() {
                unified.push_str(l.as_str().unwrap_or_default());
                unified.push('\n');
            }
        }
    }
    (!unified.is_empty()).then_some(AgentEvent::Diff { path, unified })
}

/// Reads the five-hour and seven-day windows (utilization 0..1 → percent).
fn usage_from_rate_limit(info: &Value) -> UsageInfo {
    let window = |name: &str| {
        let w = &info["unifiedWindows"][name];
        (
            w["utilization"].as_f64().map(|u| u * 100.0),
            w["resetsAt"]
                .as_i64()
                .and_then(|s| chrono::DateTime::from_timestamp(s, 0)),
        )
    };
    let (five_hour_pct, five_hour_resets_at) = window("five_hour");
    let (seven_day_pct, seven_day_resets_at) = window("seven_day");
    UsageInfo {
        five_hour_pct,
        five_hour_resets_at,
        seven_day_pct,
        seven_day_resets_at,
        long: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    const MULTI_TURN: &str = include_str!("../../tests/fixtures/claude/multi_turn.jsonl");
    const RESUME: &str = include_str!("../../tests/fixtures/claude/resume.jsonl");
    const TOOL_USE: &str = include_str!("../../tests/fixtures/claude/tool_use.jsonl");
    const PERM_ALLOW: &str = include_str!("../../tests/fixtures/claude/perm_allow.jsonl");
    const PERM_DENY: &str = include_str!("../../tests/fixtures/claude/perm_deny.jsonl");
    const SUBAGENTS: &str = include_str!("../../tests/fixtures/claude/subagents.jsonl");
    const RESUME_MISSING: &str = include_str!("../../tests/fixtures/claude/resume_missing.jsonl");
    const ALL_FIXTURES: [(&str, &str); 7] = [
        ("subagents", SUBAGENTS),
        ("multi_turn", MULTI_TURN),
        ("resume", RESUME),
        ("tool_use", TOOL_USE),
        ("perm_allow", PERM_ALLOW),
        ("perm_deny", PERM_DENY),
        ("resume_missing", RESUME_MISSING),
    ];

    #[test]
    fn a_failed_result_without_errors_explains_itself_with_its_text() {
        let line = r#"{"type":"result","subtype":"success","is_error":true,"result":"Weekly limit reached","total_cost_usd":0}"#;
        let events = parse_line(line);
        assert!(
            matches!(&events[0], AgentEvent::Limit { message, .. } if message == "Weekly limit reached"),
            "{events:?}"
        );
        // A successful result's text is the reply, already shown: no error.
        let ok = r#"{"type":"result","subtype":"success","is_error":false,"result":"Done"}"#;
        assert!(
            !parse_line(ok)
                .iter()
                .any(|e| matches!(e, AgentEvent::Error { .. }))
        );
    }

    #[test]
    fn result_errors_become_an_error_event() {
        let events = parse_all(RESUME_MISSING);
        assert!(
            matches!(&events[0], AgentEvent::Error { message } if message.contains("No conversation found")),
            "{events:?}"
        );
        assert!(matches!(
            events[1],
            AgentEvent::TurnEnd { is_error: true, .. }
        ));
    }

    /// Parses every line of a fixture into one flat event list.
    fn parse_all(fixture: &str) -> Vec<AgentEvent> {
        fixture.lines().flat_map(parse_line).collect()
    }

    /// The `TurnEnd` costs of a recording, as Nexum sees them.
    fn turn_costs(fixture: &str) -> Vec<f64> {
        parse_all(fixture)
            .iter()
            .filter_map(|e| match e {
                AgentEvent::TurnEnd { cost_usd, .. } => *cost_usd,
                _ => None,
            })
            .collect()
    }

    #[test]
    fn turn_cost_is_per_turn_not_cumulative() {
        let costs = turn_costs(MULTI_TURN);
        assert_eq!(costs.len(), 2);
        assert!((costs[0] - 0.307892).abs() < 1e-9, "{costs:?}");
        assert!((costs[1] - 0.1625562).abs() < 1e-9, "{costs:?}");
    }

    #[test]
    fn a_resumed_conversation_counts_only_its_new_turn() {
        // The CLI's running total carries the earlier process's 0.47 over.
        let costs = turn_costs(RESUME);
        assert!((costs[0] - 0.128462).abs() < 1e-9, "{costs:?}");
    }

    /// Joins text deltas per turn (split at each `TurnEnd`).
    fn texts_per_turn(events: &[AgentEvent]) -> Vec<String> {
        let mut turns = vec![String::new()];
        for e in events {
            match e {
                AgentEvent::TextDelta { text } => turns.last_mut().unwrap().push_str(text),
                AgentEvent::TurnEnd { .. } => turns.push(String::new()),
                _ => {}
            }
        }
        turns.pop();
        turns
    }

    #[test]
    fn build_command_puts_cli_folder_first_on_path() {
        let cli = std::env::temp_dir().join("bin-dir").join("claude");
        let account = AccountRef {
            id: uuid::Uuid::now_v7(),
            client: ClientKind::Claude,
            config_dir: None,
        };
        let cmd = build_command(&cli, &account, Path::new("."), &SpawnOptions::default());
        let path = cmd
            .as_std()
            .get_envs()
            .find(|(k, _)| *k == "PATH")
            .and_then(|(_, v)| v)
            .expect("PATH set on the child");
        let first = std::env::split_paths(path).next();
        assert_eq!(first.as_deref(), cli.parent());
    }

    #[test]
    fn parses_multi_turn_fixture() {
        let events = parse_all(MULTI_TURN);
        match &events[0] {
            AgentEvent::SessionStarted {
                cli_session_id,
                model,
                ..
            } => {
                assert!(!cli_session_id.is_empty());
                assert_eq!(model.as_deref(), Some("claude-opus-5-5"));
            }
            other => panic!("first event should be SessionStarted, got {other:?}"),
        }
        let turns = texts_per_turn(&events);
        assert_eq!(turns.len(), 2);
        assert!(turns[0].to_lowercase().contains("one"), "{turns:?}");
        assert!(turns[1].to_lowercase().contains("two"), "{turns:?}");
    }

    #[test]
    fn parses_resume_fixture() {
        let events = parse_all(RESUME);
        assert_eq!(texts_per_turn(&events), vec!["one".to_string()]);
    }

    #[test]
    fn parses_tool_use_fixture() {
        let events = parse_all(TOOL_USE);
        let call = events
            .iter()
            .find_map(|e| match e {
                AgentEvent::ToolCall { id, name, input } if name == "Write" => {
                    Some((id.clone(), input.clone()))
                }
                _ => None,
            })
            .expect("a Write tool call");
        assert_eq!(call.1["content"], "hi");
        assert!(events.iter().any(
            |e| matches!(e, AgentEvent::ToolResult { id, is_error: false, .. } if *id == call.0)
        ));
        let diff = events
            .iter()
            .find_map(|e| match e {
                AgentEvent::Diff { path, unified } => Some((path.clone(), unified.clone())),
                _ => None,
            })
            .expect("a Diff for the new file");
        assert!(diff.0.ends_with("hello.txt"));
        assert!(diff.1.contains("+hi"), "{}", diff.1);
    }

    #[test]
    fn parses_permission_request() {
        let req = parse_all(PERM_ALLOW)
            .into_iter()
            .find_map(|e| match e {
                AgentEvent::PermissionRequest { id, tool, input } => Some((id, tool, input)),
                _ => None,
            })
            .expect("a PermissionRequest");
        assert!(!req.0.is_empty());
        assert_eq!(req.1, "Write");
        assert_eq!(req.2["content"], "ok");
        assert!(req.2["file_path"].as_str().unwrap().ends_with("perm.txt"));
    }

    #[test]
    fn a_subagents_work_is_told_apart_from_the_chats() {
        let events = parse_all(SUBAGENTS);
        let inner: Vec<(&str, &AgentEvent)> = events
            .iter()
            .filter_map(|e| match e {
                AgentEvent::Subagent { parent, event, .. } => Some((parent.as_str(), &**event)),
                _ => None,
            })
            .collect();
        // Its reads are inside it, with the call that started it as the parent.
        assert!(inner.iter().any(|(p, e)| *p == "toolu_7"
            && matches!(e, AgentEvent::ToolCall { name, .. } if name == "Read")));
        assert!(
            inner
                .iter()
                .any(|(_, e)| matches!(e, AgentEvent::ToolResult { id, .. } if id == "toolu_9"))
        );
        assert!(inner.iter().any(|(p, e)| *p == "toolu_14"
            && matches!(e, AgentEvent::TextDelta { text } if text == "Starting now.")));
        // None of them is the chat's own.
        assert!(
            !events
                .iter()
                .any(|e| matches!(e, AgentEvent::ToolCall { name, .. } if name == "Read"))
        );
        assert!(events.iter().any(|e| matches!(e,
            AgentEvent::Subagent { model: Some(m), .. } if m == "claude-haiku-5-5")));
    }

    #[test]
    fn background_tasks_start_and_end() {
        let events = parse_all(SUBAGENTS);
        assert!(events.contains(&AgentEvent::TaskStarted {
            id: "bpc16rg7e".into(),
            tool: Some("toolu_8".into()),
            kind: BackgroundKind::Shell,
            title: "Sleep for 6 seconds in background".into(),
        }));
        assert!(events.iter().any(|e| matches!(e,
            AgentEvent::TaskStarted { kind: BackgroundKind::Agent, tool: Some(t), .. } if t == "toolu_7")));
        assert!(events.contains(&AgentEvent::TaskEnded {
            id: "bpc16rg7e".into(),
            state: BackgroundEnd::Done,
        }));
        let line = |extra: &str| {
            parse_line(&format!(
                r#"{{"type":"system","subtype":"task_started","task_id":"t","task_type":"monitor"{extra}}}"#
            ))
        };
        assert!(matches!(
            line("")[..],
            [AgentEvent::TaskStarted {
                kind: BackgroundKind::Monitor,
                ..
            }]
        ));
        // The CLI's own housekeeping is no work of the chat.
        assert!(line(r#","ambient":true"#).is_empty());
        let end =
            r#"{"type":"system","subtype":"task_notification","task_id":"t","status":"killed"}"#;
        assert_eq!(
            parse_line(end),
            vec![AgentEvent::TaskEnded {
                id: "t".into(),
                state: BackgroundEnd::Stopped
            }]
        );
    }

    #[test]
    fn answers_go_back_inside_the_questions_input() {
        let input = serde_json::json!({"questions": [
            {"question": "Which database?", "options": [{"label": "SQLite"}]},
            {"question": "Which extras?", "multiSelect": true},
            {"question": "Anything else?"},
        ]});
        let answers = [
            vec!["SQLite".to_string()],
            vec!["Cache".into(), "Logs".into()],
            vec![],
        ];
        let out = with_answers(input.clone(), &answers);
        assert_eq!(out["questions"], input["questions"]);
        assert_eq!(
            out["answers"],
            serde_json::json!({"Which database?": "SQLite", "Which extras?": "Cache, Logs"})
        );
    }

    #[test]
    fn permission_responses_match_cli_protocol() {
        let input = serde_json::json!({"file_path": "/PROJECT/perm.txt", "content": "ok"});
        for decision in [PermissionDecision::Allow, PermissionDecision::AlwaysAllow] {
            let line = encode_permission_response("r1", decision, &input);
            assert!(line.ends_with('\n') && line.matches('\n').count() == 1);
            let v: Value = serde_json::from_str(line.trim_end()).unwrap();
            assert_eq!(v["type"], "control_response");
            assert_eq!(v["response"]["subtype"], "success");
            assert_eq!(v["response"]["request_id"], "r1");
            assert_eq!(v["response"]["response"]["behavior"], "allow");
            assert_eq!(v["response"]["response"]["updatedInput"], input);
        }
        let v: Value = serde_json::from_str(
            encode_permission_response("r2", PermissionDecision::Deny, &input).trim_end(),
        )
        .unwrap();
        assert_eq!(v["response"]["response"]["behavior"], "deny");
        assert!(
            v["response"]["response"]["message"]
                .as_str()
                .is_some_and(|m| !m.is_empty())
        );
    }

    #[test]
    fn plan_responses_match_what_claude_took() {
        // Claude Code 2.1.358 took these three from a plan it asked about.
        let input = serde_json::json!({"plan": "1. Write hey.txt", "planFilePath": "/HOME/p.md"});
        let sent = |answer: PlanAnswer| -> Value {
            let line = encode_plan_response("r1", &answer, &input);
            let v: Value = serde_json::from_str(line.trim_end()).unwrap();
            assert_eq!(v["response"]["request_id"], "r1");
            v["response"]["response"].clone()
        };
        let start = serde_json::json!({"behavior": "allow", "updatedInput": input});
        assert_eq!(sent(PlanAnswer::Start), start);
        let edits = sent(PlanAnswer::StartAcceptingEdits);
        assert_eq!(edits["behavior"], "allow");
        assert_eq!(
            edits["updatedPermissions"],
            serde_json::json!([{"type": "setMode", "mode": "acceptEdits", "destination": "session"}])
        );
        let keep = |message: &str| {
            sent(PlanAnswer::KeepPlanning {
                message: message.into(),
            })
        };
        assert_eq!(
            keep("Name it hey.txt"),
            serde_json::json!({"behavior": "deny", "message": "Name it hey.txt"})
        );
        assert!(!keep(" ")["message"].as_str().unwrap().trim().is_empty());
    }

    #[test]
    fn deny_fixture_records_the_denial() {
        // After a deny, the turn still ends normally (the agent explains it could not proceed).
        let events = parse_all(PERM_DENY);
        assert!(
            events
                .iter()
                .any(|e| matches!(e, AgentEvent::PermissionRequest { .. }))
        );
        assert!(matches!(events.last(), Some(AgentEvent::TurnEnd { .. })));
    }

    #[test]
    fn parses_rate_limits() {
        let usage = parse_all(MULTI_TURN)
            .into_iter()
            .find_map(|e| match e {
                AgentEvent::Usage(u) => Some(u),
                _ => None,
            })
            .expect("a Usage event");
        assert!((usage.five_hour_pct.unwrap() - 11.0).abs() < 1e-9);
        assert!((usage.seven_day_pct.unwrap() - 51.0).abs() < 1e-9);
        assert_eq!(
            usage.five_hour_resets_at.unwrap().timestamp(),
            1_796_568_600
        );
        assert_eq!(
            usage.seven_day_resets_at.unwrap().timestamp(),
            1_796_986_800
        );
    }

    #[test]
    fn rate_limits_tolerate_missing_windows() {
        let events =
            parse_line(r#"{"type":"rate_limit_event","rate_limit_info":{"status":"allowed"}}"#);
        assert_eq!(events, vec![AgentEvent::Usage(UsageInfo::default())]);
    }

    #[test]
    fn init_reports_the_chat_commands_and_which_are_skills() {
        let line = r#"{"type":"system","subtype":"init","session_id":"s","model":"m",
            "slash_commands":["recap","review:go","compact"],
            "terminal_slash_commands":["config"],"skills":["review:go"]}"#
            .replace('\n', "");
        assert_eq!(
            parse_line(&line),
            vec![AgentEvent::SessionStarted {
                cli_session_id: "s".into(),
                model: Some("m".into()),
                commands: vec!["recap".into(), "review:go".into(), "compact".into()],
                skills: vec!["review:go".into()],
                models: vec![],
                modes: vec![],
            }]
        );
    }

    #[test]
    fn parse_line_tolerates_unknown_and_garbage() {
        assert!(matches!(
            parse_line("not json").as_slice(),
            [AgentEvent::Unknown { .. }]
        ));
        assert!(matches!(
            parse_line(r#"{"type":"future_thing"}"#).as_slice(),
            [AgentEvent::Unknown { .. }]
        ));
        assert!(parse_line("").is_empty());
        // Known events that carry nothing for the UI are skipped, not Unknown.
        assert!(
            parse_line(r#"{"type":"system","subtype":"status","status":"requesting"}"#).is_empty()
        );
    }

    #[test]
    fn turn_end_carries_duration_and_context() {
        let first = parse_all(MULTI_TURN)
            .into_iter()
            .find(|e| matches!(e, AgentEvent::TurnEnd { .. }))
            .unwrap();
        let AgentEvent::TurnEnd {
            duration_ms,
            context_tokens,
            context_window,
            ..
        } = first
        else {
            unreachable!()
        };
        assert_eq!(duration_ms, Some(2313));
        assert_eq!(context_tokens, Some(2 + 38478 + 3));
        assert_eq!(context_window, Some(1_000_000));
    }

    #[test]
    fn context_counts_only_the_last_call_of_a_tool_turn() {
        // perm_allow's turn makes several API calls; the totals add them all up.
        let context = parse_all(PERM_ALLOW).into_iter().find_map(|e| match e {
            AgentEvent::TurnEnd { context_tokens, .. } => Some(context_tokens),
            _ => None,
        });
        assert_eq!(context, Some(Some(2 + 8943 + 44705 + 48)));
    }

    #[test]
    fn turn_end_from_1a_row_still_parses() {
        let e: AgentEvent =
            serde_json::from_str(r#"{"type":"turn_end","cost_usd":null,"is_error":false}"#)
                .unwrap();
        assert!(matches!(
            e,
            AgentEvent::TurnEnd {
                duration_ms: None,
                context_tokens: None,
                context_window: None,
                ..
            }
        ));
    }

    #[test]
    fn a_rewound_copy_ends_at_a_message_of_claudes_own() {
        let opts = SpawnOptions {
            resume: Some("c1".into()),
            fork: true,
            at: Some("m1".into()),
            ..Default::default()
        };
        let args = build_args(&opts);
        let i = args.iter().position(|a| a == "--resume-session-at");
        assert_eq!(args[i.unwrap() + 1], "m1");
        assert_eq!(
            point(r#"{"type":"assistant","parent_tool_use_id":null,"uuid":"m1"}"#),
            Some("m1".into())
        );
        // A subagent's message is not in the main conversation; a user's can't end it.
        assert_eq!(
            point(r#"{"type":"assistant","parent_tool_use_id":"t1","uuid":"m2"}"#),
            None
        );
        assert_eq!(
            point(r#"{"type":"user","uuid":"m3","x":"assistant"}"#),
            None
        );
    }

    #[test]
    fn build_args_includes_effort_and_mode() {
        let args: Vec<String> = build_args(&SpawnOptions {
            effort: Some("high".into()),
            permission_mode: Some("plan".into()),
            ..Default::default()
        })
        .iter()
        .map(|a| a.to_string_lossy().into_owned())
        .collect();
        let pair = |flag: &str, v: &str| args.windows(2).any(|w| w[0] == flag && w[1] == v);
        assert!(pair("--effort", "high"), "{args:?}");
        assert!(pair("--permission-mode", "plan"), "{args:?}");
    }

    #[test]
    fn thinking_is_told_when_there_is_some() {
        let line = |text: &str| {
            parse_line(&format!(
                r#"{{"type":"stream_event","parent_tool_use_id":null,"event":{{"type":"content_block_delta","delta":{{"type":"thinking_delta","thinking":"{text}"}}}}}}"#
            ))
        };
        assert_eq!(line("hm"), [AgentEvent::Thinking { text: "hm".into() }]);
        assert_eq!(line(""), []);
    }

    #[test]
    fn build_args_defaults_effort_to_medium() {
        let args: Vec<String> = build_args(&SpawnOptions::default())
            .iter()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        assert!(
            args.windows(2)
                .any(|w| w[0] == "--effort" && w[1] == "medium"),
            "{args:?}"
        );
    }

    #[test]
    fn cli_launch_uses_session_id_when_new() {
        let text = |v: Vec<OsString>| -> Vec<String> {
            v.iter().map(|a| a.to_string_lossy().into_owned()).collect()
        };
        assert_eq!(
            text(interactive_args(&SpawnOptions::default(), Some("u-1"))),
            ["--session-id", "u-1", "--effort", "medium"]
        );
        let opts = SpawnOptions {
            resume: Some("c-9".into()),
            model: Some("opus".into()),
            effort: Some("high".into()),
            permission_mode: Some("plan".into()),
            ..Default::default()
        };
        assert_eq!(
            text(interactive_args(&opts, Some("ignored"))),
            [
                "--resume",
                "c-9",
                "--model",
                "opus",
                "--effort",
                "high",
                "--permission-mode",
                "plan"
            ]
        );
    }

    #[test]
    fn one_shot_args_use_print_mode_and_text() {
        assert_eq!(
            one_shot_args("Write it", None),
            ["-p", "Write it", "--output-format", "text"].map(OsString::from)
        );
        assert!(
            one_shot_args("Write it", Some("haiku")).ends_with(&["--model".into(), "haiku".into()])
        );
    }

    #[test]
    fn a_fork_resumes_with_fork_session() {
        let opts = SpawnOptions {
            resume: Some("abc".into()),
            fork: true,
            ..Default::default()
        };
        assert!(build_args(&opts).contains(&OsString::from("--fork-session")));
        let i = interactive_args(&opts, Some("new"));
        let s: Vec<_> = i.iter().map(|a| a.to_string_lossy().into_owned()).collect();
        assert_eq!(s[..2], ["--resume", "abc"]);
        assert_eq!(s[s.len() - 3..], ["--fork-session", "--session-id", "new"]);
        let plain = SpawnOptions {
            resume: Some("abc".into()),
            ..Default::default()
        };
        assert!(!build_args(&plain).contains(&OsString::from("--fork-session")));
    }

    #[test]
    fn build_args_includes_resume() {
        let args = build_args(&SpawnOptions {
            resume: Some("abc".into()),
            ..Default::default()
        });
        let args: Vec<_> = args
            .iter()
            .map(|a| a.to_string_lossy().into_owned())
            .collect();
        for flag in [
            "-p",
            "--input-format",
            "--output-format",
            "--verbose",
            "--include-partial-messages",
            r#"{"showThinkingSummaries":true}"#,
        ] {
            assert!(
                args.contains(&flag.to_string()),
                "{flag} missing in {args:?}"
            );
        }
        let p = args
            .iter()
            .position(|a| a == "--permission-prompt-tool")
            .unwrap();
        assert_eq!(args[p + 1], "stdio");
        let i = args.iter().position(|a| a == "--resume").expect("--resume");
        assert_eq!(args[i + 1], "abc");
    }

    #[test]
    fn spawn_args_keep_paths_with_spaces_intact() {
        let config = PathBuf::from("/data/Application Support/nexum/accounts/a b");
        let project = PathBuf::from("/work/Código/mi app");
        let account = AccountRef {
            id: Uuid::now_v7(),
            client: ClientKind::Claude,
            config_dir: Some(config.clone()),
        };
        let cmd = build_command(
            Path::new("/bin/claude"),
            &account,
            &project,
            &SpawnOptions::default(),
        );
        let std = cmd.as_std();
        assert_eq!(std.get_current_dir(), Some(project.as_path()));
        let env: Vec<_> = std.get_envs().collect();
        assert!(env.contains(&(
            std::ffi::OsStr::new("CLAUDE_CONFIG_DIR"),
            Some(config.as_os_str())
        )));
    }

    #[test]
    fn default_account_sets_no_config_dir() {
        let account = AccountRef {
            id: Uuid::now_v7(),
            client: ClientKind::Claude,
            config_dir: None,
        };
        let cmd = build_command(
            Path::new("/bin/claude"),
            &account,
            Path::new("/p"),
            &SpawnOptions::default(),
        );
        assert!(
            cmd.as_std()
                .get_envs()
                .all(|(k, _)| k != "CLAUDE_CONFIG_DIR")
        );
    }

    #[test]
    fn encode_user_message_is_one_json_line() {
        let line = encode_user_message("hola \"mundo\"\nsegunda");
        assert!(line.ends_with('\n'));
        assert_eq!(line.matches('\n').count(), 1);
        let v: serde_json::Value = serde_json::from_str(line.trim_end()).unwrap();
        assert_eq!(v["type"], "user");
        assert_eq!(v["message"]["content"], "hola \"mundo\"\nsegunda");
    }

    #[test]
    fn user_message_with_image_pdf_and_md_blocks() {
        let t = tempfile::tempdir().unwrap();
        let (png, pdf, md) = (
            t.path().join("a.png"),
            t.path().join("b.pdf"),
            t.path().join("c.md"),
        );
        std::fs::write(&png, [1u8, 2, 3]).unwrap();
        std::fs::write(&pdf, b"%PDF").unwrap();
        std::fs::write(&md, "# hi").unwrap();
        let line = encode_user_message_with("look", &[png, pdf, md]).unwrap();
        let v: serde_json::Value = serde_json::from_str(line.trim_end()).unwrap();
        assert_eq!(
            v["message"]["content"],
            serde_json::json!([
                {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "AQID"}},
                {"type": "document", "source": {"type": "base64", "media_type": "application/pdf", "data": "JVBERg=="}},
                {"type": "document", "source": {"type": "text", "media_type": "text/plain", "data": "# hi"}, "title": "c.md"},
                {"type": "text", "text": "look"}
            ])
        );
        // A CSV is text, not a picture.
        let csv = t.path().join("d.csv");
        std::fs::write(&csv, "a,b").unwrap();
        let line = encode_user_message_with("", &[csv]).unwrap();
        assert!(line.contains(r#""media_type":"text/plain""#), "{line}");
        // Attachments alone: no empty text block (the API refuses one).
        let line = encode_user_message_with("", &[t.path().join("c.md")]).unwrap();
        let v: serde_json::Value = serde_json::from_str(line.trim_end()).unwrap();
        assert_eq!(v["message"]["content"].as_array().unwrap().len(), 1);
        // No attachments: the plain string content, as before.
        assert_eq!(
            encode_user_message_with("hi", &[]).unwrap(),
            encode_user_message("hi")
        );
    }

    #[test]
    fn fixtures_contain_no_personal_data() {
        let email = regex_lite_email();
        for (name, f) in ALL_FIXTURES {
            for bad in ["/Users/", "/home/", "C:\\\\Users", "/private/tmp/"] {
                assert!(!f.contains(bad), "{name} contains {bad}");
            }
            assert!(!email(f), "{name} contains an email address");
        }
    }

    /// Minimal email detector (avoids a regex dependency for one test):
    /// any `x@y.z` where the parts are alphanumeric-ish.
    fn regex_lite_email() -> impl Fn(&str) -> bool {
        |s: &str| {
            s.match_indices('@').any(|(i, _)| {
                let before = s[..i]
                    .chars()
                    .next_back()
                    .is_some_and(|c| c.is_alphanumeric());
                let after: String = s[i + 1..]
                    .chars()
                    .take_while(|c| c.is_alphanumeric() || *c == '.' || *c == '-')
                    .collect();
                before && after.contains('.') && !after.starts_with("example.com")
            })
        }
    }
}
