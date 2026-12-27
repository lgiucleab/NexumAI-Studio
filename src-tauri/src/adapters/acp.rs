//! A small client for ACP, the Agent Client Protocol: newline-delimited
//! JSON-RPC 2.0 over a child process's stdin/stdout. Every request, reply and
//! notification is one of the `agent-client-protocol` crate's typed messages;
//! the transport (tokio pipes, one reader task) is Nexum's own. It knows nothing about a
//! particular CLI: it matches replies to
//! requests, turns `session/update` notifications into [`AgentEvent`]s, and
//! turns `session/request_permission` into a permission card. Every other
//! request from the agent is refused, because Nexum declares no file-system or
//! terminal capability and never acts for the agent.

use super::child::{self, Input, Next, Source};
use super::line_diff::unified;
use crate::events::{AgentEvent, PermissionDecision};
use agent_client_protocol::v1::schema::{
    ContentBlock, PermissionOption, PermissionOptionKind, PromptRequest, RequestPermissionOutcome,
    RequestPermissionRequest, RequestPermissionResponse, SelectedPermissionOutcome,
    SessionNotification, SessionUpdate, ToolCallContent, ToolCallStatus,
};
use agent_client_protocol::{JsonRpcMessage, JsonRpcNotification, JsonRpcRequest, JsonRpcResponse};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::SystemTime;
use tokio::io::AsyncWriteExt;
use tokio::sync::{mpsc, oneshot};

/// JSON-RPC "method not found": the answer to agent requests Nexum doesn't serve.
const METHOD_NOT_FOUND: i64 = -32601;
/// JSON-RPC "invalid params": a request Nexum serves, but not in ACP's shape.
const INVALID_PARAMS: i64 = -32602;

/// What can go wrong talking to the agent.
#[derive(Debug, thiserror::Error)]
pub enum AcpError {
    /// The agent answered with a JSON-RPC error (a model failure, a bad request).
    #[error("{message}")]
    Rpc { code: i64, message: String },
    /// The agent's reply isn't the message ACP defines for the request.
    #[error("the agent sent an invalid reply: {0}")]
    Invalid(String),
    /// The agent's stdout closed before it answered: the process is gone.
    #[error("the agent closed the connection")]
    Closed,
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

/// Running numbers the agent reports, kept for the turn's end.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct AcpUsage {
    /// Cost of the conversation so far, as the last `usage_update` said.
    pub cost: Option<f64>,
    /// Tokens the context holds now, and the window size.
    pub used: Option<u64>,
    pub size: Option<u64>,
}

/// The turn that runs: a prompt that is not answered yet.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Prompt {
    /// The request's id.
    pub id: u64,
    pub started: SystemTime,
    /// The conversation's cost before it.
    pub before: f64,
}

/// State shared between the client and its reader task.
#[derive(Default, Serialize, Deserialize)]
struct Shared {
    /// Requests waiting for their reply, by id.
    #[serde(skip)]
    waiting: HashMap<u64, oneshot::Sender<Result<Value, AcpError>>>,
    /// Open permission requests: our string id → (the agent's raw id, its options).
    permissions: HashMap<String, (Value, Vec<PermissionOption>)>,
    /// Requests cancelled with their turn, by our id; its end tells of them.
    #[serde(default)]
    cancelled: Vec<String>,
    usage: AcpUsage,
    prompt: Option<Prompt>,
    /// The `/` commands the agent last announced.
    commands: Vec<String>,
    /// While a session loads, its replayed history isn't re-emitted.
    #[serde(skip)]
    replaying: bool,
    /// The session's start event, re-sent with the commands when they change.
    started: Option<AgentEvent>,
    next_id: u64,
    #[serde(skip)]
    closed: bool,
}

/// One ACP connection. Cheap to clone; clones share the connection.
#[derive(Clone)]
pub struct AcpClient {
    writer: Arc<tokio::sync::Mutex<Option<Input>>>,
    shared: Arc<Mutex<Shared>>,
}

impl AcpClient {
    /// Starts reading `stdout`; events go to `events`. The returned handle
    /// finishes when the agent's stdout closes, or the app leaves it.
    pub fn start(
        stdin: Input,
        stdout: Source,
        events: mpsc::Sender<AgentEvent>,
    ) -> (Self, tokio::task::JoinHandle<Next>) {
        let client = Self::with(stdin, Shared::default());
        let reader = client.read(stdout, events);
        (client, reader)
    }

    /// A client that knows `shared`; [`Self::read`] has to follow.
    fn with(stdin: Input, shared: Shared) -> Self {
        AcpClient {
            writer: Arc::new(tokio::sync::Mutex::new(Some(stdin))),
            shared: Arc::new(Mutex::new(shared)),
        }
    }

    /// The client of an agent that ran without the app, from its [`Self::memory`].
    pub fn again(stdin: Input, memory: Value) -> Result<Self, AcpError> {
        let mut shared: Shared =
            serde_json::from_value(memory).map_err(|e| AcpError::Invalid(e.to_string()))?;
        // An answer the last run waited for must not be taken for one of this run's.
        shared.next_id = chrono::Utc::now().timestamp_millis().unsigned_abs();
        Ok(Self::with(stdin, shared))
    }

    /// What [`Self::again`] needs.
    pub fn memory(&self) -> Option<child::Memory> {
        child::memory(&self.shared)
    }

    /// Reads `stdout` on its own task.
    pub fn read(
        &self,
        stdout: Source,
        events: mpsc::Sender<AgentEvent>,
    ) -> tokio::task::JoinHandle<Next> {
        let reader = self.clone();
        tokio::spawn(async move { reader.read_loop(stdout, events).await })
    }

    /// Files a new turn: `run` sends its message and waits for the answer.
    pub fn new_prompt(&self) -> Prompt {
        let mut s = self.shared.lock().unwrap();
        s.next_id += 1;
        let prompt = Prompt {
            id: s.next_id,
            started: SystemTime::now(),
            before: s.usage.cost.unwrap_or(0.0),
        };
        s.prompt = Some(prompt.clone());
        prompt
    }

    /// The turn that runs.
    pub fn running(&self) -> Option<Prompt> {
        self.shared.lock().unwrap().prompt.clone()
    }

    /// The answer to `prompt`, which ends its turn. `message` is what it says, unless an earlier
    /// run of the app sent it.
    pub fn run(
        &self,
        prompt: &Prompt,
        message: Option<PromptRequest>,
    ) -> impl Future<Output = Result<(), AcpError>> + Send + use<> {
        let (client, id) = (self.clone(), prompt.id);
        // Filed at once: the answer may be the first thing that is read.
        let reply = self.expect(id);
        async move {
            if let Some(message) = message {
                let params =
                    serde_json::to_value(&message).map_err(|e| AcpError::Invalid(e.to_string()))?;
                client.send(id, message.method(), params).await?;
            }
            let answer = reply?.await.unwrap_or(Err(AcpError::Closed));
            let mut s = client.shared.lock().unwrap();
            // Unless the app left it, or another one runs already.
            if !matches!(answer, Err(AcpError::Closed))
                && s.prompt.as_ref().is_some_and(|p| p.id == id)
            {
                s.prompt = None;
            }
            answer.map(|_| ())
        }
    }

    /// Sends `request` and waits for its reply, typed as ACP defines it.
    pub async fn request<R: JsonRpcRequest + Serialize>(
        &self,
        request: R,
    ) -> Result<R::Response, AcpError> {
        let method = request.method().to_owned();
        let result = self.request_raw(request).await?;
        R::Response::from_json(&method, result).map_err(|e| AcpError::Invalid(e.to_string()))
    }

    /// [`Self::request`] with the reply as sent, for fields the crate leaves out.
    pub async fn request_raw<R: JsonRpcRequest + Serialize>(
        &self,
        request: R,
    ) -> Result<Value, AcpError> {
        let params =
            serde_json::to_value(&request).map_err(|e| AcpError::Invalid(e.to_string()))?;
        self.call(request.method(), params).await
    }

    /// Sends a request the crate has no type for and waits for its reply.
    pub async fn call(&self, method: &str, params: Value) -> Result<Value, AcpError> {
        let id = {
            let mut s = self.shared.lock().unwrap();
            s.next_id += 1;
            s.next_id
        };
        let reply = self.expect(id)?;
        self.send(id, method, params).await?;
        reply.await.unwrap_or(Err(AcpError::Closed))
    }

    /// The reply to the request `id`, when it comes.
    fn expect(&self, id: u64) -> Result<oneshot::Receiver<Result<Value, AcpError>>, AcpError> {
        let (tx, rx) = oneshot::channel();
        let mut s = self.shared.lock().unwrap();
        if s.closed {
            return Err(AcpError::Closed);
        }
        s.waiting.insert(id, tx);
        Ok(rx)
    }

    /// Writes the request `id`.
    async fn send(&self, id: u64, method: &str, params: Value) -> Result<(), AcpError> {
        self.write(&json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}))
            .await
    }

    /// Sends a notification (no reply expected).
    pub async fn notify<N: JsonRpcNotification + Serialize>(
        &self,
        note: N,
    ) -> Result<(), AcpError> {
        let params = serde_json::to_value(&note).map_err(|e| AcpError::Invalid(e.to_string()))?;
        self.write(&json!({"jsonrpc": "2.0", "method": note.method(), "params": params}))
            .await
    }

    /// Answers the open permission request `id` with `decision`.
    pub async fn answer_permission(
        &self,
        id: &str,
        decision: PermissionDecision,
    ) -> Result<(), AcpError> {
        let (raw_id, options) = self
            .shared
            .lock()
            .unwrap()
            .permissions
            .remove(id)
            .ok_or_else(|| AcpError::Rpc {
                code: 0,
                message: format!("no open permission request {id}"),
            })?;
        let outcome = match permission_option(&options, decision) {
            Some(option) => {
                RequestPermissionOutcome::Selected(SelectedPermissionOutcome::new(option))
            }
            None => RequestPermissionOutcome::Cancelled,
        };
        self.reply(raw_id, RequestPermissionResponse::new(outcome))
            .await
    }

    /// Answers every open permission request "cancelled", as ACP asks of a
    /// client that cancels a turn.
    pub async fn cancel_permissions(&self) -> Result<(), AcpError> {
        let open: Vec<Value> = {
            let mut s = self.shared.lock().unwrap();
            let (ids, raw): (Vec<_>, Vec<_>) = s
                .permissions
                .drain()
                .map(|(id, (raw_id, _))| (id, raw_id))
                .unzip();
            s.cancelled.extend(ids);
            raw
        };
        for id in open {
            let cancelled = RequestPermissionResponse::new(RequestPermissionOutcome::Cancelled);
            self.reply(id, cancelled).await?;
        }
        Ok(())
    }

    /// The requests cancelled since the last call, except one the agent made again. Told only at
    /// the turn's end: by then the requests themselves were surely passed on.
    pub fn take_cancelled(&self) -> Vec<String> {
        let mut s = self.shared.lock().unwrap();
        let mut ids = std::mem::take(&mut s.cancelled);
        ids.retain(|id| !s.permissions.contains_key(id));
        ids
    }

    /// While `on`, `session/update`s are dropped (history replayed by `session/load`).
    pub fn set_replaying(&self, on: bool) {
        self.shared.lock().unwrap().replaying = on;
    }

    /// Remembers the session's start event; a later command list re-sends it.
    pub fn set_started(&self, event: AgentEvent) {
        self.shared.lock().unwrap().started = Some(event);
    }

    /// The latest usage the agent reported.
    pub fn usage(&self) -> AcpUsage {
        self.shared.lock().unwrap().usage.clone()
    }

    /// The `/` commands the agent last announced.
    pub fn commands(&self) -> Vec<String> {
        self.shared.lock().unwrap().commands.clone()
    }

    /// Closes stdin, which asks the agent to exit.
    pub async fn close(&self) {
        if let Some(mut stdin) = self.writer.lock().await.take() {
            let _ = stdin.shutdown().await;
        }
    }

    /// Answers the agent's request `id` with `result`.
    async fn reply(&self, id: Value, result: impl Serialize) -> Result<(), AcpError> {
        self.write(&json!({"jsonrpc": "2.0", "id": id, "result": result}))
            .await
    }

    /// Answers the agent's request `id` with a JSON-RPC error, from its own task:
    /// the reader must never wait on stdin, or a big prompt being written while
    /// the agent writes to us could deadlock.
    fn refuse(&self, id: &Value, code: i64, message: &str) {
        let (client, reply) = (
            self.clone(),
            json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}}),
        );
        tokio::spawn(async move { client.write(&reply).await });
    }

    /// Writes one JSON line.
    async fn write(&self, msg: &Value) -> Result<(), AcpError> {
        let mut guard = self.writer.lock().await;
        let w = guard.as_mut().ok_or(AcpError::Closed)?;
        w.write_all(format!("{msg}\n").as_bytes()).await?;
        w.flush().await?;
        Ok(())
    }

    /// Reads the agent's stdout until its end, routing every message.
    async fn read_loop(&self, mut stdout: Source, events: mpsc::Sender<AgentEvent>) -> Next {
        let mut buf = Vec::new();
        let end = loop {
            match stdout.next(&mut buf).await {
                Next::Line => {}
                end => break end,
            }
            let Ok(msg) = serde_json::from_slice::<Value>(&buf) else {
                continue;
            };
            for event in self.route(&msg) {
                // Nobody listening any more: keep draining so the agent never blocks.
                let _ = events.send(event).await;
            }
        };
        // Gone: every waiting request fails instead of hanging.
        let mut s = self.shared.lock().unwrap();
        s.closed = true;
        for (_, tx) in s.waiting.drain() {
            let _ = tx.send(Err(AcpError::Closed));
        }
        end
    }

    /// Handles one message from the agent; returns the events it produces.
    fn route(&self, msg: &Value) -> Vec<AgentEvent> {
        let method = msg["method"].as_str();
        let id = msg.get("id").filter(|v| !v.is_null());
        let params = &msg["params"];
        match (method, id) {
            // A reply to one of our requests.
            (None, Some(id)) => {
                let tx = id
                    .as_u64()
                    .and_then(|n| self.shared.lock().unwrap().waiting.remove(&n));
                if let Some(tx) = tx {
                    let result = match msg.get("error") {
                        Some(e) => Err(AcpError::Rpc {
                            code: e["code"].as_i64().unwrap_or(0),
                            message: e["message"].as_str().unwrap_or("").to_string(),
                        }),
                        None => Ok(msg["result"].clone()),
                    };
                    let _ = tx.send(result);
                }
                vec![]
            }
            (Some(m), Some(id)) if RequestPermissionRequest::matches_method(m) => {
                let Ok(request) = RequestPermissionRequest::parse_message(m, params) else {
                    // Unanswered, the agent would wait for a card that never comes.
                    self.refuse(id, INVALID_PARAMS, "not an ACP permission request");
                    return vec![];
                };
                let call = request.tool_call;
                // JSON-RPC ids start over in every process; the tool call's id
                // doesn't, so cards from before a restart never match new ones.
                let key = call.tool_call_id.0.to_string();
                self.shared
                    .lock()
                    .unwrap()
                    .permissions
                    .insert(key.clone(), (id.clone(), request.options));
                vec![AgentEvent::PermissionRequest {
                    id: key,
                    tool: call.fields.title.unwrap_or_default(),
                    input: call.fields.raw_input.unwrap_or(Value::Null),
                }]
            }
            // Any other request (fs/*, terminal/*): refused, we never act for the agent.
            (Some(_), Some(id)) => {
                self.refuse(id, METHOD_NOT_FOUND, "not supported by Nexum");
                vec![]
            }
            (Some(m), None) if SessionNotification::matches_method(m) => {
                // An update this crate doesn't know (a newer ACP) shows nothing, as before.
                let Ok(note) = SessionNotification::parse_message(m, params) else {
                    return vec![];
                };
                let update = note.update;
                let mut s = self.shared.lock().unwrap();
                match &update {
                    SessionUpdate::UsageUpdate(u) => {
                        s.usage = AcpUsage {
                            cost: u.cost.as_ref().map(|c| c.amount),
                            used: Some(u.used),
                            size: Some(u.size),
                        };
                    }
                    SessionUpdate::AvailableCommandsUpdate(u) => {
                        s.commands = u
                            .available_commands
                            .iter()
                            .map(|c| c.name.clone())
                            .collect();
                        let commands = s.commands.clone();
                        if let Some(AgentEvent::SessionStarted { commands: c, .. }) = &mut s.started
                        {
                            *c = commands;
                            if !s.replaying {
                                return vec![s.started.clone().unwrap()];
                            }
                        }
                    }
                    _ => {}
                }
                if s.replaying {
                    vec![]
                } else {
                    map_update(&update)
                }
            }
            _ => vec![],
        }
    }
}

/// The events one `session/update` produces (pure, so it can be tested alone).
/// User echoes and bookkeeping updates produce none, like the Claude adapter.
pub fn map_update(update: &SessionUpdate) -> Vec<AgentEvent> {
    match update {
        SessionUpdate::AgentMessageChunk(chunk) => match &chunk.content {
            ContentBlock::Text(t) if !t.text.is_empty() => vec![AgentEvent::TextDelta {
                text: t.text.clone(),
            }],
            _ => vec![],
        },
        SessionUpdate::AgentThoughtChunk(chunk) => match &chunk.content {
            ContentBlock::Text(t) if !t.text.is_empty() => vec![AgentEvent::Thinking {
                text: t.text.clone(),
            }],
            _ => vec![],
        },
        SessionUpdate::ToolCall(call) => vec![AgentEvent::ToolCall {
            id: call.tool_call_id.0.to_string(),
            name: call.title.clone(),
            input: call.raw_input.clone().unwrap_or(Value::Null),
        }],
        SessionUpdate::ToolCallUpdate(u) => match u.fields.status {
            Some(status @ (ToolCallStatus::Completed | ToolCallStatus::Failed)) => {
                let failed = status == ToolCallStatus::Failed;
                let mut events = vec![AgentEvent::ToolResult {
                    id: u.tool_call_id.0.to_string(),
                    output: serde_json::to_value(&u.fields.content).unwrap_or(Value::Null),
                    is_error: failed,
                }];
                if !failed {
                    events.extend(u.fields.content.iter().flatten().filter_map(edit));
                }
                events
            }
            _ => vec![],
        },
        // The whole plan each time, in the shape Codex's has.
        SessionUpdate::Plan(plan) => {
            let step = |e| {
                let e = serde_json::to_value(e).unwrap_or(Value::Null);
                json!({"step": e["content"], "status": e["status"]})
            };
            vec![AgentEvent::ToolCall {
                id: format!("plan-{}", uuid::Uuid::now_v7()),
                name: "update_plan".into(),
                input: json!({"plan": plan.entries.iter().map(step).collect::<Vec<_>>()}),
            }]
        }
        _ => vec![],
    }
}

/// The file change in a finished tool call, when it has one.
fn edit(content: &ToolCallContent) -> Option<AgentEvent> {
    let ToolCallContent::Diff(d) = content else {
        return None;
    };
    let unified = unified(d.old_text.as_deref().unwrap_or_default(), &d.new_text);
    (!unified.is_empty()).then(|| AgentEvent::Diff {
        path: d.path.clone(),
        unified,
    })
}

/// The agent's option id for `decision`, chosen by the option's `kind`, with
/// the usual ids as a fallback. None when the agent offered no matching option.
pub fn permission_option(
    options: &[PermissionOption],
    decision: PermissionDecision,
) -> Option<String> {
    let (kind, fallback) = match decision {
        PermissionDecision::Allow => (PermissionOptionKind::AllowOnce, "once"),
        PermissionDecision::AlwaysAllow => (PermissionOptionKind::AllowAlways, "always"),
        PermissionDecision::Deny => (PermissionOptionKind::RejectOnce, "reject"),
    };
    options
        .iter()
        .find(|o| o.kind == kind)
        .or_else(|| options.iter().find(|o| &*o.option_id.0 == fallback))
        .map(|o| o.option_id.0.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use agent_client_protocol::schema::ProtocolVersion;
    use agent_client_protocol::v1::schema::{InitializeRequest, PromptRequest};
    use tokio::io::{AsyncReadExt, duplex};

    /// Parses an update as the agent would send it.
    fn update(v: Value) -> SessionUpdate {
        serde_json::from_value(v).unwrap()
    }

    /// Parses permission options as the agent would send them.
    fn options(v: Value) -> Vec<PermissionOption> {
        serde_json::from_value(v).unwrap()
    }

    /// The options OpenCode 1.19.6 offers on a permission request (spike, 2026-12-10).
    fn spike_options() -> Value {
        json!([
            {"optionId": "once", "kind": "allow_once", "name": "Allow once"},
            {"optionId": "always", "kind": "allow_always", "name": "Always allow"},
            {"optionId": "reject", "kind": "reject_once", "name": "Reject"}
        ])
    }

    #[test]
    fn text_chunks_become_text_deltas() {
        let u = update(
            json!({"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "one"}}),
        );
        assert!(matches!(&map_update(&u)[..], [AgentEvent::TextDelta { text }] if text == "one"));
    }

    #[test]
    fn a_plan_becomes_a_checklist() {
        let u = update(json!({"sessionUpdate": "plan", "entries": [
            {"content": "Read", "priority": "high", "status": "in_progress"}]}));
        assert!(
            matches!(&map_update(&u)[..], [AgentEvent::ToolCall { name, input, .. }]
            if name == "update_plan"
                && *input == json!({"plan": [{"step": "Read", "status": "in_progress"}]}))
        );
    }

    #[test]
    fn tool_call_then_failed_update_maps_to_error_result() {
        let call = update(
            json!({"sessionUpdate": "tool_call", "toolCallId": "c1", "title": "bash", "rawInput": {"command": "ls"}}),
        );
        assert!(
            matches!(&map_update(&call)[..], [AgentEvent::ToolCall { id, name, .. }] if id == "c1" && name == "bash")
        );
        let running = update(
            json!({"sessionUpdate": "tool_call_update", "toolCallId": "c1", "status": "in_progress"}),
        );
        assert!(map_update(&running).is_empty());
        let failed = update(
            json!({"sessionUpdate": "tool_call_update", "toolCallId": "c1", "status": "failed", "content": []}),
        );
        assert!(
            matches!(&map_update(&failed)[..], [AgentEvent::ToolResult { id, is_error: true, .. }] if id == "c1")
        );
    }

    #[test]
    fn a_finished_edit_is_a_diff_and_a_failed_one_is_not() {
        let done = |status: &str| {
            map_update(&update(
                json!({"sessionUpdate": "tool_call_update", "toolCallId": "c1",
                "status": status, "content": [{"type": "diff", "path": "/p/a.ts",
                "oldText": "a\nb\n", "newText": "a\nc\n"}]}),
            ))
        };
        assert!(matches!(&done("completed")[..],
            [AgentEvent::ToolResult { .. }, AgentEvent::Diff { path, unified }]
            if path.ends_with("a.ts") && unified == "@@ -1,2 +1,2 @@\n a\n-b\n+c\n"));
        assert_eq!(done("failed").len(), 1);
    }

    #[test]
    fn thoughts_come_as_thinking() {
        let u = update(json!({"sessionUpdate": "agent_thought_chunk",
            "content": {"type": "text", "text": "hm"}}));
        assert_eq!(map_update(&u), [AgentEvent::Thinking { text: "hm".into() }]);
    }

    #[test]
    fn commands_and_user_chunks_are_dropped() {
        let text = json!({"type": "text", "text": "x"});
        for u in [
            json!({"sessionUpdate": "user_message_chunk", "content": text}),
            json!({"sessionUpdate": "available_commands_update", "availableCommands": []}),
            json!({"sessionUpdate": "usage_update", "used": 1, "size": 2}),
        ] {
            assert!(map_update(&update(u.clone())).is_empty(), "{u}");
        }
    }

    #[test]
    fn permission_option_picks_by_kind() {
        let o = options(spike_options());
        assert_eq!(
            permission_option(&o, PermissionDecision::Allow).as_deref(),
            Some("once")
        );
        assert_eq!(
            permission_option(&o, PermissionDecision::AlwaysAllow).as_deref(),
            Some("always")
        );
        assert_eq!(
            permission_option(&o, PermissionDecision::Deny).as_deref(),
            Some("reject")
        );
        // Ids alone are enough when an agent leaves `kind` out.
        // An agent's own kinds, with the usual ids: the ids decide.
        let bare = options(json!([{"optionId": "reject", "name": "No", "kind": "reject_always"}]));
        assert_eq!(
            permission_option(&bare, PermissionDecision::Deny).as_deref(),
            Some("reject")
        );
        assert_eq!(permission_option(&bare, PermissionDecision::Allow), None);
    }

    /// A client wired to in-memory pipes: (client, agent's view of our stdin, agent's stdout writer, events).
    fn wired() -> (
        AcpClient,
        tokio::io::DuplexStream,
        tokio::io::DuplexStream,
        mpsc::Receiver<AgentEvent>,
    ) {
        let (our_stdin, agent_reads) = duplex(64 * 1024);
        let (agent_writes, our_stdout) = duplex(64 * 1024);
        let (tx, rx) = mpsc::channel(16);
        let (client, _) = AcpClient::start(Box::new(our_stdin), Source::of(our_stdout), tx);
        (client, agent_reads, agent_writes, rx)
    }

    /// Reads what the client wrote so far (waits briefly for it to arrive).
    async fn sent(pipe: &mut tokio::io::DuplexStream) -> String {
        let mut buf = vec![0; 64 * 1024];
        let n = tokio::time::timeout(std::time::Duration::from_secs(2), pipe.read(&mut buf))
            .await
            .expect("the client wrote nothing")
            .unwrap();
        String::from_utf8_lossy(&buf[..n]).into_owned()
    }

    #[tokio::test]
    async fn unknown_agent_requests_are_refused() {
        let (_client, mut agent_reads, mut agent_writes, mut rx) = wired();
        agent_writes
            .write_all(b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"fs/write_text_file\",\"params\":{\"path\":\"/x\",\"content\":\"hi\"}}\n")
            .await
            .unwrap();
        let reply: Value = serde_json::from_str(sent(&mut agent_reads).await.trim()).unwrap();
        assert_eq!(reply["id"], 1);
        assert_eq!(reply["error"]["code"], -32601);
        assert!(rx.try_recv().is_err(), "a refused request makes no event");
    }

    #[tokio::test]
    async fn responses_resolve_matching_requests() {
        let (client, mut agent_reads, mut agent_writes, _rx) = wired();
        let client_usage = client.clone();
        let pending = tokio::spawn(async move {
            client
                .request(InitializeRequest::new(ProtocolVersion::V1))
                .await
        });
        let req: Value = serde_json::from_str(sent(&mut agent_reads).await.trim()).unwrap();
        assert_eq!(req["method"], "initialize");
        let id = req["id"].as_u64().unwrap();
        // An unrelated notification first, then the matching reply.
        agent_writes
            .write_all(b"{\"jsonrpc\":\"2.0\",\"method\":\"session/update\",\"params\":{\"sessionId\":\"s\",\"update\":{\"sessionUpdate\":\"usage_update\",\"used\":1,\"size\":2,\"cost\":{\"amount\":0.5,\"currency\":\"USD\"}}}}\n")
            .await
            .unwrap();
        agent_writes
            .write_all(
                format!(
                    "{{\"jsonrpc\":\"2.0\",\"id\":{id},\"result\":{{\"protocolVersion\":1}}}}\n"
                )
                .as_bytes(),
            )
            .await
            .unwrap();
        let reply = pending.await.unwrap().unwrap();
        assert_eq!(reply.protocol_version, ProtocolVersion::V1);
        assert_eq!(client_usage.usage().cost, Some(0.5));
    }

    #[tokio::test]
    async fn rpc_errors_and_closed_pipes_fail_the_request() {
        let (client, mut agent_reads, mut agent_writes, _rx) = wired();
        let c = client.clone();
        let pending = tokio::spawn(async move { c.request(PromptRequest::new("s", vec![])).await });
        let req: Value = serde_json::from_str(sent(&mut agent_reads).await.trim()).unwrap();
        let id = req["id"].as_u64().unwrap();
        agent_writes
            .write_all(format!("{{\"jsonrpc\":\"2.0\",\"id\":{id},\"error\":{{\"code\":-32603,\"message\":\"Model is unavailable.\"}}}}\n").as_bytes())
            .await
            .unwrap();
        assert!(
            matches!(pending.await.unwrap(), Err(AcpError::Rpc { code: -32603, message }) if message.contains("unavailable"))
        );
        // The agent exits: a request waiting for a reply fails instead of hanging.
        let pending =
            tokio::spawn(async move { client.request(PromptRequest::new("s", vec![])).await });
        sent(&mut agent_reads).await;
        drop(agent_writes);
        assert!(matches!(pending.await.unwrap(), Err(AcpError::Closed)));
    }

    #[tokio::test]
    async fn permission_requests_become_cards_and_answers_echo_the_option() {
        let (client, mut agent_reads, mut agent_writes, mut rx) = wired();
        let req = json!({"jsonrpc": "2.0", "id": 0, "method": "session/request_permission", "params": {
            "sessionId": "s", "toolCall": {"toolCallId": "c9", "title": "ls -la", "rawInput": {"command": "ls -la"}}, "options": spike_options()}});
        agent_writes
            .write_all(format!("{req}\n").as_bytes())
            .await
            .unwrap();
        let card = rx.recv().await.unwrap();
        let AgentEvent::PermissionRequest { id, tool, .. } = card else {
            panic!("{card:?}")
        };
        assert_eq!(tool, "ls -la");
        // The tool call's id, unique across restarts (JSON-RPC ids start over at 0).
        assert_eq!(id, "c9");
        client
            .answer_permission(&id, PermissionDecision::Deny)
            .await
            .unwrap();
        let reply: Value = serde_json::from_str(sent(&mut agent_reads).await.trim()).unwrap();
        assert_eq!(reply["id"], 0);
        assert_eq!(reply["result"]["outcome"]["optionId"], "reject");
    }

    #[tokio::test]
    async fn replayed_history_makes_no_events() {
        let (client, _agent_reads, mut agent_writes, mut rx) = wired();
        client.set_replaying(true);
        agent_writes
            .write_all(b"{\"jsonrpc\":\"2.0\",\"method\":\"session/update\",\"params\":{\"sessionId\":\"s\",\"update\":{\"sessionUpdate\":\"agent_message_chunk\",\"content\":{\"type\":\"text\",\"text\":\"old\"}}}}\n")
            .await
            .unwrap();
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        assert!(rx.try_recv().is_err());
    }
}
