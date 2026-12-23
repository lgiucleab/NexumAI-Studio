//! Codex chat adapter: runs `codex app-server` (one process per chat) and
//! speaks its JSON-RPC: a thread is the conversation, a turn is one message
//! and everything the agent does with it. Shapes follow the schema Codex
//! 0.174.0 generates (`codex app-server generate-ts`).

use super::child::{self, Piped, SharedChild, Source, Wire};
use super::mcp::McpHandle;
use super::{
    AccountRef, AdapterError, AgentAdapter, AgentSession, Capabilities, ClientKind, SpawnOptions,
    Spawned, Steer,
};
use crate::accounts::claude::LaunchSpec;
use crate::events::{
    AgentEvent, BackgroundEnd, BackgroundKind, McpAppRef, PermissionDecision, UsageInfo,
};
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tokio::process::Command;
use tokio::sync::mpsc;

/// The permission modes a Codex chat offers: name, approval policy, sandbox.
/// No mode chosen = whatever the user's own Codex settings say. "Full access"
/// is left out, as Claude's mode that skips every question is.
const MODES: [(&str, &str, &str); 2] = [
    ("read-only", "on-request", "read-only"),
    ("auto", "on-request", "workspace-write"),
];

/// Launches Codex chats.
#[derive(Debug, Clone, Default)]
pub struct CodexAdapter {
    /// Explicit path to the `codex` executable; `None` = discovery.
    pub cli_override: Option<PathBuf>,
    /// Extra environment for the child process (used by tests; never credentials).
    pub extra_env: Vec<(OsString, OsString)>,
}

/// What the reader keeps for the session.
#[derive(Default, Serialize, Deserialize)]
struct State {
    thread: Option<String>,
    /// The running turn, needed to stop or steer it.
    turn: Option<String>,
    usage: Option<UsageInfo>,
    /// Tokens in the context after the last reply, and the window's size.
    context: (Option<u64>, Option<u64>),
    /// Open approvals: item id → (the CLI's raw request id, its params, its method).
    approvals: HashMap<String, (Value, Value, String)>,
}

/// The thread options shared by start, resume and fork.
fn thread_params(dir: &Path, options: &SpawnOptions, models: &[String]) -> Value {
    let mut p = json!({ "cwd": crate::ssh::place::own(dir).to_string_lossy() });
    if let Some((_, approval, sandbox)) = MODES
        .iter()
        .find(|m| Some(m.0) == options.permission_mode.as_deref())
    {
        p["approvalPolicy"] = json!(approval);
        p["sandbox"] = json!(sandbox);
    }
    // A model kept from another CLI's draft would only fail; one Codex no
    // longer lists may still work, so it is passed when it looks like Codex's.
    if let Some(m) = options
        .model
        .as_ref()
        .filter(|m| models.contains(m) || m.starts_with("gpt-"))
    {
        p["model"] = json!(m);
    }
    if let Some(effort) = &options.effort {
        p["config"] = json!({ "model_reasoning_effort": effort });
    }
    p
}

#[async_trait]
impl AgentAdapter for CodexAdapter {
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
        _new_id: Option<&str>,
    ) -> Result<LaunchSpec, AdapterError> {
        let mut spec = super::interactive_spec(
            ClientKind::Codex,
            self.cli_override.as_deref(),
            account,
            options,
            &self.extra_env,
        )?;
        if let Some(m) = &options.model {
            spec.args.extend(["--model".into(), m.into()]);
        }
        spec.args.extend(options.prompt.iter().map(Into::into));
        Ok(spec)
    }

    async fn one_shot(
        &self,
        account: &AccountRef,
        dir: &Path,
        prompt: &str,
        stdin: &str,
    ) -> Result<String, AdapterError> {
        let options = SpawnOptions {
            permission_mode: Some("read-only".into()),
            ..Default::default()
        };
        child::ask_once(self.spawn(account, dir, options).await?, prompt, stdin).await
    }

    async fn spawn(
        &self,
        account: &AccountRef,
        project_dir: &Path,
        options: SpawnOptions,
    ) -> Result<Spawned, AdapterError> {
        let (cli, env) = child::cli_and_env(
            ClientKind::Codex,
            self.cli_override.as_deref(),
            account,
            &self.extra_env,
        )?;
        let mut cmd = Command::new(&cli);
        cmd.arg("app-server")
            .current_dir(project_dir)
            .envs(options.extra_env.clone())
            .envs(env.clone());
        let Piped {
            child,
            stdin,
            stdout,
            stderr,
        } = child::start(cmd, options.keep.clone()).await?;
        let (tx, rx) = mpsc::channel(256);
        let wire = Wire::new(stdin);
        let state: Arc<Mutex<State>> = Arc::default();
        listen(&wire, &state, stdout, stderr, &child, &tx);

        let setup = async {
            let info = json!({"clientInfo": {"name": "nexum", "title": "NexumAI Studio",
                "version": env!("CARGO_PKG_VERSION")}, "capabilities": null});
            request(&wire, "initialize", info).await?;
            wire.write(&json!({"method": "initialized"})).await?;
            let models: Vec<String> = request(&wire, "model/list", json!({})).await?["data"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|m| m["hidden"] != true)
                .filter_map(|m| m["model"].as_str().map(String::from))
                .collect();
            let params = thread_params(project_dir, &options, &models);
            let opened = match &options.resume {
                Some(id) => {
                    let method = if options.fork {
                        "thread/fork"
                    } else {
                        "thread/resume"
                    };
                    let mut p = params.clone();
                    p["threadId"] = json!(id);
                    // The history is already in Nexum's own store.
                    p["excludeTurns"] = json!(true);
                    if let (true, Some(at)) = (options.fork, &options.at) {
                        p["lastTurnId"] = json!(at);
                    }
                    match request(&wire, method, p).await {
                        Ok(r) => Some(r),
                        // Gone (deleted, other machine): say so and start a new conversation.
                        Err(AdapterError::Protocol(message)) if !options.fork => {
                            let _ = tx.send(AgentEvent::Error { message }).await;
                            None
                        }
                        Err(e) => return Err(e),
                    }
                }
                None => None,
            };
            let opened = match opened {
                Some(r) => r,
                None => request(&wire, "thread/start", params).await?,
            };
            Ok((opened, models))
        };
        let (opened, models) = match setup.await {
            Ok(v) => v,
            Err(e) => {
                let _ = child.lock().await.start_kill();
                return Err(child::explain(e, ClientKind::Codex, &cli, &env).await);
            }
        };
        let thread = opened["thread"]["id"]
            .as_str()
            .ok_or_else(|| AdapterError::Protocol("no thread id".into()))?
            .to_string();
        state.lock().unwrap().thread = Some(thread.clone());
        let _ = tx
            .send(AgentEvent::SessionStarted {
                cli_session_id: thread,
                model: opened["model"].as_str().map(String::from),
                commands: vec![],
                skills: vec![],
                models,
                modes: MODES.iter().map(|m| m.0.to_string()).collect(),
            })
            .await;
        Ok(Spawned {
            session: Box::new(CodexSession {
                child,
                dir: project_dir.into(),
                wire,
                state,
            }),
            events: rx,
        })
    }

    async fn rejoin(
        &self,
        piped: Piped,
        project_dir: &Path,
        memory: Value,
    ) -> Result<Spawned, AdapterError> {
        let Piped {
            child,
            stdin,
            stdout,
            stderr,
        } = piped;
        let (tx, rx) = mpsc::channel(256);
        let wire = Wire::again(stdin);
        let state: Arc<Mutex<State>> = Arc::new(Mutex::new(child::recall(memory)?));
        listen(&wire, &state, stdout, stderr, &child, &tx);
        Ok(Spawned {
            session: Box::new(CodexSession {
                child,
                dir: project_dir.into(),
                wire,
                state,
            }),
            events: rx,
        })
    }
}

/// Turns what Codex prints into events.
fn listen(
    wire: &Wire,
    state: &Arc<Mutex<State>>,
    stdout: Source,
    stderr: Source,
    child: &SharedChild,
    tx: &mpsc::Sender<AgentEvent>,
) {
    let (reader, shared) = (wire.clone(), state.clone());
    wire.read(stdout, child.clone(), tx.clone(), move |msg| {
        route(&reader, &shared, &msg)
    });
    child::watch_stderr(stderr, tx.clone());
}

/// Sends a request and returns its result.
async fn request(wire: &Wire, method: &str, params: Value) -> Result<Value, AdapterError> {
    wire.call(|id| json!({"id": id, "method": method, "params": params}))
        .await
}

/// Handles one message from Codex; returns the events it produces.
fn route(wire: &Wire, state: &Mutex<State>, msg: &Value) -> Vec<AgentEvent> {
    let params = &msg["params"];
    let id = msg.get("id").filter(|v| !v.is_null());
    let Some(method) = msg["method"].as_str() else {
        if let Some(id) = id {
            let result = match msg.get("error") {
                Some(e) => Err(AdapterError::Protocol(
                    e["message"].as_str().unwrap_or_default().to_string(),
                )),
                None => Ok(msg["result"].clone()),
            };
            wire.settle(id, result);
        }
        return vec![];
    };
    let mut s = state.lock().unwrap();
    // A subagent runs in a thread of its own; its words are not this chat's.
    let thread = params["threadId"].as_str();
    if let Some(thread) = thread.filter(|t| s.thread.as_deref().is_some_and(|own| own != *t)) {
        // Its approvals still need an answer, and nobody here sees them.
        if let Some(id) = id {
            wire.write_later(json!({"id": id, "error":
                {"code": -32601, "message": "not supported by Nexum"}}));
            return vec![];
        }
        return subagent(thread, method, params);
    }
    if let Some(id) = id {
        return ask(wire, &mut s, method, id, params);
    }
    match method {
        "item/agentMessage/delta" => match params["delta"].as_str() {
            Some(text) if !text.is_empty() => vec![AgentEvent::TextDelta { text: text.into() }],
            _ => vec![],
        },
        "item/started" => {
            let mut events: Vec<_> = tool_call(&params["item"]).into_iter().collect();
            events.extend(started_agents(&params["item"]));
            events
        }
        "item/completed" => {
            let mut events = tool_result(&params["item"]);
            events.extend(started_agents(&params["item"]));
            events
        }
        "turn/plan/updated" => vec![AgentEvent::ToolCall {
            id: format!("plan-{}", uuid::Uuid::now_v7()),
            name: "update_plan".into(),
            input: json!({ "plan": params["plan"] }),
        }],
        // Answered or withdrawn: the card has nothing left to answer.
        "serverRequest/resolved" => {
            s.approvals.retain(|_, (id, ..)| *id != params["requestId"]);
            vec![]
        }
        "turn/started" => {
            s.turn = params["turn"]["id"].as_str().map(String::from);
            vec![]
        }
        "thread/tokenUsage/updated" => {
            let usage = &params["tokenUsage"];
            s.context = (
                usage["last"]["totalTokens"].as_u64(),
                usage["modelContextWindow"].as_u64(),
            );
            vec![]
        }
        "account/rateLimits/updated" => match limits(&params["rateLimits"]) {
            Some(usage) => {
                s.usage = Some(usage.clone());
                vec![AgentEvent::Usage(usage)]
            }
            None => vec![],
        },
        "turn/completed" => {
            s.turn = None;
            let turn = &params["turn"];
            let mut events = Vec::new();
            if let Some(message) = turn["error"]["message"].as_str() {
                let limit = turn["error"]["codexErrorInfo"] == "usageLimitExceeded";
                events.push(
                    match super::limit::event(message.into(), chrono::Utc::now()) {
                        // The CLI's own word for it counts, whatever the text says.
                        AgentEvent::Error { message } if limit => AgentEvent::Limit {
                            message,
                            resets_at: None,
                        },
                        e => e,
                    },
                );
            }
            if let Some(id) = turn["id"].as_str() {
                events.push(AgentEvent::Point { id: id.into() });
            }
            events.push(AgentEvent::TurnEnd {
                cost_usd: None,
                is_error: turn["status"] == "failed",
                duration_ms: turn["durationMs"].as_u64(),
                context_tokens: s.context.0,
                context_window: s.context.1,
            });
            events
        }
        _ => vec![],
    }
}

/// A request from Codex: approvals become cards, anything else is refused.
fn ask(
    wire: &Wire,
    state: &mut State,
    method: &str,
    id: &Value,
    params: &Value,
) -> Vec<AgentEvent> {
    let (tool, input) = match method {
        "item/commandExecution/requestApproval" => (
            "Bash",
            json!({"command": params["command"], "description": params["reason"]}),
        ),
        "item/fileChange/requestApproval" => (
            "Edit",
            json!({"reason": params["reason"], "file_path": params["grantRoot"]}),
        ),
        "item/permissions/requestApproval" => (
            "Permissions",
            json!({"reason": params["reason"], "permissions": params["permissions"]}),
        ),
        // A secret must never pass through the chat, so Codex is told there is no answer.
        "item/tool/requestUserInput" if questions(params).iter().any(|q| q["isSecret"] == true) => {
            wire.write_later(json!({"id": id, "result": {"answers": {}}}));
            return vec![];
        }
        "item/tool/requestUserInput" => {
            let asked: Vec<Value> = questions(params)
                .iter()
                .map(|q| {
                    json!({"question": q["question"], "header": q["header"],
                        "multiSelect": false, "options": q["options"]})
                })
                .collect();
            (crate::events::QUESTION_TOOL, json!({ "questions": asked }))
        }
        "mcpServer/elicitation/request" => {
            wire.write_later(json!({"id": id, "result": {"action": "decline"}}));
            return vec![];
        }
        _ => {
            wire.write_later(json!({"id": id, "error":
                {"code": -32601, "message": "not supported by Nexum"}}));
            return vec![];
        }
    };
    let key = params["approvalId"]
        .as_str()
        .or(params["itemId"].as_str())
        .unwrap_or_default()
        .to_string();
    state
        .approvals
        .insert(key.clone(), (id.clone(), params.clone(), method.into()));
    vec![AgentEvent::PermissionRequest {
        id: key,
        tool: tool.into(),
        input,
    }]
}

/// The questions of an `item/tool/requestUserInput`.
fn questions(params: &Value) -> &[Value] {
    params["questions"].as_array().map_or(&[], Vec::as_slice)
}

/// What a subagent's own `thread` says, told as its work and not the chat's.
fn subagent(thread: &str, method: &str, params: &Value) -> Vec<AgentEvent> {
    let events = match method {
        "item/agentMessage/delta" => match params["delta"].as_str() {
            Some(text) if !text.is_empty() => vec![AgentEvent::TextDelta { text: text.into() }],
            _ => vec![],
        },
        "item/started" => tool_call(&params["item"]).into_iter().collect(),
        "item/completed" => tool_result(&params["item"]),
        "turn/completed" => {
            return vec![AgentEvent::TaskEnded {
                id: thread.into(),
                state: match params["turn"]["status"].as_str() {
                    Some("failed") => BackgroundEnd::Failed,
                    Some("interrupted") => BackgroundEnd::Stopped,
                    _ => BackgroundEnd::Done,
                },
            }];
        }
        _ => vec![],
    };
    let inside = |event| match event {
        // A file it changed is one the turn changed.
        AgentEvent::Diff { .. } => event,
        event => AgentEvent::Subagent {
            parent: thread.into(),
            model: None,
            event: Box::new(event),
        },
    };
    events.into_iter().map(inside).collect()
}

/// The subagents an item says were started, by thread. An item may say so twice, or two items.
fn started_agents(item: &Value) -> Vec<AgentEvent> {
    let started = |id: &Value, title: &Value| {
        Some(AgentEvent::TaskStarted {
            id: id.as_str()?.into(),
            tool: id.as_str().map(String::from),
            kind: BackgroundKind::Agent,
            title: title
                .as_str()
                .and_then(|t| t.lines().next())
                .unwrap_or_default()
                .into(),
        })
    };
    match item["type"].as_str() {
        Some("collabAgentToolCall") if item["tool"] == "spawnAgent" => {
            let ids = item["receiverThreadIds"].as_array().into_iter().flatten();
            ids.filter_map(|id| started(id, &item["prompt"])).collect()
        }
        Some("subAgentActivity") if item["kind"] == "started" => {
            started(&item["agentThreadId"], &item["agentPath"])
                .into_iter()
                .collect()
        }
        _ => vec![],
    }
}

/// The tool call an item starts, under the names the chat already knows.
fn tool_call(item: &Value) -> Option<AgentEvent> {
    let (name, input) = match item["type"].as_str()? {
        "commandExecution" => {
            // `command` is the shell's whole line; the action holds what was asked.
            let actions = item["commandActions"].as_array();
            let own = actions.filter(|a| a.len() == 1).map(|a| &a[0]["command"]);
            let command = own.filter(|c| c.is_string()).unwrap_or(&item["command"]);
            ("Bash".to_string(), json!({ "command": command }))
        }
        "fileChange" => (
            "Edit".into(),
            json!({"file_path": item["changes"][0]["path"]}),
        ),
        "mcpToolCall" => (
            format!(
                "mcp__{}__{}",
                item["server"].as_str().unwrap_or_default(),
                item["tool"].as_str().unwrap_or_default()
            ),
            item["arguments"].clone(),
        ),
        "dynamicToolCall" => (
            item["tool"].as_str().unwrap_or_default().to_string(),
            item["arguments"].clone(),
        ),
        "webSearch" => ("WebSearch".into(), json!({ "query": item["query"] })),
        "imageView" => ("Read".into(), json!({ "file_path": item["path"] })),
        "collabAgentToolCall" => (
            "Task".into(),
            json!({"description": item["tool"], "prompt": item["prompt"]}),
        ),
        _ => return None,
    };
    Some(AgentEvent::ToolCall {
        id: item["id"].as_str()?.into(),
        name,
        input,
    })
}

/// The result (and file changes) of a finished item.
fn tool_result(item: &Value) -> Vec<AgentEvent> {
    // The same kinds that `tool_call` shows.
    let Some(AgentEvent::ToolCall { id, .. }) = tool_call(item) else {
        return vec![];
    };
    let is_error = matches!(item["status"].as_str(), Some("failed" | "declined"));
    let mut events = Vec::new();
    let output = match item["type"].as_str() {
        Some("commandExecution") => item["aggregatedOutput"].clone(),
        Some("fileChange") => {
            if !is_error {
                let changes = item["changes"].as_array().into_iter().flatten();
                events.extend(changes.filter_map(diff));
            }
            Value::Null
        }
        Some("mcpToolCall") if !item["error"].is_null() => item["error"]["message"].clone(),
        Some("mcpToolCall") => {
            let uri = item["mcpAppUi"]["resourceUri"].as_str();
            if let (Some(uri), Some(server), Some(tool)) = (
                uri.or(item["mcpAppResourceUri"].as_str()),
                item["server"].as_str(),
                item["tool"].as_str(),
            ) {
                events.push(AgentEvent::McpAnswer {
                    id: id.clone(),
                    result: item["result"].clone(),
                    app: Some(McpAppRef {
                        server: server.into(),
                        tool: tool.into(),
                        uri: uri.into(),
                    }),
                });
            }
            item["result"]["content"].clone()
        }
        Some("dynamicToolCall") => item["contentItems"].clone(),
        _ => Value::Null,
    };
    events.push(AgentEvent::ToolResult {
        id,
        output,
        is_error,
    });
    events
}

/// One file change as a unified diff. Codex sends hunks for an update, but
/// the file's whole text for a new or deleted one.
fn diff(change: &Value) -> Option<AgentEvent> {
    let text = change["diff"].as_str()?;
    let whole = |sign: char, range: &dyn Fn(usize) -> String| {
        let lines: Vec<&str> = text.lines().collect();
        let body: String = lines.iter().map(|l| format!("{sign}{l}\n")).collect();
        format!("@@ {} @@\n{body}", range(lines.len()))
    };
    let unified = match change["kind"]["type"].as_str() {
        Some("add") => whole('+', &|n| format!("-0,0 +1,{n}")),
        Some("delete") => whole('-', &|n| format!("-1,{n} +0,0")),
        _ => text.to_string(),
    };
    Some(AgentEvent::Diff {
        path: change["path"].as_str()?.into(),
        unified,
    })
}

/// The 5-hour and weekly windows, told apart by their length.
fn limits(snapshot: &Value) -> Option<UsageInfo> {
    // Other limit ids are per-model extras, not the account's own windows.
    if snapshot["limitId"].as_str().is_some_and(|id| id != "codex") {
        return None;
    }
    let mut usage = UsageInfo::default();
    for window in [&snapshot["primary"], &snapshot["secondary"]] {
        let (pct, resets) = (
            window["usedPercent"].as_f64(),
            window["resetsAt"]
                .as_i64()
                .and_then(|s| chrono::DateTime::from_timestamp(s, 0)),
        );
        match window["windowDurationMins"].as_u64() {
            Some(300) => (usage.five_hour_pct, usage.five_hour_resets_at) = (pct, resets),
            Some(10_080) => (usage.seven_day_pct, usage.seven_day_resets_at) = (pct, resets),
            _ => {}
        }
    }
    (usage != UsageInfo::default()).then_some(usage)
}

/// The message as Codex takes it. It reads images; Markdown goes in as text.
fn input(text: &str, attachments: &[PathBuf]) -> Result<Vec<Value>, AdapterError> {
    use base64::Engine;
    let as_text = |t: &str| json!({"type": "text", "text": t, "text_elements": []});
    let mut items = Vec::new();
    for path in attachments {
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default();
        let mime = crate::attachments::mime_of(name).unwrap_or("application/octet-stream");
        let bytes = crate::sealed::read(path)?;
        items.push(match mime {
            "text/markdown" => as_text(&format!("{name}:\n\n{}", String::from_utf8_lossy(&bytes))),
            m if m.starts_with("image/") => {
                let data = base64::engine::general_purpose::STANDARD.encode(&bytes);
                json!({"type": "image", "url": format!("data:{m};base64,{data}")})
            }
            _ => return Err(AdapterError::Unsupported("this kind of attachment")),
        });
    }
    if !text.is_empty() {
        items.push(as_text(text));
    }
    Ok(items)
}

/// One running `codex app-server` with one open thread.
pub struct CodexSession {
    child: SharedChild,
    /// The chat's folder.
    dir: PathBuf,
    wire: Wire,
    state: Arc<Mutex<State>>,
}

impl CodexSession {
    /// The open thread's id.
    fn thread(&self) -> Option<String> {
        self.state.lock().unwrap().thread.clone()
    }
}

#[async_trait]
impl AgentSession for CodexSession {
    fn pid(&self) -> Option<u32> {
        child::pid(&self.child)
    }

    fn memory(&self) -> Option<child::Memory> {
        child::memory(&self.state)
    }

    async fn send_message(
        &mut self,
        text: &str,
        attachments: &[PathBuf],
    ) -> Result<(), AdapterError> {
        let params = json!({"threadId": self.thread(), "input": input(text, attachments)?});
        // Answered as soon as the turn exists; its events follow.
        let started = request(&self.wire, "turn/start", params).await?;
        let mut s = self.state.lock().unwrap();
        // The turn may already have ended by the time the reply is read.
        if started["turn"]["status"] == "inProgress" && s.turn.is_none() {
            s.turn = started["turn"]["id"].as_str().map(String::from);
        }
        Ok(())
    }

    async fn steer(&mut self, text: &str, attachments: &[PathBuf]) -> Result<Steer, AdapterError> {
        let turn = self.state.lock().unwrap().turn.clone();
        if let Some(turn) = turn {
            let params = json!({"threadId": self.thread(), "expectedTurnId": turn,
                "input": input(text, attachments)?});
            match request(&self.wire, "turn/steer", params).await {
                Ok(_) => return Ok(Steer::Joined),
                // That turn just ended, or takes no messages (compacting): a turn of its own.
                Err(AdapterError::Protocol(_)) => {}
                Err(e) => return Err(e),
            }
        }
        self.send_message(text, attachments).await?;
        Ok(Steer::OwnTurn)
    }

    async fn answer_permission(
        &mut self,
        id: &str,
        decision: PermissionDecision,
    ) -> Result<(), AdapterError> {
        let open = self.state.lock().unwrap().approvals.remove(id);
        let (raw, params, method) =
            open.ok_or_else(|| AdapterError::Protocol(format!("no open permission request {id}")))?;
        let result = if method == "item/tool/requestUserInput" {
            // Only "Skip" gets here: answers go through `answer_question`.
            json!({"answers": {}})
        } else if method == "item/permissions/requestApproval" {
            let granted = match decision {
                PermissionDecision::Deny => json!({}),
                _ => params["permissions"].clone(),
            };
            let scope = match decision {
                PermissionDecision::AlwaysAllow => "session",
                _ => "turn",
            };
            json!({"permissions": granted, "scope": scope})
        } else {
            json!({"decision": match decision {
                PermissionDecision::Allow => "accept",
                PermissionDecision::AlwaysAllow => "acceptForSession",
                PermissionDecision::Deny => "decline",
            }})
        };
        self.wire.write(&json!({"id": raw, "result": result})).await
    }

    async fn answer_question(
        &mut self,
        id: &str,
        answers: &[Vec<String>],
    ) -> Result<(), AdapterError> {
        let open = self.state.lock().unwrap().approvals.remove(id);
        let (raw, params, _) =
            open.ok_or_else(|| AdapterError::Protocol(format!("no open question {id}")))?;
        let given: serde_json::Map<String, Value> = questions(&params)
            .iter()
            .zip(answers)
            .filter(|(_, a)| !a.is_empty())
            .filter_map(|(q, a)| Some((q["id"].as_str()?.to_string(), json!({ "answers": a }))))
            .collect();
        self.wire
            .write(&json!({"id": raw, "result": {"answers": given}}))
            .await
    }

    fn mcp(&self) -> Option<McpHandle> {
        Some(McpHandle::Codex {
            wire: self.wire.clone(),
            thread: self.thread(),
            dir: self.dir.clone(),
        })
    }

    fn usage(&self) -> Option<UsageInfo> {
        self.state.lock().unwrap().usage.clone()
    }

    async fn interrupt(&mut self) -> Result<(), AdapterError> {
        let turn = self.state.lock().unwrap().turn.clone();
        let Some(turn) = turn else { return Ok(()) };
        let params = json!({"threadId": self.thread(), "turnId": turn});
        request(&self.wire, "turn/interrupt", params).await?;
        Ok(())
    }

    async fn shutdown(&mut self) -> Result<(), AdapterError> {
        // A CLI that no longer answers must not hold up the stop.
        let _ = tokio::time::timeout(std::time::Duration::from_secs(1), self.interrupt()).await;
        self.wire.close().await;
        child::stop(&self.child).await;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_subagents_thread_is_told_as_its_own_work() {
        let spawn = json!({"type": "collabAgentToolCall", "tool": "spawnAgent",
            "receiverThreadIds": ["t2"], "prompt": "Find the callers\nof login"});
        assert_eq!(
            started_agents(&spawn),
            vec![AgentEvent::TaskStarted {
                id: "t2".into(),
                tool: Some("t2".into()),
                kind: BackgroundKind::Agent,
                title: "Find the callers".into(),
            }]
        );
        // Waiting for one starts none.
        let wait =
            json!({"type": "collabAgentToolCall", "tool": "wait", "receiverThreadIds": ["t2"]});
        assert!(started_agents(&wait).is_empty());
        let said = subagent("t2", "item/agentMessage/delta", &json!({"delta": "Hi"}));
        assert_eq!(
            said,
            vec![AgentEvent::Subagent {
                parent: "t2".into(),
                model: None,
                event: Box::new(AgentEvent::TextDelta { text: "Hi".into() }),
            }]
        );
        let end = subagent(
            "t2",
            "turn/completed",
            &json!({"turn": {"status": "failed"}}),
        );
        assert_eq!(
            end,
            vec![AgentEvent::TaskEnded {
                id: "t2".into(),
                state: BackgroundEnd::Failed
            }]
        );
    }
}
