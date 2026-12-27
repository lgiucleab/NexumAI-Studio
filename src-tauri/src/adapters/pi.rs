//! Pi chat adapter: runs `pi --mode rpc` (one process per chat) and speaks
//! its JSON lines: commands with an id, replies of type `response`, and
//! events in between. Pi has no permission prompts of its own; only an
//! extension asks questions. The conversation is a session file, whose path
//! is the id that resumes it.

use super::child::{self, Piped, SharedChild, Source, Wire};
use super::{
    AccountRef, AdapterError, AgentAdapter, AgentSession, Capabilities, ClientKind, SpawnOptions,
    Spawned, Steer,
};
use crate::accounts::claude::LaunchSpec;
use crate::events::{AgentEvent, PermissionDecision, UsageInfo};
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;
use tokio::process::Command;
use tokio::sync::mpsc;

/// Launches Pi chats.
#[derive(Debug, Clone, Default)]
pub struct PiAdapter {
    /// Explicit path to the `pi` executable; `None` = discovery.
    pub cli_override: Option<PathBuf>,
    /// Extra environment for the child process (used by tests; never credentials).
    pub extra_env: Vec<(OsString, OsString)>,
}

/// The turn as the reader sees it.
#[derive(Default, Serialize, Deserialize)]
struct Turn {
    /// When the running turn was sent; `None` between turns.
    started: Option<SystemTime>,
    /// The request that sent the last message, until it is answered.
    prompt: Option<u64>,
    failed: bool,
    context: Option<u64>,
    window: Option<u64>,
}

/// A model as `provider/id`, which is what `--model` takes.
fn model_name(model: &Value) -> Option<String> {
    let (provider, id) = (model["provider"].as_str()?, model["id"].as_str()?);
    (provider != "unknown").then(|| format!("{provider}/{id}"))
}

/// Sends a command and returns its reply's `data`.
async fn command(wire: &Wire, mut msg: Value) -> Result<Value, AdapterError> {
    wire.call(|id| {
        msg["id"] = json!(id);
        msg
    })
    .await
}

#[async_trait]
impl AgentAdapter for PiAdapter {
    fn supports(&self) -> Capabilities {
        Capabilities {
            chat: true,
            permissions: false,
            usage: false,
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
        super::interactive_spec(
            ClientKind::Pi,
            self.cli_override.as_deref(),
            account,
            options,
            &self.extra_env,
        )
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
            model: model.map(Into::into),
            ..Default::default()
        };
        let spawned = self.spawn(account, dir, options).await?;
        child::ask_once(spawned, prompt, stdin).await
    }

    async fn spawn(
        &self,
        account: &AccountRef,
        project_dir: &Path,
        options: SpawnOptions,
    ) -> Result<Spawned, AdapterError> {
        let (cli, env) = child::cli_and_env(
            ClientKind::Pi,
            self.cli_override.as_deref(),
            account,
            &self.extra_env,
        )?;
        let mut cmd = Command::new(&cli);
        cmd.args(["--mode", "rpc"])
            .current_dir(project_dir)
            .envs(options.extra_env.clone())
            .envs(env.clone());
        if let Some(session) = &options.resume {
            let flag = if options.fork { "--fork" } else { "--session" };
            cmd.args([flag, session]);
        }
        let Piped {
            child,
            stdin,
            stdout,
            stderr,
        } = child::start(cmd, options.keep.clone()).await?;
        let (tx, rx) = mpsc::channel(256);
        let wire = Wire::new(stdin);
        let turn: Arc<Mutex<Turn>> = Arc::default();
        listen(&wire, &turn, stdout, stderr, &child, &tx);

        let setup = async {
            let state = command(&wire, json!({"type": "get_state"})).await?;
            let models = command(&wire, json!({"type": "get_available_models"})).await?;
            Ok((state, models))
        };
        let (state, listed) = match setup.await {
            Ok(v) => v,
            Err(e) => {
                let _ = child.lock().await.start_kill();
                return Err(child::explain(e, ClientKind::Pi, &cli, &env).await);
            }
        };
        let models: Vec<String> = listed["models"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(model_name)
            .collect();
        turn.lock().unwrap().window = state["model"]["contextWindow"].as_u64();
        let mut model = model_name(&state["model"]);
        // A model kept from another CLI's draft would only fail: Pi's own stays.
        let wanted = options.model.as_ref().filter(|m| models.contains(m));
        if let Some((provider, id)) = wanted.and_then(|m| m.split_once('/')) {
            let set = json!({"type": "set_model", "provider": provider, "modelId": id});
            match command(&wire, set).await {
                Ok(m) => {
                    model = options.model.clone();
                    turn.lock().unwrap().window = m["contextWindow"].as_u64();
                }
                Err(e) => {
                    let message = e.to_string();
                    let _ = tx.send(AgentEvent::Error { message }).await;
                }
            }
        }
        if let Some(level) = &options.effort {
            // A level the model lacks is Pi's to refuse; the chat works without it.
            let _ = command(&wire, json!({"type": "set_thinking_level", "level": level})).await;
        }
        let session_id = state["sessionFile"]
            .as_str()
            .ok_or_else(|| AdapterError::Protocol("no session file".into()))?;
        let _ = tx
            .send(AgentEvent::SessionStarted {
                cli_session_id: session_id.into(),
                model,
                commands: vec![],
                skills: vec![],
                models,
                modes: vec![],
            })
            .await;
        Ok(Spawned {
            session: Box::new(PiSession {
                child,
                wire,
                turn,
                events: tx,
            }),
            events: rx,
        })
    }

    async fn rejoin(
        &self,
        piped: Piped,
        _project_dir: &Path,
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
        let turn: Turn = child::recall(memory)?;
        let prompt = turn.prompt;
        let session = PiSession {
            child,
            wire,
            turn: Arc::new(Mutex::new(turn)),
            events: tx,
        };
        // Before the reader starts: the answer may be the first thing it reads.
        if let Some(id) = prompt {
            let reply = session.wire.expect(id)?;
            session.settle_prompt(async move { reply.await.unwrap_or(Err(AdapterError::Left)) });
        }
        listen(
            &session.wire,
            &session.turn,
            stdout,
            stderr,
            &session.child,
            &session.events,
        );
        Ok(Spawned {
            session: Box::new(session),
            events: rx,
        })
    }
}

/// Turns what Pi prints into events.
fn listen(
    wire: &Wire,
    turn: &Arc<Mutex<Turn>>,
    stdout: Source,
    stderr: Source,
    child: &SharedChild,
    tx: &mpsc::Sender<AgentEvent>,
) {
    let (reader, shared) = (wire.clone(), turn.clone());
    wire.read(stdout, child.clone(), tx.clone(), move |msg| {
        route(&reader, &mut shared.lock().unwrap(), &msg)
    });
    child::watch_stderr(stderr, tx.clone());
}

/// Handles one message from Pi; returns the events it produces.
fn route(wire: &Wire, turn: &mut Turn, msg: &Value) -> Vec<AgentEvent> {
    match msg["type"].as_str().unwrap_or_default() {
        "response" => {
            let result = if msg["success"] == true {
                Ok(msg["data"].clone())
            } else {
                Err(AdapterError::Protocol(
                    msg["error"].as_str().unwrap_or_default().to_string(),
                ))
            };
            wire.settle(&msg["id"], result);
            vec![]
        }
        "message_update" => {
            let event = &msg["assistantMessageEvent"];
            match event["delta"].as_str() {
                Some(text) if event["type"] == "text_delta" && !text.is_empty() => {
                    vec![AgentEvent::TextDelta { text: text.into() }]
                }
                Some(text) if event["type"] == "thinking_delta" && !text.is_empty() => {
                    vec![AgentEvent::Thinking { text: text.into() }]
                }
                _ => vec![],
            }
        }
        "message_end" => {
            let message = &msg["message"];
            if message["role"] != "assistant" {
                return vec![];
            }
            let tokens = ["input", "output", "cacheRead", "cacheWrite"]
                .iter()
                .filter_map(|k| message["usage"][k].as_u64())
                .sum::<u64>();
            if tokens > 0 {
                turn.context = Some(tokens);
            }
            turn.failed = message["stopReason"] == "error";
            match message["errorMessage"].as_str() {
                Some(error) if turn.failed => vec![AgentEvent::Error {
                    message: error.into(),
                }],
                _ => vec![],
            }
        }
        "tool_execution_start" => vec![AgentEvent::ToolCall {
            id: msg["toolCallId"].as_str().unwrap_or_default().into(),
            name: msg["toolName"].as_str().unwrap_or_default().into(),
            input: msg["args"].clone(),
        }],
        "tool_execution_end" => vec![AgentEvent::ToolResult {
            id: msg["toolCallId"].as_str().unwrap_or_default().into(),
            output: msg["result"]["content"].clone(),
            is_error: msg["isError"] == true,
        }],
        // With `willRetry` Pi tries the same turn again.
        "agent_end" if msg["willRetry"] != true => end_turn(turn).into_iter().collect(),
        "extension_ui_request" => match msg["method"].as_str() {
            Some("confirm") => vec![AgentEvent::PermissionRequest {
                id: msg["id"].as_str().unwrap_or_default().into(),
                tool: msg["title"].as_str().unwrap_or_default().into(),
                input: json!({ "message": msg["message"] }),
            }],
            // No card for these yet: unanswered, the extension would wait for ever.
            Some("select" | "input" | "editor") => {
                wire.write_later(json!({"type": "extension_ui_response",
                    "id": msg["id"], "cancelled": true}));
                vec![]
            }
            _ => vec![],
        },
        _ => vec![],
    }
}

/// Ends the running turn, if there is one.
fn end_turn(turn: &mut Turn) -> Option<AgentEvent> {
    let started = turn.started.take()?;
    Some(AgentEvent::TurnEnd {
        // Pi's figures are list prices, also for a subscription: not a cost.
        cost_usd: None,
        is_error: std::mem::take(&mut turn.failed),
        duration_ms: started.elapsed().ok().map(|d| d.as_millis() as u64),
        context_tokens: turn.context,
        context_window: turn.window,
    })
}

/// A `prompt` command. Pi reads images; Markdown goes in as text.
fn prompt(text: &str, attachments: &[PathBuf]) -> Result<Value, AdapterError> {
    use base64::Engine;
    let (mut texts, mut images) = (Vec::new(), Vec::new());
    for path in attachments {
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default();
        let mime = crate::attachments::mime_of(name).unwrap_or("application/octet-stream");
        let bytes = crate::sealed::read(path)?;
        match mime {
            "text/markdown" => {
                texts.push(format!("{name}:\n\n{}", String::from_utf8_lossy(&bytes)));
            }
            m if m.starts_with("image/") => images.push(json!({"type": "image", "mimeType": m,
                "data": base64::engine::general_purpose::STANDARD.encode(&bytes)})),
            _ => return Err(AdapterError::Unsupported("this kind of attachment")),
        }
    }
    texts.push(text.to_string());
    Ok(json!({"type": "prompt", "message": texts.join("\n\n"), "images": images}))
}

/// One running `pi --mode rpc` with one open session.
pub struct PiSession {
    child: SharedChild,
    wire: Wire,
    turn: Arc<Mutex<Turn>>,
    events: mpsc::Sender<AgentEvent>,
}

impl PiSession {
    /// Ends the turn when the answer to its message says that no agent runs for it. A slash
    /// command only answers when it is done, and may ask questions first.
    fn settle_prompt(
        &self,
        reply: impl Future<Output = Result<Value, AdapterError>> + Send + 'static,
    ) {
        let (turn, tx) = (self.turn.clone(), self.events.clone());
        tokio::spawn(async move {
            let reply = reply.await;
            if matches!(reply, Err(AdapterError::Left)) {
                return;
            }
            turn.lock().unwrap().prompt = None;
            let ended = match reply {
                // An extension's command: no agent ran, so no `agent_end` follows.
                Ok(data) if data["disposition"] == "handled" => end_turn(&mut turn.lock().unwrap()),
                Err(AdapterError::Protocol(message)) => {
                    let ended = {
                        let mut t = turn.lock().unwrap();
                        t.failed = true;
                        end_turn(&mut t)
                    };
                    let _ = tx.send(AgentEvent::Error { message }).await;
                    ended
                }
                _ => None,
            };
            if let Some(event) = ended {
                let _ = tx.send(event).await;
            }
        });
    }
}

#[async_trait]
impl AgentSession for PiSession {
    fn pid(&self) -> Option<u32> {
        child::pid(&self.child)
    }

    fn memory(&self) -> Option<child::Memory> {
        child::memory(&self.turn)
    }

    async fn send_message(
        &mut self,
        text: &str,
        attachments: &[PathBuf],
    ) -> Result<(), AdapterError> {
        let mut msg = prompt(text, attachments)?;
        let id = self.wire.id();
        msg["id"] = json!(id);
        {
            let mut turn = self.turn.lock().unwrap();
            (turn.started, turn.prompt) = (Some(SystemTime::now()), Some(id));
        }
        let wire = self.wire.clone();
        self.settle_prompt(async move { wire.call_as(id, msg).await });
        Ok(())
    }

    async fn steer(&mut self, text: &str, attachments: &[PathBuf]) -> Result<Steer, AdapterError> {
        if self.turn.lock().unwrap().started.is_none() {
            self.send_message(text, attachments).await?;
            return Ok(Steer::OwnTurn);
        }
        let mut msg = prompt(text, attachments)?;
        msg["streamingBehavior"] = "steer".into();
        command(&self.wire, msg).await?;
        Ok(Steer::Joined)
    }

    async fn answer_permission(
        &mut self,
        id: &str,
        decision: PermissionDecision,
    ) -> Result<(), AdapterError> {
        let confirmed = decision != PermissionDecision::Deny;
        self.wire
            .write(&json!({"type": "extension_ui_response", "id": id, "confirmed": confirmed}))
            .await
    }

    fn usage(&self) -> Option<UsageInfo> {
        None
    }

    async fn interrupt(&mut self) -> Result<(), AdapterError> {
        self.wire
            .write(&json!({"type": "abort", "id": "abort"}))
            .await
    }

    async fn shutdown(&mut self) -> Result<(), AdapterError> {
        let _ = self.interrupt().await;
        self.wire.close().await;
        child::stop(&self.child).await;
        Ok(())
    }
}
