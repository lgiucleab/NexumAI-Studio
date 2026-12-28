//! The chat adapter every ACP agent shares: runs the CLI's ACP server (its
//! arguments come from the table in `agents`) in the project folder, with the
//! account's own folder, and talks to it through [`AcpClient`]. One process
//! holds the whole conversation; a restart resumes it. Nexum never reads a
//! CLI's sign-in files: signing in is the CLI's own, in the built-in terminal.

use super::acp::{AcpClient, AcpError, Prompt};
use super::child::{self, Next, Piped, SharedChild, Source};
use super::{
    AccountRef, AdapterError, AgentAdapter, AgentSession, Capabilities, ClientKind, SpawnOptions,
    Spawned, Steer, agents,
};
use crate::accounts::claude::LaunchSpec;
use crate::events::{AgentEvent, PermissionDecision, UsageInfo};
use crate::process::{RunError, output_within};
use agent_client_protocol::v1::schema::{
    BlobResourceContents, CancelNotification, ContentBlock, EmbeddedResource,
    EmbeddedResourceResource, ImageContent, InitializeRequest, LoadSessionRequest,
    NewSessionRequest, PromptRequest, SessionConfigKind, SessionConfigOption,
    SessionConfigOptionCategory, SessionConfigSelectOptions, SetSessionConfigOptionRequest,
    TextContent, TextResourceContents,
};
use async_trait::async_trait;
use serde_json::{Value, json};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc;

/// How long a one-shot `opencode run` may take (Hand off summaries, commit messages).
const ONE_SHOT_TIMEOUT: Duration = Duration::from_secs(120);

/// Launches chats with one ACP agent.
#[derive(Debug, Clone)]
pub struct AcpAdapter {
    pub client: ClientKind,
    /// Explicit path to the CLI's executable; `None` = discovery.
    pub cli_override: Option<PathBuf>,
    /// Extra environment for the child process (used by tests; never credentials).
    pub extra_env: Vec<(OsString, OsString)>,
}

/// Turns an ACP failure into the adapter's error type.
fn acp_err(e: AcpError) -> AdapterError {
    AdapterError::Protocol(e.to_string())
}

/// Something the session lets us choose (its model or its mode), whichever
/// way the agent offers it.
#[derive(Default)]
struct Choice {
    current: Option<String>,
    values: Vec<String>,
    /// The config option's id; `None` = the older method of its own.
    option: Option<String>,
}

/// The session's `model` or `mode` choice, from the reply that opened it:
/// a config option, or the older `modes` / `models` lists.
fn choice(session: &Value, what: &str) -> Choice {
    let category = match what {
        "model" => SessionConfigOptionCategory::Model,
        _ => SessionConfigOptionCategory::Mode,
    };
    // Read one by one: a kind of option this crate doesn't know hides no other.
    let options: Vec<SessionConfigOption> = session["configOptions"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|o| serde_json::from_value(o.clone()).ok())
        .collect();
    let found = options.iter().find(|o| &*o.id.0 == what).or_else(|| {
        options
            .iter()
            .find(|o| o.category == Some(category.clone()))
    });
    if let Some((option, SessionConfigKind::Select(select))) = found.map(|o| (o, &o.kind)) {
        let values = match &select.options {
            SessionConfigSelectOptions::Ungrouped(list) => list.iter().collect(),
            SessionConfigSelectOptions::Grouped(groups) => {
                groups.iter().flat_map(|g| &g.options).collect::<Vec<_>>()
            }
            _ => vec![],
        };
        return Choice {
            current: Some(select.current_value.0.to_string()),
            values: values.iter().map(|v| v.value.0.to_string()).collect(),
            option: Some(option.id.0.to_string()),
        };
    }
    let (list, all, id, current) = match what {
        "model" => ("models", "availableModels", "modelId", "currentModelId"),
        _ => ("modes", "availableModes", "id", "currentModeId"),
    };
    Choice {
        current: session[list][current].as_str().map(String::from),
        values: session[list][all]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|v| v[id].as_str().map(String::from))
            .collect(),
        option: None,
    }
}

#[async_trait]
impl AgentAdapter for AcpAdapter {
    fn supports(&self) -> Capabilities {
        Capabilities {
            chat: true,
            permissions: true,
            // ACP has no 5-hour or weekly windows; some agents report cost instead.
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
        // These CLIs pick their own ids, so a new chat can't start under `new_id`.
        let mut spec = super::interactive_spec(
            self.client,
            self.cli_override.as_deref(),
            account,
            options,
            &self.extra_env,
        )?;
        if let (ClientKind::OpenCode, Some(m)) = (self.client, &options.model) {
            spec.args.extend(["--model".into(), m.into()]);
        }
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
        if self.client != ClientKind::OpenCode {
            let options = SpawnOptions {
                model: model.map(Into::into),
                ..Default::default()
            };
            let spawned = self.spawn(account, dir, options).await?;
            return child::ask_once(spawned, prompt, stdin).await;
        }
        let (cli, env) = child::cli_and_env(
            self.client,
            self.cli_override.as_deref(),
            account,
            &self.extra_env,
        )?;
        let mut cmd = tokio::process::Command::new(&cli);
        cmd.args(["run", "--format", "json"])
            .args(model.into_iter().flat_map(|m| ["--model", m]))
            .arg(prompt)
            .current_dir(dir)
            .envs(env);
        let out = output_within(cmd, Some(stdin.into()), ONE_SHOT_TIMEOUT)
            .await
            .map_err(|e| match e {
                RunError::Io(e) => AdapterError::Io(e),
                RunError::Timeout => AdapterError::Spawn("the CLI took too long".into()),
                RunError::Spawn(e) => AdapterError::Spawn(e.to_string()),
            })?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(AdapterError::Spawn(err));
        }
        Ok(join_text_parts(&String::from_utf8_lossy(&out.stdout)))
    }

    async fn spawn(
        &self,
        account: &AccountRef,
        project_dir: &Path,
        options: SpawnOptions,
    ) -> Result<Spawned, AdapterError> {
        let agents::Chat::Acp(args) = agents::spec(self.client).chat else {
            return Err(AdapterError::Unsupported("ACP"));
        };
        let (cli, env) = child::cli_and_env(
            self.client,
            self.cli_override.as_deref(),
            account,
            &self.extra_env,
        )?;
        let mut cmd = tokio::process::Command::new(&cli);
        cmd.args(args)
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
        let (client, reader) = AcpClient::start(stdin, stdout, tx.clone());
        watch(reader, stderr, &child, &tx);

        let cwd = crate::ssh::place::own(project_dir);
        let cwd = cwd.to_string_lossy().to_string();
        let setup = async {
            // Default client capabilities: no file system, no terminal.
            let agent = client
                .request_raw(InitializeRequest::new(
                    agent_client_protocol::schema::ProtocolVersion::V1,
                ))
                .await?;
            // Grok wants to be told to use the sign-in it already has.
            let methods = agent["authMethods"].as_array().into_iter().flatten();
            if methods.into_iter().any(|m| m["id"] == "cached_token") {
                client
                    .call("authenticate", json!({ "methodId": "cached_token" }))
                    .await?;
            }
            if let Some(id) = &options.resume {
                let can = &agent["agentCapabilities"];
                if options.fork {
                    let params = json!({"sessionId": id, "cwd": cwd, "mcpServers": []});
                    let r = client.call("session/fork", params).await?;
                    let id = r["sessionId"].as_str().map(String::from);
                    let id = id.ok_or_else(|| AcpError::Invalid("no session id".into()))?;
                    return Ok((id, r));
                }
                // The replayed history is already in Nexum's own store.
                client.set_replaying(true);
                let opened = if can["loadSession"] != true
                    && !can["sessionCapabilities"]["resume"].is_null()
                {
                    let params = json!({"sessionId": id, "cwd": cwd, "mcpServers": []});
                    client.call("session/resume", params).await
                } else {
                    let load = LoadSessionRequest::new(id.clone(), &cwd);
                    client.request_raw(load).await
                };
                client.set_replaying(false);
                match opened {
                    Ok(r) => return Ok((id.clone(), r)),
                    // Gone (deleted, other machine): say so and start a new conversation.
                    Err(AcpError::Rpc { message, .. }) => {
                        let _ = tx.send(AgentEvent::Error { message }).await;
                    }
                    Err(e) => return Err(e),
                }
            }
            let r = client.request_raw(NewSessionRequest::new(&cwd)).await?;
            let id = r["sessionId"].as_str().map(String::from);
            let id = id.ok_or_else(|| AcpError::Invalid("no session id".into()))?;
            Ok::<_, AcpError>((id, r))
        };
        let (session_id, session) = match setup.await {
            Ok(v) => v,
            Err(e) => {
                let _ = child.lock().await.start_kill();
                return Err(child::explain(acp_err(e), self.client, &cli, &env).await);
            }
        };
        let (models, modes) = (choice(&session, "model"), choice(&session, "mode"));
        let mut model = models.current.clone();
        let wanted = [
            ("model", &options.model, &models),
            ("mode", &options.permission_mode, &modes),
        ];
        for (what, value, offered) in wanted {
            // Values this agent doesn't offer (Claude's, kept by a draft that
            // switched accounts) would only fail: the agent's default stays.
            let Some(value) = value.as_ref().filter(|v| offered.values.contains(v)) else {
                continue;
            };
            let set = match &offered.option {
                Some(option) => {
                    let request = SetSessionConfigOptionRequest::new(
                        session_id.clone(),
                        option.clone(),
                        value.as_str(),
                    );
                    client.request_raw(request).await
                }
                None => {
                    let params = json!({"sessionId": session_id, format!("{what}Id"): value});
                    client.call(&format!("session/set_{what}"), params).await
                }
            };
            match set {
                Ok(_) if what == "model" => model = Some(value.clone()),
                Ok(_) => {}
                // Keep the session: it still works with the agent's default.
                Err(e) => {
                    let message = format!("The agent did not accept {what} {value}: {e}");
                    let _ = tx.send(AgentEvent::Error { message }).await;
                }
            }
        }
        let started = AgentEvent::SessionStarted {
            cli_session_id: session_id.clone(),
            model,
            commands: client.commands(),
            skills: vec![],
            models: models.values,
            modes: modes.values,
        };
        // A command list announced later re-sends this, with the commands in it.
        client.set_started(started.clone());
        let _ = tx.send(started).await;

        Ok(Spawned {
            session: Box::new(AcpSession {
                child,
                client,
                session_id,
                events: tx,
                prompting: None,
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
        let session_id: String = child::recall(memory["session"].clone())?;
        let client = AcpClient::again(stdin, memory["client"].clone()).map_err(acp_err)?;
        let mut session = AcpSession {
            child,
            client,
            session_id,
            events: tx,
            prompting: None,
        };
        if let Some(prompt) = session.client.running() {
            session.follow(prompt, None);
        }
        let reader = session.client.read(stdout, session.events.clone());
        watch(reader, stderr, &session.child, &session.events);
        Ok(Spawned {
            session: Box::new(session),
            events: rx,
        })
    }
}

/// Reports what the agent logs, and its exit once `reader` found its end, so the UI never waits.
fn watch(
    reader: tokio::task::JoinHandle<Next>,
    stderr: Source,
    child: &SharedChild,
    tx: &mpsc::Sender<AgentEvent>,
) {
    let (exit_tx, exit_child) = (tx.clone(), child.clone());
    tokio::spawn(async move {
        if matches!(reader.await, Ok(Next::Left)) {
            return;
        }
        let code = child::exit_code(&exit_child).await;
        let _ = exit_tx.send(AgentEvent::Exited { code }).await;
    });
    child::watch_stderr(stderr, tx.clone());
}

/// Percent-encodes a file name for a URI: unreserved characters stay, every
/// other byte (spaces, `#`, `?`, non-ASCII) becomes `%XX`.
fn percent_encode(name: &str) -> String {
    name.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// ACP prompt blocks for attachments: images as `image`, text as an
/// embedded text `resource`, PDFs as a `resource` blob. Whether the model can
/// read an image or PDF is up to the model; it says so when it can't.
fn prompt_blocks(attachments: &[PathBuf]) -> std::io::Result<Vec<ContentBlock>> {
    use base64::Engine;
    let b64 = |b: &[u8]| base64::engine::general_purpose::STANDARD.encode(b);
    attachments
        .iter()
        .map(|path| {
            let name = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or_default();
            let mime = crate::attachments::mime_of(name).unwrap_or("text/plain");
            let bytes = crate::sealed::read(path)?;
            // Only the name goes in the uri: the copy's local path means nothing to the model.
            let uri = format!("file:///{}", percent_encode(name));
            let resource = |r| ContentBlock::Resource(EmbeddedResource::new(r));
            Ok(match mime {
                m if m.starts_with("text/") => {
                    resource(EmbeddedResourceResource::TextResourceContents(
                        TextResourceContents::new(String::from_utf8_lossy(&bytes), uri)
                            .mime_type(mime),
                    ))
                }
                "application/pdf" => resource(EmbeddedResourceResource::BlobResourceContents(
                    BlobResourceContents::new(b64(&bytes), uri).mime_type(mime),
                )),
                _ => ContentBlock::Image(ImageContent::new(b64(&bytes), mime)),
            })
        })
        .collect()
}

/// Joins the `text` parts of `opencode run --format json` output.
pub fn join_text_parts(stdout: &str) -> String {
    stdout
        .lines()
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .filter(|v| v["type"] == "text")
        .filter_map(|v| v["part"]["text"].as_str().map(String::from))
        .collect::<String>()
        .replace("\r\n", "\n")
        .trim()
        .to_string()
}

/// One running ACP server with one open session.
pub struct AcpSession {
    child: SharedChild,
    client: AcpClient,
    session_id: String,
    events: mpsc::Sender<AgentEvent>,
    /// The running turn, which ends when its prompt is answered.
    prompting: Option<tokio::task::JoinHandle<()>>,
}

/// How long a stopped turn gets to end before the next message goes anyway.
const STOP_LIMIT: std::time::Duration = std::time::Duration::from_secs(10);

impl AcpSession {
    /// Sends `message`, if there is one, and ends the turn `prompt` when it is answered: that only
    /// comes when the turn ends; the events stream meanwhile.
    fn follow(&mut self, prompt: Prompt, message: Option<PromptRequest>) {
        let (client, tx) = (self.client.clone(), self.events.clone());
        let answer = client.run(&prompt, message);
        self.prompting = Some(tokio::spawn(async move {
            let result = answer.await;
            let usage = client.usage();
            let is_error = match result {
                Ok(()) => false,
                // The process is gone (crash or Stop): Exited ends the turn, so the
                // service records a crash as an error and a Stop as a stop. Or the app
                // leaves it, and the next run ends the turn.
                Err(AcpError::Closed) => return,
                Err(e) => {
                    let message = e.to_string();
                    let _ = tx.send(AgentEvent::Error { message }).await;
                    true
                }
            };
            for id in client.take_cancelled() {
                let _ = tx.send(super::taken_back(id)).await;
            }
            let _ = tx
                .send(AgentEvent::TurnEnd {
                    // usage_update carries the conversation's running cost: a turn's own
                    // cost is the difference (Limits sums turns, so totals would double).
                    cost_usd: usage.cost.map(|after| (after - prompt.before).max(0.0)),
                    is_error,
                    duration_ms: prompt.started.elapsed().ok().map(|d| d.as_millis() as u64),
                    context_tokens: usage.used,
                    context_window: usage.size,
                })
                .await;
        }));
    }
}

#[async_trait]
impl AgentSession for AcpSession {
    fn pid(&self) -> Option<u32> {
        child::pid(&self.child)
    }

    fn memory(&self) -> Option<child::Memory> {
        let (client, session) = (self.client.memory()?, self.session_id.clone());
        Some(Arc::new(
            move || json!({"session": session, "client": client()}),
        ))
    }

    async fn send_message(
        &mut self,
        text: &str,
        attachments: &[PathBuf],
    ) -> Result<(), AdapterError> {
        let mut prompt = prompt_blocks(attachments)?;
        // A message may be attachments alone: no empty text block then.
        if !text.is_empty() {
            prompt.push(ContentBlock::Text(TextContent::new(text)));
        }
        let message = PromptRequest::new(self.session_id.clone(), prompt);
        self.follow(self.client.new_prompt(), Some(message));
        Ok(())
    }

    /// ACP has no way to add to a running turn: it is stopped, then the message goes.
    async fn steer(&mut self, text: &str, attachments: &[PathBuf]) -> Result<Steer, AdapterError> {
        if let Some(turn) = self.prompting.take().filter(|t| !t.is_finished()) {
            self.interrupt().await?;
            let _ = tokio::time::timeout(STOP_LIMIT, turn).await;
        }
        self.send_message(text, attachments).await?;
        Ok(Steer::OwnTurn)
    }

    async fn answer_permission(
        &mut self,
        id: &str,
        decision: PermissionDecision,
    ) -> Result<(), AdapterError> {
        self.client
            .answer_permission(id, decision)
            .await
            .map_err(acp_err)
    }

    /// A message sent into a turn ends that turn, so none ever waits.
    fn unread(&self) -> Option<usize> {
        Some(0)
    }

    fn usage(&self) -> Option<UsageInfo> {
        None
    }

    async fn interrupt(&mut self) -> Result<(), AdapterError> {
        self.client.cancel_permissions().await.map_err(acp_err)?;
        self.client
            .notify(CancelNotification::new(self.session_id.clone()))
            .await
            .map_err(acp_err)
    }

    async fn shutdown(&mut self) -> Result<(), AdapterError> {
        let _ = self.interrupt().await;
        self.client.close().await;
        child::stop(&self.child).await;
        Ok(())
    }
}
