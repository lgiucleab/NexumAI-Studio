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
    AgentEvent, BackgroundEnd, BackgroundKind, GoalStep, McpAppRef, PermissionDecision, UsageInfo,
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
        model: Option<&str>,
        prompt: &str,
        stdin: &str,
    ) -> Result<String, AdapterError> {
        let options = SpawnOptions {
            permission_mode: Some("read-only".into()),
            model: model.map(Into::into),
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
            let models = super::models::shown(&request(&wire, "model/list", json!({})).await?);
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
        "item/agentMessage/delta"
        | "item/reasoning/summaryTextDelta"
        | "item/reasoning/summaryPartAdded" => words(method, params),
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
        "serverRequest/resolved" => s
            .approvals
            .extract_if(|_, (id, ..)| *id == params["requestId"])
            .map(|(id, _)| super::taken_back(id))
            .collect(),
        "turn/started" => {
            s.turn = params["turn"]["id"].as_str().map(String::from);
            vec![AgentEvent::TurnStarted]
        }
        "thread/goal/updated" => serde_json::from_value(params["goal"].clone())
            .map(|goal| vec![AgentEvent::Goal { goal: Some(goal) }])
            .unwrap_or_default(),
        "thread/goal/cleared" => vec![AgentEvent::Goal { goal: None }],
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

/// What a piece of an answer or of a thinking summary says.
fn words(method: &str, params: &Value) -> Vec<AgentEvent> {
    let text = match method {
        // The first part needs no space before it.
        "item/reasoning/summaryPartAdded" if params["summaryIndex"] != 0 => "\n\n",
        _ => params["delta"].as_str().unwrap_or_default(),
    };
    match text {
        "" => vec![],
        text if method == "item/agentMessage/delta" => {
            vec![AgentEvent::TextDelta { text: text.into() }]
        }
        text => vec![AgentEvent::Thinking { text: text.into() }],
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
            let Some((tool, input)) = elicitation(params) else {
                // Not "decline": Codex would keep that as the user's own refusal.
                wire.write_later(json!({"id": id, "result": {"action": "cancel"}}));
                return vec![];
            };
            // It names no item.
            let key = format!("elicitation-{id}");
            state
                .approvals
                .insert(key.clone(), (id.clone(), params.clone(), method.into()));
            return vec![AgentEvent::PermissionRequest {
                id: key,
                tool,
                input,
            }];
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

/// The tool name of a request to open a connector's link.
const LINK_TOOL: &str = "OpenLink";

/// What to show for a connector's (an MCP server's) question: the tool and input of a permission
/// card, or of a question for each field of its form. None: it can't be shown, or asks for a
/// secret, which must never pass through the chat. The words are the server's, so its name is
/// always there. `once`: "always allow" makes no sense for it.
fn elicitation(params: &Value) -> Option<(String, Value)> {
    let server = params["serverName"].as_str()?;
    let message = params["message"].as_str()?;
    if params["mode"] == "url" {
        let url = params["url"]
            .as_str()
            .filter(|u| u.starts_with("https://"))?;
        let why = format!("{server}: {message}");
        return Some((
            LINK_TOOL.into(),
            json!({"url": url, "description": why, "once": true}),
        ));
    }
    let schema = &params["requestedSchema"];
    let fields = schema["properties"].as_object()?;
    if fields.is_empty() {
        let mut message = message.to_string();
        // What the tool would be called with is part of what the user allows.
        let given = &params["_meta"]["tool_params"];
        if given.is_object() {
            message.push_str(&format!("\n{given:#}"));
        }
        return Some((
            format!("MCP: {server}"),
            json!({"message": message, "once": true}),
        ));
    }
    let mut asked = Vec::new();
    for (name, field) in fields {
        let choices = choices(field)?;
        let said: Vec<&str> = [&field["title"], &field["description"]]
            .into_iter()
            .filter_map(Value::as_str)
            .collect();
        let words = format!("{name} {}", said.join(" ")).to_lowercase();
        let secret = [
            "password", "secret", "token", "api key", "api_key", "apikey",
        ];
        if choices.is_empty()
            && (field["format"] == "password" || secret.iter().any(|s| words.contains(s)))
        {
            return None;
        }
        let said = if said.is_empty() {
            name.clone()
        } else {
            said.join(": ")
        };
        let question = match asked.is_empty() {
            true => format!("{server}: {message}\n{said}"),
            false => said,
        };
        let options: Vec<Value> = choices
            .iter()
            .map(|(label, _)| json!({"label": label, "description": ""}))
            .collect();
        asked.push(
            json!({"question": question, "header": name, "multiSelect": false,
            "options": options, "fixed": !choices.is_empty()}),
        );
    }
    Some((
        crate::events::QUESTION_TOOL.into(),
        json!({ "questions": asked }),
    ))
}

/// The answers a form's `field` takes, as shown and as sent; empty: any text. None: a kind that
/// can't be asked.
/// shortcut: no numbers and no several-of-a-list; add them when a connector needs one.
fn choices(field: &Value) -> Option<Vec<(String, Value)>> {
    let text = |v: &Value| v.as_str().map(String::from);
    if field["type"] == "boolean" {
        return Some(
            [true, false]
                .map(|b| (b.to_string(), json!(b)))
                .into_iter()
                .collect(),
        );
    }
    if field["type"] != "string" {
        return None;
    }
    if let Some(all) = field["oneOf"].as_array() {
        return all
            .iter()
            .map(|o| {
                Some((
                    text(&o["title"]).or_else(|| text(&o["const"]))?,
                    o["const"].clone(),
                ))
            })
            .collect();
    }
    let Some(all) = field["enum"].as_array() else {
        return Some(vec![]);
    };
    all.iter()
        .enumerate()
        .map(|(i, v)| Some((text(&field["enumNames"][i]).or_else(|| text(v))?, v.clone())))
        .collect()
}

/// Codex's reply once the user allowed a connector's question, or gave `answers` to its form.
fn elicited(params: &Value, answers: &[Vec<String>]) -> Value {
    let cancel = json!({"action": "cancel"});
    let Some(fields) = params["requestedSchema"]["properties"].as_object() else {
        return json!({"action": "accept", "content": null});
    };
    let mut content = serde_json::Map::new();
    for (i, (name, field)) in fields.iter().enumerate() {
        let value = match answers.get(i).and_then(|a| a.first()) {
            Some(answer) => match choices(field) {
                Some(all) if all.is_empty() => json!(answer),
                Some(all) => match all.into_iter().find(|(label, _)| label == answer) {
                    Some((_, value)) => value,
                    None => return cancel,
                },
                None => return cancel,
            },
            None => field["default"].clone(),
        };
        if !value.is_null() {
            content.insert(name.clone(), value);
        }
    }
    let required = params["requestedSchema"]["required"].as_array();
    let has = |name: &Value| name.as_str().is_some_and(|n| content.contains_key(n));
    if !required.is_none_or(|all| all.iter().all(has)) {
        return cancel;
    }
    json!({"action": "accept", "content": content})
}

/// What a subagent's own `thread` says, told as its work and not the chat's.
fn subagent(thread: &str, method: &str, params: &Value) -> Vec<AgentEvent> {
    let events = match method {
        "item/agentMessage/delta"
        | "item/reasoning/summaryTextDelta"
        | "item/reasoning/summaryPartAdded" => words(method, params),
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

/// The message as Codex takes it. It reads images; text goes in as text.
fn input(text: &str, attachments: &[PathBuf]) -> Result<Vec<Value>, AdapterError> {
    use base64::Engine;
    let as_text = |t: &str| json!({"type": "text", "text": t, "text_elements": []});
    let mut items = Vec::new();
    for path in attachments {
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default();
        let mime = crate::attachments::mime_of(name).unwrap_or("text/plain");
        let bytes = crate::sealed::read(path)?;
        items.push(match mime {
            m if m.starts_with("text/") => {
                as_text(&format!("{name}:\n\n{}", String::from_utf8_lossy(&bytes)))
            }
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
        } else if method == "mcpServer/elicitation/request" {
            match decision {
                PermissionDecision::Deny => json!({"action": "decline"}),
                _ => elicited(&params, &[]),
            }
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
        let (raw, params, method) =
            open.ok_or_else(|| AdapterError::Protocol(format!("no open question {id}")))?;
        if method == "mcpServer/elicitation/request" {
            let result = elicited(&params, answers);
            return self.wire.write(&json!({"id": raw, "result": result})).await;
        }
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

    async fn goal(&mut self, step: GoalStep) -> Result<(), AdapterError> {
        // Without its origin, Codex does not take it as the user's own word.
        let mut params = json!({"threadId": self.thread(), "origin": "user"});
        let method = match step {
            GoalStep::Clear => "thread/goal/clear",
            _ => "thread/goal/set",
        };
        match step {
            GoalStep::Set(objective) => {
                params["objective"] = json!(objective);
                params["status"] = json!("active");
            }
            GoalStep::Pause => params["status"] = json!("paused"),
            GoalStep::Resume => params["status"] = json!("active"),
            GoalStep::Clear => {}
        }
        request(&self.wire, method, params).await?;
        Ok(())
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

    /// What a connector (an MCP server) asks through Codex, with `extra` beside its message.
    fn asked(extra: Value) -> Value {
        let mut p = json!({"threadId": "t1", "turnId": null, "serverName": "tracker",
            "mode": "form", "_meta": null, "message": "Pick one"});
        p.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        p
    }

    fn form(fields: Value) -> Value {
        asked(json!({"requestedSchema": {"type": "object", "properties": fields}}))
    }

    #[test]
    fn a_connector_that_only_wants_a_yes_gets_the_permission_card() {
        let p = form(json!({}));
        let (tool, input) = elicitation(&p).unwrap();
        // Never the name of a tool of ours, which a saved rule could allow.
        assert_eq!(tool, "MCP: tracker");
        assert_eq!(input, json!({"message": "Pick one", "once": true}));
        assert_eq!(
            elicited(&p, &[]),
            json!({"action": "accept", "content": {}})
        );
        // What the tool gets is part of what is allowed.
        let mut p = p;
        p["_meta"] = json!({"tool_params": {"title": "Bug"}});
        let (_, input) = elicitation(&p).unwrap();
        assert!(
            input["message"]
                .as_str()
                .unwrap()
                .contains("\"title\": \"Bug\"")
        );
    }

    #[test]
    fn a_connectors_form_is_asked_as_questions_and_answered_with_its_own_values() {
        let p = form(json!({
            "a": {"type": "string", "title": "Name"},
            "b": {"type": "string", "oneOf": [{"const": "p1", "title": "Urgent"}]},
            "c": {"type": "boolean", "description": "Tell the team?"},
            "d": {"type": "string", "enum": ["x", "y"], "default": "y"},
        }));
        let (tool, input) = elicitation(&p).unwrap();
        assert_eq!(tool, crate::events::QUESTION_TOOL);
        let q = &input["questions"];
        assert_eq!(q[0]["question"], "tracker: Pick one\nName");
        assert_eq!(
            (&q[0]["options"], &q[0]["fixed"]),
            (&json!([]), &json!(false))
        );
        assert_eq!(
            (&q[1]["options"][0]["label"], &q[1]["fixed"]),
            (&json!("Urgent"), &json!(true))
        );
        assert_eq!(q[2]["question"], "Tell the team?");
        let given = |a: [&str; 4]| {
            let a = a.map(|x| {
                if x.is_empty() {
                    vec![]
                } else {
                    vec![x.to_string()]
                }
            });
            elicited(&p, &a)
        };
        assert_eq!(
            given(["Login", "Urgent", "true", ""]),
            json!({"action": "accept", "content": {"a": "Login", "b": "p1", "c": true, "d": "y"}})
        );
        assert_eq!(
            given(["Login", "Later", "", ""]),
            json!({"action": "cancel"})
        );
        // One it can't do without.
        let mut p = p;
        p["requestedSchema"]["required"] = json!(["a"]);
        assert_eq!(elicited(&p, &vec![vec![]; 4]), json!({"action": "cancel"}));
    }

    #[test]
    fn a_connectors_link_is_shown_before_it_opens() {
        let link = |url: &str| asked(json!({"mode": "url", "url": url, "elicitationId": "e"}));
        let p = link("https://tracker.example/sign-in");
        let (tool, input) = elicitation(&p).unwrap();
        assert_eq!(tool, LINK_TOOL);
        assert_eq!(
            input,
            json!({"url": "https://tracker.example/sign-in", "description": "tracker: Pick one", "once": true})
        );
        assert_eq!(
            elicited(&p, &[]),
            json!({"action": "accept", "content": null})
        );
        assert_eq!(elicitation(&link("file:///etc/passwd")), None);
    }

    #[test]
    fn what_a_connector_asks_that_cant_be_shown_is_not_shown() {
        for field in [
            json!({"type": "number"}),
            json!({"type": "array", "items": {"enum": ["x"]}}),
            json!({"type": "string", "format": "password"}),
            json!({"type": "string", "title": "API token"}),
        ] {
            assert_eq!(elicitation(&form(json!({"f": field}))), None, "{field}");
        }
        assert_eq!(
            elicitation(&form(json!({"password": {"type": "string"}}))),
            None
        );
        assert_eq!(elicitation(&asked(json!({"mode": "openaiForm"}))), None);
    }

    #[test]
    fn a_thinking_summary_keeps_its_parts_apart() {
        let part = |n| {
            words(
                "item/reasoning/summaryPartAdded",
                &json!({"summaryIndex": n}),
            )
        };
        assert_eq!(part(0), []);
        assert_eq!(
            part(1),
            [AgentEvent::Thinking {
                text: "\n\n".into()
            }]
        );
        assert_eq!(
            words("item/reasoning/summaryTextDelta", &json!({"delta": "hm"})),
            [AgentEvent::Thinking { text: "hm".into() }]
        );
    }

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
