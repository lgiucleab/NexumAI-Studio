//! What every long-lived agent process needs, whatever it speaks: starting it
//! with piped streams, reading its lines, matching replies to requests,
//! reporting its exit, stopping its whole tree, and asking one question
//! through a chat (Hand off summaries, commit messages).

use super::{AccountRef, AdapterError, ClientKind, Spawned, agents, discovery};
use crate::events::{AgentEvent, PermissionDecision};
use crate::process::{output_within, spawn};
use crate::ssh::helper::{Control, Helper, Program, Rejoined};
use crate::ssh::place;
use nexum_helper::proto::{Pipe, Start};
use process_wrap::tokio::ChildWrapper;
use serde_json::Value;
use std::collections::HashMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::{mpsc, oneshot, watch};

/// The CLI process (and everything it starts), shared with the exit watcher.
pub type SharedChild = Arc<tokio::sync::Mutex<Box<dyn ChildWrapper>>>;

/// SIGTERM's number, without pulling in libc for one constant.
#[cfg(unix)]
const SIGTERM: i32 = 15;

/// How long a one-shot question may take.
const ONE_SHOT_TIMEOUT: Duration = Duration::from_secs(120);

/// What the app writes to a CLI. Shut down, the CLI reads its end.
pub type Input = Box<dyn AsyncWrite + Send + Unpin>;

/// A started CLI and its three streams.
pub struct Piped {
    pub child: SharedChild,
    pub stdin: Input,
    pub stdout: Source,
    pub stderr: Source,
}

/// How a chat's CLI goes on while the app is closed: in the background program, or on its host.
#[derive(Clone)]
pub struct Keep {
    pub helper: Arc<Helper>,
    /// What the next run of the app knows it by.
    pub tag: String,
    /// Turned true when the app closes without ending it.
    pub left: watch::Receiver<bool>,
    /// Its id in the background program, once it started.
    pub program: Arc<OnceLock<String>>,
}

/// What an adapter has to know to go on with a kept CLI, as it is now.
pub type Memory = Arc<dyn Fn() -> Value + Send + Sync>;

/// `state` as a [`Memory`].
pub fn memory<T: serde::Serialize + Send + 'static>(state: &Arc<Mutex<T>>) -> Option<Memory> {
    let state = state.clone();
    Some(Arc::new(move || {
        serde_json::to_value(&*state.lock().unwrap()).unwrap_or_default()
    }))
}

/// What [`memory`] gave an earlier run of the app.
pub fn recall<T: serde::de::DeserializeOwned>(memory: Value) -> Result<T, AdapterError> {
    serde_json::from_value(memory).map_err(|e| AdapterError::Protocol(e.to_string()))
}

impl std::fmt::Debug for Keep {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "keep {}", self.tag)
    }
}

/// What a CLI prints, line by line.
pub struct Source {
    pipe: BufReader<Box<dyn AsyncRead + Send + Unpin>>,
    /// Of a kept CLI: whom to tell what was taken in. The rest is there for the next run.
    kept: Option<(Control, Pipe, watch::Receiver<bool>)>,
    /// How far the lines given so far go.
    at: u64,
}

/// What [`Source::next`] found.
#[derive(Debug, PartialEq, Eq)]
pub enum Next {
    Line,
    /// The CLI closed it.
    End,
    /// The app closes, and the CLI goes on.
    Left,
}

impl Source {
    /// The lines of `pipe`.
    pub fn of(pipe: impl AsyncRead + Send + Unpin + 'static) -> Self {
        Self {
            pipe: BufReader::new(Box::new(pipe)),
            kept: None,
            at: 0,
        }
    }

    /// Reads the next line into `line`. Asking for it says that the last one was dealt with.
    // shortcut: lines still on their way to the chat's history when the app crashes are lost with
    // it; have the pump confirm them if that ever shows.
    pub async fn next(&mut self, line: &mut Vec<u8>) -> Next {
        line.clear();
        let read = match &mut self.kept {
            None => self.pipe.read_until(b'\n', line).await,
            Some((control, pipe, left)) => {
                control.seen(*pipe, self.at);
                tokio::select! {
                    biased;
                    Ok(_) = left.wait_for(|l| *l) => return Next::Left,
                    read = self.pipe.read_until(b'\n', line) => read,
                }
            }
        };
        match read {
            Ok(n @ 1..) => {
                self.at += n as u64;
                Next::Line
            }
            _ => Next::End,
        }
    }
}

/// `program` of the background program in the place of a child process.
fn piped(program: Program, left: watch::Receiver<bool>) -> Piped {
    let Program { control, out, err } = program;
    let source = |from: crate::ssh::helper::Output, pipe| Source {
        at: from.at,
        kept: Some((control.clone(), pipe, left.clone())),
        pipe: BufReader::new(Box::new(from.into_reader())),
    };
    Piped {
        stdin: Box::new(control.clone()),
        stdout: source(out, Pipe::Out),
        stderr: source(err, Pipe::Err),
        child: Arc::new(tokio::sync::Mutex::new(place::kept(control, left))),
    }
}

/// A CLI that went on without the app, where `left` says when this run leaves it again.
pub fn again(back: Rejoined, left: watch::Receiver<bool>) -> Piped {
    piped(back.program, left)
}

/// Starts `cmd` where it goes on without the app.
async fn start_kept(cmd: &std::process::Command, keep: Keep) -> Result<Piped, AdapterError> {
    let dir = cmd.get_current_dir();
    let start = match dir.and_then(place::split) {
        Some((host, there)) => {
            let (args, env) = (cmd.get_args(), cmd.get_envs());
            place::asks(host, cmd.get_program(), args, env, &there, None)
        }
        None => here(cmd),
    };
    let start = Start {
        tag: Some(keep.tag),
        ..start
    };
    let program = keep.helper.start(start).await.map_err(|e| match e {
        crate::ssh::SshError::Io(e) => AdapterError::spawn(e),
        e => AdapterError::Spawn(e.to_string()),
    })?;
    let _ = keep.program.set(program.control.id.clone());
    Ok(piped(program, keep.left))
}

/// What the background program on this computer is asked to start for `cmd`.
fn here(cmd: &std::process::Command) -> Start {
    let text = |s: &std::ffi::OsStr| s.to_string_lossy().into_owned();
    // The background program may be older than this app's variables: it gets them all.
    let own = std::env::vars_os().map(|(k, v)| (text(&k), Some(text(&v))));
    let more = cmd.get_envs().map(|(k, v)| (text(k), v.map(text)));
    Start {
        program: text(cmd.get_program()),
        args: cmd.get_args().map(text).collect(),
        cwd: cmd.get_current_dir().map(|d| text(d.as_os_str())),
        env: own.chain(more).collect(),
        terminal: None,
        tag: None,
    }
}

/// The CLI path and the environment every run of `client` gets.
pub fn cli_and_env(
    client: ClientKind,
    cli_override: Option<&Path>,
    account: &AccountRef,
    extra: &[(OsString, OsString)],
) -> Result<(PathBuf, Vec<(OsString, OsString)>), AdapterError> {
    let cli = discovery::cli_of(account, cli_override)?;
    let mut env = discovery::account_env(client, &cli, account.config_dir.as_deref());
    env.extend(
        agents::spec(client)
            .env
            .iter()
            .map(|(k, v)| ((*k).into(), (*v).into())),
    );
    env.extend(extra.iter().cloned());
    Ok((cli, env))
}

/// Starts `cmd` with its three streams piped; with `keep`, where it goes on without the app.
pub async fn start(mut cmd: Command, keep: Option<Keep>) -> Result<Piped, AdapterError> {
    use std::process::Stdio;
    if let Some(keep) = keep {
        return start_kept(cmd.as_std(), keep).await;
    }
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let mut child = spawn(cmd).await.map_err(AdapterError::spawn)?;
    Ok(Piped {
        stdin: Box::new(child.stdin().take().expect("stdin is piped")),
        stdout: Source::of(child.stdout().take().expect("stdout is piped")),
        stderr: Source::of(child.stderr().take().expect("stderr is piped")),
        child: Arc::new(tokio::sync::Mutex::new(child)),
    })
}

/// Its process on this computer; none on a host, or once it ended.
pub fn pid(child: &SharedChild) -> Option<u32> {
    child.try_lock().ok()?.id()
}

/// Waits (up to 10 s) for the CLI to be reaped and returns its exit code.
/// Polls so it never holds the lock that `stop` needs.
pub async fn exit_code(child: &SharedChild) -> Option<i32> {
    for _ in 0..200 {
        match child.lock().await.try_wait() {
            Ok(Some(status)) => return status.code(),
            Ok(None) => {}
            Err(_) => return None,
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    None
}

/// Ends a CLI whose stdin was just closed, and everything it started.
pub async fn stop(child: &SharedChild) {
    // Closing stdin asked the CLI to exit; give it a second.
    let mut child = child.lock().await;
    let exited = tokio::time::timeout(Duration::from_secs(1), child.wait())
        .await
        .is_ok();
    // On Unix, ask the whole group to terminate so tools the agent started
    // (dev servers, watchers) can clean up. On Windows the Job Object kill
    // below ends the tree.
    #[cfg(unix)]
    if !exited {
        let _ = child.signal(SIGTERM);
        let _ = tokio::time::timeout(Duration::from_millis(500), child.wait()).await;
    }
    #[cfg(windows)]
    let _ = exited;
    // Kill whatever is left of the tree, even after a clean exit: grandchildren
    // the agent started outlive their parent otherwise. Errors here mean
    // "nothing left to kill".
    let _ = child.start_kill();
    let _ = tokio::time::timeout(Duration::from_secs(1), child.wait()).await;
}

/// Maps each line of `source` to events and sends them, until it ends or the app leaves it.
/// Invalid UTF-8 is replaced instead of ending the loop, and the pipe keeps
/// being drained even when nobody listens, so the CLI never blocks on a full pipe.
pub async fn for_each_line<F>(mut source: Source, mut map: F, tx: &mpsc::Sender<AgentEvent>) -> Next
where
    F: FnMut(&str) -> Vec<AgentEvent>,
{
    let mut buf = Vec::new();
    loop {
        match source.next(&mut buf).await {
            Next::Line => {}
            end => return end,
        }
        let line = String::from_utf8_lossy(&buf);
        // Mapped even when nobody listens: replies must still reach their request.
        for event in map(line.trim_end_matches(['\r', '\n'])) {
            let _ = tx.send(event).await;
        }
    }
}

/// Reports stderr lines that say ERROR: agents log freely there.
pub fn watch_stderr(stderr: Source, tx: mpsc::Sender<AgentEvent>) {
    tokio::spawn(async move {
        let error = |line: &str| match line.contains("ERROR") {
            true => vec![AgentEvent::Error {
                message: line.into(),
            }],
            false => vec![],
        };
        for_each_line(stderr, error, &tx).await;
    });
}

/// Turns a failed start into "too old" when the CLI's version explains it.
/// Asked only then: running `--version` first would slow every chat's start.
pub async fn explain(
    error: AdapterError,
    client: ClientKind,
    cli: &Path,
    env: &[(OsString, OsString)],
) -> AdapterError {
    let Some(found) = version(client, cli, env).await else {
        return error;
    };
    match agents::needs(client, &found) {
        Some(needed) => AdapterError::TooOld {
            client,
            found,
            needed,
        },
        None => error,
    }
}

/// The CLI's version, as it prints it.
pub async fn version(
    client: ClientKind,
    cli: &Path,
    env: &[(OsString, OsString)],
) -> Option<String> {
    let mut cmd = Command::new(cli);
    cmd.args(agents::spec(client).version)
        .envs(env.iter().map(|(k, v)| (k, v)));
    let out = output_within(cmd, None, Duration::from_secs(10))
        .await
        .ok()?;
    agents::parse_version(&String::from_utf8_lossy(&out.stdout))
}

/// Asks one question through a fresh chat and returns the reply. Nobody is
/// there to approve anything, so every permission request is refused.
pub async fn ask_once(
    mut spawned: Spawned,
    prompt: &str,
    stdin: &str,
) -> Result<String, AdapterError> {
    let run = async {
        let question = if stdin.is_empty() {
            prompt.to_string()
        } else {
            format!("{prompt}\n\n{stdin}")
        };
        spawned.session.send_message(&question, &[]).await?;
        let (mut reply, mut error) = (String::new(), None);
        while let Some(event) = spawned.events.recv().await {
            match event {
                AgentEvent::TextDelta { text } => reply.push_str(&text),
                AgentEvent::Error { message } => error = Some(message),
                AgentEvent::PermissionRequest { id, .. } => {
                    spawned
                        .session
                        .answer_permission(&id, PermissionDecision::Deny)
                        .await?;
                }
                AgentEvent::TurnEnd {
                    is_error: false, ..
                } => return Ok(reply.replace("\r\n", "\n").trim().to_string()),
                AgentEvent::TurnEnd { .. } | AgentEvent::Exited { .. } => break,
                _ => {}
            }
        }
        Err(AdapterError::Spawn(error.unwrap_or_default()))
    };
    let result = tokio::time::timeout(ONE_SHOT_TIMEOUT, run)
        .await
        .unwrap_or_else(|_| Err(AdapterError::Spawn("the CLI took too long".into())));
    let _ = spawned.session.shutdown().await;
    result
}

/// Requests waiting for their reply, by id.
type Waiting = HashMap<u64, oneshot::Sender<Result<Value, AdapterError>>>;

/// One JSON-lines connection: writes requests and waits for their replies.
/// Cheap to clone; clones share the connection.
#[derive(Clone)]
pub struct Wire {
    writer: Arc<tokio::sync::Mutex<Option<Input>>>,
    /// `None` once the CLI is gone.
    waiting: Arc<Mutex<Option<Waiting>>>,
    next_id: Arc<std::sync::atomic::AtomicU64>,
}

/// The error of a CLI that left before it answered.
fn closed() -> AdapterError {
    AdapterError::Protocol("the CLI closed the connection".into())
}

impl Wire {
    /// A connection over `stdin`; `read` must be started for replies to arrive.
    pub fn new(stdin: Input) -> Self {
        Wire {
            writer: Arc::new(tokio::sync::Mutex::new(Some(stdin))),
            waiting: Arc::new(Mutex::new(Some(HashMap::new()))),
            next_id: Arc::default(),
        }
    }

    /// [`Self::new`] to a CLI that an earlier run of the app talked to: an answer that run waited
    /// for must not be taken for one of this run's.
    pub fn again(stdin: Input) -> Self {
        let wire = Self::new(stdin);
        let now = chrono::Utc::now().timestamp_millis().unsigned_abs();
        wire.next_id
            .store(now, std::sync::atomic::Ordering::Relaxed);
        wire
    }

    /// Writes one JSON line.
    pub async fn write(&self, msg: &Value) -> Result<(), AdapterError> {
        self.write_line(&format!("{msg}\n")).await
    }

    /// Writes one line that is already encoded.
    pub async fn write_line(&self, line: &str) -> Result<(), AdapterError> {
        let mut guard = self.writer.lock().await;
        let stdin = guard.as_mut().ok_or_else(closed)?;
        stdin.write_all(line.as_bytes()).await?;
        stdin.flush().await?;
        Ok(())
    }

    /// [`Self::write`] from its own task: the reader must never wait on stdin,
    /// or a big prompt being written while the CLI writes to us could deadlock.
    pub fn write_later(&self, msg: Value) {
        let wire = self.clone();
        tokio::spawn(async move { wire.write(&msg).await });
    }

    /// Sends the request `make` builds for a new id and waits for its reply.
    pub async fn call(&self, make: impl FnOnce(u64) -> Value) -> Result<Value, AdapterError> {
        let id = self.id();
        self.call_as(id, make(id)).await
    }

    /// A new request's id.
    pub fn id(&self) -> u64 {
        self.next_id
            .fetch_add(1, std::sync::atomic::Ordering::Relaxed)
            + 1
    }

    /// Sends `msg`, whose id is `id`, and waits for its reply.
    pub async fn call_as(&self, id: u64, msg: Value) -> Result<Value, AdapterError> {
        let reply = self.expect(id)?;
        self.write(&msg).await?;
        reply.await.unwrap_or_else(|_| Err(closed()))
    }

    /// The reply to the request `id`, when it comes.
    pub fn expect(
        &self,
        id: u64,
    ) -> Result<oneshot::Receiver<Result<Value, AdapterError>>, AdapterError> {
        let (tx, rx) = oneshot::channel();
        self.waiting
            .lock()
            .unwrap()
            .as_mut()
            .ok_or_else(closed)?
            .insert(id, tx);
        Ok(rx)
    }

    /// Hands a reply to the request that waits for it.
    pub fn settle(&self, id: &Value, result: Result<Value, AdapterError>) {
        let tx = id
            .as_u64()
            .and_then(|id| self.waiting.lock().unwrap().as_mut()?.remove(&id));
        if let Some(tx) = tx {
            let _ = tx.send(result);
        }
    }

    /// The CLI is gone, or the app leaves it: every waiting request fails.
    pub fn end(&self, how: &Next) {
        let waiting = self.waiting.lock().unwrap().take();
        if *how == Next::Left {
            for (_, tx) in waiting.into_iter().flatten() {
                let _ = tx.send(Err(AdapterError::Left));
            }
        }
    }

    /// Closes stdin, which asks the CLI to exit.
    pub async fn close(&self) {
        if let Some(mut stdin) = self.writer.lock().await.take() {
            let _ = stdin.shutdown().await;
        }
    }

    /// Reads `stdout` on its own task until it closes: `route` turns each
    /// message into events. Then every waiting request fails and the exit is
    /// reported, so the UI never waits for a CLI that is gone.
    pub fn read(
        &self,
        stdout: Source,
        child: SharedChild,
        tx: mpsc::Sender<AgentEvent>,
        mut route: impl FnMut(Value) -> Vec<AgentEvent> + Send + 'static,
    ) {
        let wire = self.clone();
        tokio::spawn(async move {
            let each = |line: &str| serde_json::from_str(line).map_or(vec![], &mut route);
            let end = for_each_line(stdout, each, &tx).await;
            wire.end(&end);
            if end == Next::Left {
                return;
            }
            let code = exit_code(&child).await;
            let _ = tx.send(AgentEvent::Exited { code }).await;
        });
    }
}
