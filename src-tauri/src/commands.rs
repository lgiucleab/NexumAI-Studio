//! Tauri commands: thin wrappers over accounts, projects, sessions and the
//! PTY. Every error reaches the frontend as `{ code, message }`; the code is
//! translated there (`errors.<code>` in the i18n files), the English message
//! is only for logs.

use crate::accounts::claude::AccountStatus;
use crate::accounts::login::{SIGN_IN_LIMIT, auth_status, login_command, sign_in};
use crate::accounts::{self, Account, shared};
use crate::adapters::acp_agent::AcpAdapter;
use crate::adapters::claude::ClaudeAdapter;
use crate::adapters::codex::CodexAdapter;
use crate::adapters::discovery::{account_env, cli_of, find_cli};
use crate::adapters::mcp::{McpAction, McpServers};
use crate::adapters::mcp_apps::McpAppRequest;
use crate::adapters::models::{self, ModelList};
use crate::adapters::pi::PiAdapter;
use crate::adapters::pty::{KeptTerminal, PtyEvent, PtyService, command_args};
use crate::adapters::update::AgentUpdate;
use crate::adapters::{AdapterError, AgentAdapter, ClientKind, agents, child, install};
use crate::background::{Background, Count, Work};
use crate::events::{AgentEvent, PermissionDecision};
use crate::files::{self, Folder, Kind, Op};
use crate::git::{self, leftover::KeptBranch};
use crate::layouts::{self, Layout};
use crate::mcp_frame::McpAppView;
use crate::projects::commands::{self as saved, CommandInput, SavedCommand};
use crate::projects::{self, Project, repos};
use crate::queue;
use crate::sessions::followups::{self, FollowUp};
use crate::sessions::fork::Fork;
use crate::sessions::messages::{self, StoredMessage};
use crate::sessions::service::kept::BackChat;
use crate::sessions::service::{CreationProgress, ServiceError, SessionService};
use crate::sessions::{self, NewSession, Session, rewind, sections};
use crate::ssh::place;
use crate::storage::key::{OsKeyStore, open_or_create};
use crate::storage::{Db, StorageError};
use crate::sync::commands::SyncParts;
use crate::usage::provider_usage::{self, LiveState, World};
use crate::usage::{self, AccountUsage, UsageSnapshot};
use base64::Engine;
use serde::Serialize;
use std::collections::HashMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::State;
use tauri::ipc::Channel;
use tokio::sync::watch;
use uuid::Uuid;

/// An error as the frontend receives it.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct ApiError {
    pub code: String,
    pub message: String,
}

impl ApiError {
    /// An error with `code` and an English log message.
    pub(crate) fn new(code: &str, message: impl std::fmt::Display) -> Self {
        Self {
            code: code.into(),
            message: message.to_string(),
        }
    }
}

impl From<StorageError> for ApiError {
    fn from(e: StorageError) -> Self {
        Self::new(e.code(), e)
    }
}

impl From<crate::issues::IssueError> for ApiError {
    fn from(e: crate::issues::IssueError) -> Self {
        Self::new(e.code(), e)
    }
}

impl From<ServiceError> for ApiError {
    fn from(e: ServiceError) -> Self {
        Self::new(e.code(), e)
    }
}

impl From<AdapterError> for ApiError {
    fn from(e: AdapterError) -> Self {
        let code = match e {
            AdapterError::CliNotFound(_) => "cli.missing",
            AdapterError::NotAllowed(_) => "cli.not_allowed",
            AdapterError::TooOld { .. } => "cli.too_old",
            _ => "cli.failed",
        };
        Self::new(code, e)
    }
}

impl From<files::FileError> for ApiError {
    fn from(e: files::FileError) -> Self {
        let code = match e {
            files::FileError::Edited(ref name) => return Self::new("undo.changed", name),
            files::FileError::Io(ref e) if e.kind() == std::io::ErrorKind::NotConnected => {
                "ssh.away"
            }
            files::FileError::Outside => "command.bad_path",
            files::FileError::Private => "file.private",
            files::FileError::TooBig => "file.too_big",
            files::FileError::Changed => "file.changed",
            files::FileError::Exists => "file.exists",
            files::FileError::TooLarge
            | files::FileError::NotText
            | files::FileError::NotImage
            | files::FileError::WrongKind => "file.no_preview",
            files::FileError::Io(_) => "file.failed",
        };
        Self::new(code, e)
    }
}

impl From<crate::attachments::AttachmentError> for ApiError {
    fn from(e: crate::attachments::AttachmentError) -> Self {
        Self::new(e.code(), e)
    }
}

impl From<crate::git::GitError> for ApiError {
    fn from(e: crate::git::GitError) -> Self {
        Self::new(e.code(), e)
    }
}

impl From<crate::market::MarketError> for ApiError {
    fn from(e: crate::market::MarketError) -> Self {
        Self::new(e.code(), e)
    }
}

impl From<crate::sync::SyncError> for ApiError {
    fn from(e: crate::sync::SyncError) -> Self {
        Self::from_sync(&e)
    }
}

impl ApiError {
    /// A sync error as the frontend receives it (also used for events).
    pub(crate) fn from_sync(e: &crate::sync::SyncError) -> Self {
        Self::new(e.code(), e)
    }
}

impl From<std::io::Error> for ApiError {
    fn from(e: std::io::Error) -> Self {
        Self::new("storage.io", e)
    }
}

/// Every error code the backend can send (each needs `errors.<code>` text).
pub const ERROR_CODES: &[&str] = &[
    "update.failed",
    "update.package",
    "keys.failed",
    "ports.changed",
    "resources.failed",
    "window.open",
    "window.icon",
    "ssh.address",
    "ssh.exists",
    "ssh.unknown",
    "ssh.changed",
    "ssh.auth",
    "ssh.locked",
    "ssh.config",
    "ssh.refused",
    "ssh.unreachable",
    "ssh.helper",
    "ssh.unsupported",
    "ssh.download",
    "ssh.away",
    "ssh.folder",
    "ssh.account",
    "ssh.in_use",
    "ssh.port",
    "ssh.stopped",
    "ssh.machine",
    "ssh.machine_left",
    "sound.failed",
    "speech.download",
    "speech.corrupt",
    "speech.not_downloaded",
    "speech.failed",
    "session.already_answered",
    "phone.sign_in",
    "phone.unreachable",
    "teams.invalid",
    "skills.changed",
    "skills.exists",
    "skills.files",
    "skills.gone",
    "skills.link",
    "skills.sign_in",
    "skills.too_big",
    "skills.too_many",
    "skills.unfit",
    "themes.address",
    "themes.fetch",
    "themes.none",
    "project.exists",
    "project.name",
    "drafts.full",
    "storage.key_unavailable",
    "storage.wrong_key",
    "storage.newer",
    "storage.full",
    "storage.sql",
    "storage.io",
    "account.in_use",
    "session.not_found",
    "session.busy",
    "session.no_copy",
    "session.in_team",
    "session.own_copy",
    "rewind.working",
    "rewind.changed",
    "rewind.files_failed",
    "rewind.send_first",
    "review.no_copy",
    "worktree.gone",
    "worktree.outside",
    "hooks.untrusted",
    "cleanup.changed",
    "hooks.archive_failed",
    "mcp.failed",
    "hooks.bad_path",
    "cli.missing",
    "cli.failed",
    "cli.too_old",
    "cli.not_allowed",
    "git.missing",
    "git.not_repo",
    "git.failed",
    "git.timeout",
    "git.empty_message",
    "git.no_changes",
    "git.no_base",
    "gh.missing",
    "gh.repo_name",
    "gh.not_pushed",
    "git.uncommitted",
    "git.branch_name",
    "market.invalid_id",
    "market.unsupported",
    "market.command_changed",
    "market.needs_confirmation",
    "market.mixed_providers",
    "market.catalog_failed",
    "market.cli_failed",
    "sync.signed_out",
    "sync.disabled",
    "sync.network",
    "sync.untrusted",
    "sync.wiped",
    "sync.removed",
    "sync.server",
    "sync.storage_full",
    "sync.sign_in_failed",
    "sync.cancelled",
    "sync.account_deleted",
    "sync.wrong_recovery_key",
    "sync.code_mismatch",
    "sync.bad_code",
    "sync.code_expired",
    "sync.too_many_tries",
    "sync.bad_email",
    "sync.email_failed",
    "command.bad_icon",
    "command.bad_path",
    "file.private",
    "file.failed",
    "shared.not_claude",
    "shared.same_folder",
    "shared.copy_failed",
    "profile.invalid_photo",
    "editor.not_found",
    "editor.failed",
    "task.stopped",
    "automation.invalid",
    "automation.timer",
    "bot.invalid",
    "bot.offline",
    "bot.refused",
    "bot.taken",
    "bot.token",
    "bot.webhook",
    "cli.install",
    "issues.no_glab",
    "issues.signed_out",
    "issues.refused",
    "issues.offline",
    "issues.address",
];

/// What the commands work with once the database is open.
pub struct Ready {
    pub db: Arc<Db>,
    /// Nexum's data folder (database, account folders).
    pub data_dir: PathBuf,
    pub sessions: SessionService,
    /// The chats the last run of the app cut off, until the window asks for them.
    pub cut_off: std::sync::Mutex<Vec<Uuid>>,
    /// The Nexum account for sync; `None` when this build has no `sync.toml` values.
    /// Sync; `None` when this build has no `sync.toml` values.
    pub sync: Option<SyncParts>,
}

/// App state. A startup failure (e.g. the OS secret store refused) is kept
/// and returned by every command, so the window can show it translated.
pub struct AppState(pub Result<Ready, ApiError>);

impl Ready {
    /// What a run with the app closed works with (`automations::closed`): no window, no sync,
    /// and nothing of what the app does with its last run when it starts.
    pub fn open_closed(data_dir: &Path) -> Result<Self, ApiError> {
        let db = Arc::new(open_or_create(&data_dir.join("nexum.db"), &OsKeyStore)?);
        crate::sealed::init(&db, data_dir)?;
        Ok(Self::over(db, data_dir, Arc::new(adapter_for)))
    }

    /// The same over an open database, starting CLIs with `adapters`.
    pub fn over(
        db: Arc<Db>,
        data_dir: &Path,
        adapters: crate::sessions::service::AdapterFactory,
    ) -> Self {
        let sessions = SessionService::new(db.clone(), adapters);
        let _ = sessions.attachments.set(data_dir.join("attachments"));
        Self {
            db,
            data_dir: data_dir.into(),
            sessions,
            cut_off: Default::default(),
            sync: None,
        }
    }
}

impl AppState {
    /// Opens (or creates) the database in `data_dir`.
    pub fn open(data_dir: PathBuf) -> Self {
        Self(Self::try_open(data_dir))
    }

    fn try_open(data_dir: PathBuf) -> Result<Ready, ApiError> {
        std::fs::create_dir_all(&data_dir)?;
        let db = Arc::new(open_or_create(&data_dir.join("nexum.db"), &OsKeyStore)?);
        // Pasted files staged by a past run and never sent.
        crate::drafts::clear_staging(&db, &data_dir.join("attachments").join("staging"))?;
        // Attachments and profile files are encrypted at rest (older plain ones get sealed here).
        crate::sealed::init(&db, &data_dir)?;
        // What waited when the app closed goes on when the user (or a resumed chat) says so.
        crate::sessions::followups::set_paused(&db, None, true)?;
        let cut_off = std::sync::Mutex::new(crate::sessions::take_cut_off(&db)?);
        let sessions = SessionService::new(db.clone(), Arc::new(adapter_for));
        let _ = sessions.attachments.set(data_dir.join("attachments"));
        let sync = SyncParts::new(db.clone(), data_dir.clone());
        Ok(Ready {
            db,
            data_dir,
            sessions,
            cut_off,
            sync,
        })
    }

    /// The open state, or the startup error.
    pub(crate) fn ready(&self) -> Result<&Ready, ApiError> {
        self.0.as_ref().map_err(Clone::clone)
    }
}

/// The adapter for a client.
fn adapter_for(client: ClientKind) -> Result<Box<dyn AgentAdapter>, AdapterError> {
    Ok(match agents::spec(client).chat {
        agents::Chat::Claude => Box::new(ClaudeAdapter::default()),
        agents::Chat::Codex => Box::new(CodexAdapter::default()),
        agents::Chat::Pi => Box::new(PiAdapter::default()),
        agents::Chat::Acp(_) => Box::new(AcpAdapter {
            client,
            cli_override: None,
            extra_env: Vec::new(),
        }),
    })
}

/// Adds an account. `use_default_login` = the CLI's existing login (no
/// folder); otherwise Nexum creates an empty folder for a new sign-in.
pub fn add_account(
    db: &Db,
    data_dir: &Path,
    client: ClientKind,
    name: &str,
    color: &str,
    use_default_login: bool,
) -> Result<Account, ApiError> {
    // A CLI with one sign-in per computer has nowhere else to keep a second.
    let single = agents::spec(client).home.is_empty();
    let dir = accounts::new_config_dir(data_dir, use_default_login || single)?;
    Ok(accounts::create(db, client, name, color, dir)?)
}

/// A message on a PTY channel. Bytes are base64 because terminal output is
/// not guaranteed to be valid UTF-8 at chunk boundaries.
#[derive(Clone, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PtyMessage {
    Data {
        data: String,
    },
    Exit {
        code: Option<u32>,
    },
    /// The terminal is going to another window: nothing more comes here.
    Moved,
}

impl From<PtyEvent> for PtyMessage {
    fn from(event: PtyEvent) -> Self {
        match event {
            PtyEvent::Data(d) => PtyMessage::Data {
                data: base64::engine::general_purpose::STANDARD.encode(d),
            },
            PtyEvent::Exit(code) => PtyMessage::Exit { code },
            PtyEvent::Moved => PtyMessage::Moved,
        }
    }
}

/// The user's default shell: `$SHELL` on macOS/Linux, `%COMSPEC%` on Windows.
/// Never assumes bash (rule 4).
pub(crate) fn default_shell() -> PathBuf {
    let var = if cfg!(windows) { "COMSPEC" } else { "SHELL" };
    std::env::var_os(var)
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(if cfg!(windows) { "cmd.exe" } else { "/bin/sh" }))
}

/// The user's home folder, used as the terminal's starting folder.
pub(crate) fn home_dir() -> PathBuf {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
}

/// Starts `program` in a PTY and streams its output to `on_output`.
/// `on_exit` runs once the program ends, after the frontend is told.
#[allow(clippy::too_many_arguments)]
pub(crate) fn open_pty(
    pty: &PtyService,
    program: &Path,
    args: &[OsString],
    env: &[(OsString, OsString)],
    cwd: &Path,
    cols: u16,
    rows: u16,
    on_output: Channel<PtyMessage>,
    on_exit: Option<Box<dyn Fn() + Send + Sync>>,
) -> Result<String, ApiError> {
    // Tell the program it is talking to a capable terminal (xterm.js).
    let mut env = env.to_vec();
    env.push(("TERM".into(), "xterm-256color".into()));
    pty.open(
        program,
        args,
        cwd,
        &env,
        cols,
        rows,
        Box::new(move |event| {
            let exited = matches!(event, PtyEvent::Exit(_));
            let _ = on_output.send(event.into());
            if exited && let Some(f) = &on_exit {
                f();
            }
        }),
    )
    .map_err(ApiError::from)
}

/// [`open_pty`], in the background program when programs go on without the app and the interface
/// says which tab shows it (`tab`, given back by [`terminals_kept`]).
#[allow(clippy::too_many_arguments)]
fn open_lasting(
    background: &Background,
    tab: Option<String>,
    pty: &PtyService,
    program: &Path,
    args: &[OsString],
    env: &[(OsString, OsString)],
    cwd: &Path,
    cols: u16,
    rows: u16,
    on_output: Channel<PtyMessage>,
    on_exit: Option<Box<dyn Fn() + Send + Sync>>,
) -> Result<String, ApiError> {
    let helper = match place::host(cwd) {
        Some(host) => place::helper(host).ok().filter(|_| background.on()),
        None => background.helper(),
    };
    let Some((tab, helper)) = tab.zip(helper) else {
        return open_pty(pty, program, args, env, cwd, cols, rows, on_output, on_exit);
    };
    let mut env = env.to_vec();
    env.push(("TERM".into(), "xterm-256color".into()));
    let sink = Box::new(move |event: PtyEvent| {
        let _ = on_output.send(event.into());
    });
    let id = pty.open_kept(helper, tab, program, args, cwd, &env, cols, rows, sink);
    if let Some(hook) = on_exit {
        pty.when_over(&id, hook);
    }
    Ok(id)
}

/// Sets whether terminals go on while the app is closed, and returns those that did; null while
/// the background program is slow to start: worth asking again. With `host`, those on that host;
/// null when it is not connected.
#[tauri::command]
pub async fn terminals_kept(
    state: State<'_, AppState>,
    pty: State<'_, PtyService>,
    background: State<'_, Background>,
    on: bool,
    host: Option<Uuid>,
) -> Result<Option<Vec<KeptTerminal>>, ApiError> {
    if let Some(host) = host {
        return match place::helper(host) {
            Ok(helper) if place::keeps() => Ok(pty.kept(&helper).await.ok()),
            Ok(helper) => {
                helper.sweep();
                Ok(Some(vec![]))
            }
            Err(_) => Ok(None),
        };
    }
    background.start(&state.ready()?.data_dir, on).await;
    match background.helper() {
        Some(helper) => Ok(Some(pty.kept(&helper).await?)),
        None if on && background.starting() => Ok(None),
        None => Ok(Some(vec![])),
    }
}

/// Sets whether agents and terminals go on while the app is closed, for those started from now on.
#[tauri::command]
pub async fn background_set(
    state: State<'_, AppState>,
    background: State<'_, Background>,
    on: bool,
) -> Result<(), ApiError> {
    background.start(&state.ready()?.data_dir, on).await;
    Ok(())
}

/// What runs now, and what of it goes on when the app quits.
#[tauri::command]
pub fn background_work(
    state: State<'_, AppState>,
    pty: State<'_, PtyService>,
    background: State<'_, Background>,
) -> Result<Work, ApiError> {
    let (agents, kept_agents, as_terminals) = state.ready()?.sessions.at_work();
    let (terminals, kept) = pty.open_now();
    // A chat open as a terminal is an agent.
    let count = |agents: usize, terminals: usize| {
        let clis = as_terminals.min(terminals);
        Count {
            agents: (agents + clis) as u32,
            terminals: (terminals - clis) as u32,
        }
    };
    Ok(Work {
        all: count(agents, terminals),
        background: match background.on() {
            true => count(kept_agents, kept.len()),
            false => Count::default(),
        },
        version: background.version(),
    })
}

/// Ends the agents and terminals that would go on while the app is closed.
#[tauri::command]
pub async fn background_stop(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    pty: State<'_, PtyService>,
) -> Result<(), ApiError> {
    let ready = state.ready()?;
    for id in pty.open_now().1 {
        // One that ended meanwhile is gone already.
        let _ = pty.kill(&id);
    }
    for id in ready.sessions.stop_kept().await? {
        if let Some(chat) = sessions::get(&ready.db, id)? {
            let _ = tauri::Emitter::emit(&app, "sessions://changed", chat.project_id);
        }
    }
    Ok(())
}

/// Quits, and ends every agent and terminal: none goes on, now or at the next start.
#[tauri::command]
pub fn quit_completely(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    background: State<'_, Background>,
) {
    if let Ok(ready) = state.ready() {
        ready
            .sessions
            .for_good
            .store(true, std::sync::atomic::Ordering::SeqCst);
    }
    background.end();
    app.exit(0);
}

/// Takes up the chats whose agent went on while the app was closed, and returns them; null while
/// the background program is slow to start: worth asking again. `on` and `host` as in
/// [`terminals_kept`].
#[tauri::command]
pub async fn sessions_back(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    background: State<'_, Background>,
    on: bool,
    host: Option<Uuid>,
) -> Result<Option<Vec<BackChat>>, ApiError> {
    let ready = state.ready()?;
    let helper = match host {
        Some(host) => match place::helper(host) {
            Ok(helper) => place::keeps().then_some(helper),
            Err(_) => return Ok(None),
        },
        None => {
            background.start(&ready.data_dir, on).await;
            background.helper()
        }
    };
    if host.is_none() && helper.is_none() && on && background.starting() {
        return Ok(None);
    }
    let sink = |id| crate::relay::client::remote_sink(app.clone(), id);
    match ready.sessions.take_up(host, helper.as_ref(), sink).await {
        Ok(taken) => {
            // They count as failed from now on.
            for id in &taken.cut_off {
                if let Ok(Some(chat)) = sessions::get(&ready.db, *id) {
                    let _ = tauri::Emitter::emit(&app, "sessions://changed", chat.project_id);
                }
            }
            ready.cut_off.lock().unwrap().extend(taken.cut_off);
            // Only now: before, an agent or terminal that went on would get a second one beside it.
            tauri::async_runtime::spawn(async move {
                use tauri::Manager;
                if let Ok(r) = &app.state::<AppState>().0 {
                    let sink = |id| crate::relay::client::remote_sink(app.clone(), id);
                    crate::teams::crew::deliver_waiting(&r.sessions, &r.db, &sink, host).await;
                }
            });
            Ok(Some(taken.back))
        }
        // The line to it dropped just now.
        Err(ServiceError::Adapter(e)) => {
            crate::app_log::note("background", ServiceError::Adapter(e).code(), None);
            Ok(None)
        }
        Err(e) => Err(e.into()),
    }
}

/// The CLI view of a chat went on while the app was closed: `pty` is its terminal.
#[tauri::command]
pub fn sessions_cli_back(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    pty: State<'_, PtyService>,
    id: Uuid,
    pty_id: String,
) -> Result<(), ApiError> {
    let token = state.ready()?.sessions.cli_back(id)?;
    pty.when_over(&pty_id, close_view(app, id, token));
    Ok(())
}

/// Closes this one CLI view of the chat `id`: a newer one may be open by then.
fn close_view(app: tauri::AppHandle, id: Uuid, token: u64) -> Box<dyn Fn() + Send + Sync> {
    Box::new(move || {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            use tauri::Manager;
            if let Ok(ready) = &app.state::<AppState>().0 {
                let _ = ready.sessions.close_cli(id, Some(token), &home_dir()).await;
                crate::teams::commands::hears_again(&app, id).await;
            }
        });
    })
}

/// Fails early if the app could not open its database.
#[tauri::command]
pub fn app_status(state: State<'_, AppState>) -> Result<(), ApiError> {
    state.ready().map(|_| ())
}

/// The folder a project's terminals start in.
pub(crate) fn project_dir(ready: &Ready, id: Uuid) -> Result<PathBuf, ApiError> {
    Ok(projects::get(&ready.db, id)?
        .and_then(|p| p.path)
        .ok_or(ServiceError::NotFound(id))?)
}

/// Opens the user's shell in a PTY: in a session's worktree (else its
/// project's folder), in a project's folder, else in the home folder.
/// `own_history`: it remembers only what is typed in that folder (not the home folder). `tab`:
/// what shows it, when it shall go on without the app.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn pty_open_shell(
    state: State<'_, AppState>,
    pty: State<'_, PtyService>,
    background: State<'_, Background>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    own_history: bool,
    tab: Option<String>,
    cols: u16,
    rows: u16,
    on_output: Channel<PtyMessage>,
) -> Result<String, ApiError> {
    if let Some(id) = session_id {
        let dir = git_dir(state.ready()?, Some(id), None, None)?;
        if place::host(&dir).is_some() {
            let (shell, args) = place::shell(None);
            return open_pty(&pty, &shell, &args, &[], &dir, cols, rows, on_output, None);
        }
    }
    let shell = default_shell();
    let (cwd, env) = if session_id.is_some() || project_id.is_some() {
        let ready = state.ready()?;
        let dir = git_dir(ready, session_id, project_id, None)?;
        let env = if own_history {
            crate::shell_history::env(&ready.data_dir, &shell, &dir)
        } else {
            Vec::new()
        };
        (dir, env)
    } else {
        (home_dir(), Vec::new())
    };
    let mut env = env;
    env.extend(session_id.map(crate::cli::chat_env));
    open_lasting(
        &background,
        tab,
        &pty,
        &shell,
        &[],
        &env,
        &cwd,
        cols,
        rows,
        on_output,
        None,
    )
}

/// Sends typed input to a PTY.
#[tauri::command]
pub fn pty_write(pty: State<'_, PtyService>, id: String, data: String) -> Result<(), ApiError> {
    Ok(pty.write(&id, data.as_bytes())?)
}

/// Resizes a PTY to match the terminal view.
#[tauri::command]
pub fn pty_resize(
    pty: State<'_, PtyService>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), ApiError> {
    Ok(pty.resize(&id, cols, rows)?)
}

/// Ends a PTY's program. Off the main thread: it gets a moment to end by itself.
#[tauri::command(async)]
pub fn pty_kill(pty: State<'_, PtyService>, id: String) -> Result<(), ApiError> {
    Ok(pty.kill(&id)?)
}

/// Lets go of a terminal that is going to another window: its output waits for `pty_attach`.
#[tauri::command]
pub fn pty_hold(pty: State<'_, PtyService>, id: String) -> Result<(), ApiError> {
    Ok(pty.hold(&id)?)
}

/// Shows a terminal another window let go of.
#[tauri::command]
pub fn pty_attach(
    pty: State<'_, PtyService>,
    id: String,
    on_output: Channel<PtyMessage>,
) -> Result<(), ApiError> {
    Ok(pty.attach(
        &id,
        Box::new(move |event| {
            let _ = on_output.send(event.into());
        }),
    )?)
}

/// Every account.
#[tauri::command]
pub fn accounts_list(state: State<'_, AppState>) -> Result<Vec<Account>, ApiError> {
    Ok(accounts::list(&state.ready()?.db)?)
}

/// Adds an account (see [`add_account`]).
#[tauri::command]
pub fn accounts_add(
    state: State<'_, AppState>,
    client: ClientKind,
    name: String,
    color: String,
    use_default_login: bool,
) -> Result<Account, ApiError> {
    let r = state.ready()?;
    add_account(&r.db, &r.data_dir, client, &name, &color, use_default_login)
}

/// Renames, recolors or re-icons an account. An icon is one short glyph.
#[tauri::command]
pub fn accounts_update(
    state: State<'_, AppState>,
    id: Uuid,
    name: String,
    color: String,
    icon: Option<String>,
) -> Result<(), ApiError> {
    if icon
        .as_ref()
        .is_some_and(|i| i.is_empty() || i.chars().count() > 2)
    {
        return Err(ApiError::new("command.bad_icon", "an icon is one glyph"));
    }
    Ok(accounts::update(
        &state.ready()?.db,
        id,
        &name,
        &color,
        icon.as_deref(),
    )?)
}

/// One shared-config item as the source has it: its file count, or None
/// when the source lacks it.
#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SharedItem {
    name: &'static str,
    count: Option<usize>,
}

/// How each of a target account's items compares with the source's
/// (None where the source lacks the item), in `ITEMS` order.
#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SharedTarget {
    account_id: Uuid,
    states: Vec<Option<shared::ItemState>>,
}

/// What the "Share config" dialog shows for one source account.
#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SharedStatus {
    items: Vec<SharedItem>,
    targets: Vec<SharedTarget>,
    hooks: Vec<shared::HookWarning>,
}

/// A Claude account's config folder; other CLIs keep theirs elsewhere.
fn claude_dir(r: &Ready, id: Uuid) -> Result<(Account, PathBuf), ApiError> {
    let a = account(r, id)?;
    if a.client != ClientKind::Claude {
        return Err(ApiError::new(
            "shared.not_claude",
            "only Claude accounts share config",
        ));
    }
    let dir = shared::account_dir(a.config_dir.as_deref(), &home_dir());
    Ok((a, dir))
}

/// Whether two account folders are the same folder (through links, `..` or
/// case on macOS/Windows). A folder that doesn't exist yet is compared as written.
fn same_dir(a: &Path, b: &Path) -> bool {
    let real = |p: &Path| std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    real(a) == real(b)
}

/// The source's shared items, how every other Claude account compares, and
/// the source's hooks that name its own folder.
// `async`: it reads whole folders, which must not freeze the window.
#[tauri::command(async)]
pub fn shared_config_status(
    state: State<'_, AppState>,
    source: Uuid,
) -> Result<SharedStatus, ApiError> {
    let r = state.ready()?;
    let (_, from) = claude_dir(r, source)?;
    let targets = accounts::list(&r.db)?
        .into_iter()
        .filter(|a| a.client == ClientKind::Claude && a.id != source)
        .map(|a| {
            let to = shared::account_dir(a.config_dir.as_deref(), &home_dir());
            SharedTarget {
                account_id: a.id,
                states: shared::ITEMS
                    .iter()
                    .map(|i| shared::compare(&from, &to, i))
                    .collect(),
            }
        })
        .collect();
    let settings = std::fs::read_to_string(from.join("settings.json")).unwrap_or_default();
    Ok(SharedStatus {
        items: shared::ITEMS
            .iter()
            .map(|&name| SharedItem {
                name,
                count: shared::count(&from, name),
            })
            .collect(),
        targets,
        hooks: shared::hook_warnings(&settings, &from),
    })
}

/// How a copy went: how many replaced items were backed up.
#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SharedCopied {
    backed_up: usize,
}

/// Copies `items` from `source` to each of `targets` (see `shared::copy`).
#[tauri::command(async)]
pub fn shared_config_copy(
    state: State<'_, AppState>,
    source: Uuid,
    targets: Vec<Uuid>,
    items: Vec<String>,
) -> Result<SharedCopied, ApiError> {
    let r = state.ready()?;
    let (_, from) = claude_dir(r, source)?;
    let items: Vec<&str> = items.iter().map(String::as_str).collect();
    // Checked for every target before any copy, so a bad one changes nothing.
    let mut dirs = Vec::new();
    for id in targets {
        let (_, to) = claude_dir(r, id)?;
        // Copying a folder onto itself would move the source into its own backup.
        if same_dir(&to, &from) {
            return Err(ApiError::new(
                "shared.same_folder",
                "that account uses the same folder",
            ));
        }
        dirs.push(to);
    }
    let stamp = chrono::Local::now().format("%Y-%m-%d-%H%M%S").to_string();
    let mut backed_up = 0;
    for to in dirs {
        backed_up += shared::copy(&from, &to, &items, &stamp)
            .map_err(|e| ApiError::new("shared.copy_failed", e))?;
    }
    Ok(SharedCopied { backed_up })
}

/// Forgets an account (its folder stays on disk).
#[tauri::command]
pub fn accounts_remove(state: State<'_, AppState>, id: Uuid) -> Result<(), ApiError> {
    Ok(accounts::remove(&state.ready()?.db, id)?)
}

/// Looks up an account or fails with `session.not_found`-style code.
pub(crate) fn account(r: &Ready, id: Uuid) -> Result<Account, ApiError> {
    accounts::get(&r.db, id)?.ok_or_else(|| ServiceError::NotFound(id).into())
}

/// Asks the account's CLI whether it is signed in; `None` = it cannot tell.
#[tauri::command]
pub async fn accounts_status(
    state: State<'_, AppState>,
    id: Uuid,
) -> Result<Option<AccountStatus>, ApiError> {
    let a = account(state.ready()?, id)?;
    // The others have no status command: unknown, CLI or not.
    if !matches!(a.client, ClientKind::Claude | ClientKind::Codex) {
        return Ok(None);
    }
    let cli = cli_of(&a.to_ref(), None)?;
    Ok(auth_status(&cli, &a.to_ref(), &[]).await?)
}

/// The models `id`'s CLI offers now; None when it only says so in a chat.
#[tauri::command]
pub async fn accounts_models(
    state: State<'_, AppState>,
    id: Uuid,
) -> Result<Option<ModelList>, ApiError> {
    let a = account(state.ready()?, id)?.to_ref();
    Ok(models::list(&a, None, &[]).await?)
}

/// One agent as Settings › Accounts and agents and the chat menus show it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AgentInfo {
    pub client: ClientKind,
    pub installed: bool,
    pub version: Option<String>,
    /// The version its chat needs, when the installed one is older.
    pub needs: Option<String>,
    /// Can hold several accounts, each with its own folder.
    pub several_accounts: bool,
    /// What to type in the CLI to sign in, when opening it isn't enough.
    pub login_slash: Option<String>,
    /// Its program, as the log names it.
    pub binary: String,
    /// Nexum can update it.
    pub updates: bool,
    /// Takes a message into a running turn; the others stop the turn first.
    pub steers: bool,
    /// A chat can go on in the CLI's own terminal.
    pub terminal: bool,
    pub docs: String,
}

/// Every agent, whether it is on this device and in which version. Each CLI is
/// asked its version at the same time as the others.
#[tauri::command]
pub async fn agents_list() -> Vec<AgentInfo> {
    let asked = agents::AGENTS.iter().map(|a| async move {
        let cli = find_cli(a.client, None);
        let version = match &cli {
            Some(cli) => {
                let env = account_env(a.client, cli, None);
                child::version(a.client, cli, &env).await
            }
            None => None,
        };
        AgentInfo {
            client: a.client,
            installed: cli.is_some(),
            needs: version
                .as_deref()
                .and_then(|v| agents::needs(a.client, v))
                .map(String::from),
            version,
            several_accounts: !a.home.is_empty(),
            login_slash: a.login_slash.map(String::from),
            binary: a.binary.into(),
            updates: !a.update.is_empty(),
            steers: !matches!(a.chat, agents::Chat::Acp(_)),
            terminal: a.resume.is_some(),
            docs: a.docs.into(),
        }
    });
    futures_util::future::join_all(asked).await
}

/// Updates the agents that have a command for it, each only when nothing runs it.
#[tauri::command]
pub async fn agents_update(state: State<'_, AppState>) -> Result<Vec<AgentUpdate>, ApiError> {
    let ready = state.ready()?;
    let busy: Vec<_> = ready
        .sessions
        .agents()
        .into_iter()
        .filter_map(|(id, ..)| Some(sessions::get(&ready.db, id).ok()??.client))
        .collect();
    Ok(crate::adapters::update::update_all(&busy).await)
}

/// What the setup dialog needs to know about one CLI on this device.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ClientCheck {
    pub installed: bool,
    /// How to install it without admin rights; `None` = show the steps.
    pub method: Option<install::Method>,
    pub node: install::NodeState,
    /// Every official command for this OS, in order, for the manual steps.
    pub commands: Vec<String>,
}

/// Is `client` installed, and if not, which install method works here?
/// With `update`, an installed CLI also gets its method: running it again
/// installs the newest version.
/// Runs off the main thread (`async`): the probe can take a few seconds.
// shortcut: no cache, since probe runs only for missing CLIs on an explicit dialog open; add one if the dialog ever re-checks in a loop.
#[tauri::command(async)]
pub fn clients_check(client: ClientKind, update: bool) -> ClientCheck {
    let installed = find_cli(client, None).is_some();
    if installed && !update {
        return ClientCheck {
            installed: true,
            method: None,
            node: install::NodeState::Ok,
            commands: Vec::new(),
        };
    }
    let (method, node) = install::pick(client, &install::probe());
    ClientCheck {
        installed,
        method,
        node,
        commands: install::methods(client, cfg!(windows))
            .iter()
            .map(|m| m.text())
            .collect(),
    }
}

/// Installs `client` in a visible PTY with the method this machine allows.
/// The command is recomputed here from the compiled-in table: the webview
/// never sends command text. The exit code arrives as `PtyMessage::Exit`.
#[tauri::command]
pub fn clients_install(
    pty: State<'_, PtyService>,
    client: ClientKind,
    cols: u16,
    rows: u16,
    on_output: Channel<PtyMessage>,
) -> Result<String, ApiError> {
    crate::policy::check(client)?;
    let no_method = || ApiError::new("clients.no_method", "no install method without admin");
    let method = install::pick(client, &install::probe())
        .0
        .ok_or_else(no_method)?;
    let (program, args): (PathBuf, Vec<OsString>) = match method {
        install::Method::Script { command } if cfg!(windows) => (
            "powershell".into(),
            ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command"]
                .into_iter()
                .map(OsString::from)
                .chain([command.into()])
                .collect(),
        ),
        install::Method::Script { command } => {
            ("/bin/sh".into(), vec!["-c".into(), command.into()])
        }
        install::Method::Npm { package, .. } => (
            which::which("npm").map_err(|_| no_method())?,
            vec!["install".into(), "-g".into(), package.into()],
        ),
    };
    open_pty(
        &pty,
        &program,
        &args,
        &[],
        &home_dir(),
        cols,
        rows,
        on_output,
        None,
    )
}

/// Starts the account's sign-in (the CLI's own login) in a PTY.
#[tauri::command]
pub fn accounts_login(
    state: State<'_, AppState>,
    pty: State<'_, PtyService>,
    id: Uuid,
    cols: u16,
    rows: u16,
    on_output: Channel<PtyMessage>,
) -> Result<String, ApiError> {
    let a = account(state.ready()?, id)?;
    let cli = cli_of(&a.to_ref(), None)?;
    let spec = login_command(&cli, &a.to_ref());
    let home = a.host().map_or_else(home_dir, place::root);
    open_pty(
        &pty,
        &spec.program,
        &spec.args,
        &spec.env,
        &home,
        cols,
        rows,
        on_output,
        None,
    )
}

/// The hidden sign-ins that wait for the browser, by account, and how each is stopped.
#[derive(Default)]
pub struct SignIns(Mutex<HashMap<Uuid, watch::Sender<bool>>>);

/// Signs a Claude account of this computer in with no terminal: the CLI opens the browser.
/// False when it did not finish. Starting again stops the one before.
#[tauri::command]
pub async fn accounts_sign_in(
    state: State<'_, AppState>,
    sign_ins: State<'_, SignIns>,
    id: Uuid,
) -> Result<bool, ApiError> {
    let a = account(state.ready()?, id)?.to_ref();
    // The others ask in the terminal, and a host would open the browser over there.
    if a.client != ClientKind::Claude || a.host().is_some() {
        return Err(ApiError::new(
            "unknown",
            "this account signs in in a terminal",
        ));
    }
    let spec = login_command(&cli_of(&a, None)?, &a);
    let (stop, stopped) = watch::channel(false);
    if let Some(before) = sign_ins.0.lock().unwrap().insert(id, stop.clone()) {
        before.send_replace(true);
    }
    let done = sign_in(spec, stopped, SIGN_IN_LIMIT).await;
    let mut all = sign_ins.0.lock().unwrap();
    if all.get(&id).is_some_and(|s| s.same_channel(&stop)) {
        all.remove(&id);
    }
    Ok(done?)
}

/// Stops an account's hidden sign-in, if one waits.
#[tauri::command]
pub fn accounts_sign_in_stop(sign_ins: State<'_, SignIns>, id: Uuid) {
    if let Some(stop) = sign_ins.0.lock().unwrap().remove(&id) {
        stop.send_replace(true);
    }
}

/// Every project.
#[tauri::command]
pub fn projects_list(state: State<'_, AppState>) -> Result<Vec<Project>, ApiError> {
    Ok(projects::list(&state.ready()?.db)?)
}

/// Where chats without a project go, made the first time and then called `name`.
#[tauri::command]
pub fn projects_scratch(state: State<'_, AppState>, name: String) -> Result<Project, ApiError> {
    let ready = state.ready()?;
    let dir = ready.data_dir.join("scratch");
    std::fs::create_dir_all(&dir).map_err(crate::storage::StorageError::Io)?;
    Ok(projects::scratch(&ready.db, &dir, &name)?)
}

/// Puts the projects in this order (a drag in the sidebar).
#[tauri::command]
pub fn projects_reorder(state: State<'_, AppState>, ids: Vec<Uuid>) -> Result<(), ApiError> {
    Ok(projects::reorder(&state.ready()?.db, &ids)?)
}

/// Calls a project something else; a blank name is refused.
#[tauri::command]
pub fn projects_rename(state: State<'_, AppState>, id: Uuid, name: String) -> Result<(), ApiError> {
    let name = name.trim();
    if name.is_empty() {
        return Err(ApiError::new("project.no_name", "a project needs a name"));
    }
    Ok(projects::rename(&state.ready()?.db, id, name)?)
}

/// Adds a project folder.
#[tauri::command]
pub fn projects_add(state: State<'_, AppState>, path: PathBuf) -> Result<Project, ApiError> {
    if !path.is_dir() {
        return Err(ApiError::new(
            "storage.io",
            format!("not a folder: {}", path.display()),
        ));
    }
    add_project(&state, &path, crate::telemetry::AddMethod::Folder)
}

/// Copies a repository into a new folder of `parent` and adds it.
#[tauri::command]
pub async fn projects_clone(
    state: State<'_, AppState>,
    parent: PathBuf,
    link: String,
) -> Result<Project, ApiError> {
    let path = projects::start::clone(&parent, &link).await?;
    add_project(&state, &path, crate::telemetry::AddMethod::Clone)
}

/// Makes an empty folder in `parent` and adds it.
#[tauri::command]
pub async fn projects_create(
    state: State<'_, AppState>,
    parent: PathBuf,
    name: String,
) -> Result<Project, ApiError> {
    let path = projects::start::empty(&parent, &name).await?;
    add_project(&state, &path, crate::telemetry::AddMethod::Empty)
}

/// Adds the folder at `path`, and counts how it came.
fn add_project(
    state: &AppState,
    path: &Path,
    method: crate::telemetry::AddMethod,
) -> Result<Project, ApiError> {
    let project = projects::add(&state.ready()?.db, path)?;
    crate::telemetry::track(crate::telemetry::Event::ProjectAdded {
        method,
        // The folder or one above it holds the repository (a project may be a subfolder).
        is_git_repo: path.ancestors().any(|a| a.join(".git").exists()),
    });
    Ok(project)
}

/// A code editor installed on this machine, as the UI lists it.
#[derive(Serialize, specta::Type)]
pub struct EditorInfo {
    pub id: &'static str,
    pub name: &'static str,
}

/// The code editors installed on this machine.
#[tauri::command]
pub fn editors_list() -> Vec<EditorInfo> {
    crate::editors::detect_here()
        .iter()
        .map(|e| EditorInfo {
            id: e.id,
            name: e.name,
        })
        .collect()
}

/// Opens a session's worktree (or a project's folder) in a code editor, on `path` (relative to the
/// folder) when given. The folder comes from storage, never from the frontend; `path` is checked
/// like the preview's `files_read`.
#[tauri::command]
pub fn editor_open(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    editor_id: String,
    path: Option<String>,
) -> Result<(), ApiError> {
    // Same folder the git commands use: a session's worktree, else the project's folder.
    let at = project_folder(state.ready()?, session_id, project_id, repo.as_deref())?;
    crate::editors::open(&editor_id, &at, path.as_deref())
}

/// Forgets a project (the folder is untouched).
#[tauri::command]
pub fn projects_remove(state: State<'_, AppState>, id: Uuid) -> Result<(), ApiError> {
    Ok(projects::remove(&state.ready()?.db, id)?)
}

/// Every queued prompt, soonest first.
#[tauri::command]
pub fn queue_list(state: State<'_, AppState>) -> Result<Vec<queue::QueueItem>, ApiError> {
    Ok(queue::list(&state.ready()?.db)?)
}

/// Queues `prompt` in `session_id` until `run_after` (Unix ms).
#[tauri::command]
pub fn queue_add(
    state: State<'_, AppState>,
    session_id: Uuid,
    prompt: String,
    run_after: i64,
    window: String,
) -> Result<queue::QueueItem, ApiError> {
    let ready = state.ready()?;
    let item = queue::add(&ready.db, session_id, &prompt, run_after, &window)?;
    local_change(ready);
    Ok(item)
}

/// Drops a queued prompt (sent or cancelled).
#[tauri::command]
pub fn queue_remove(state: State<'_, AppState>, id: Uuid) -> Result<(), ApiError> {
    let ready = state.ready()?;
    queue::remove(&ready.db, id)?;
    local_change(ready);
    Ok(())
}

/// Shows an OS notification (texts come translated from the UI). Runs on the
/// Rust side so the webview needs no notification permission. Failures are
/// ignored: a missed notification must never break a send. `open` is the tab a click shows.
#[tauri::command]
pub fn notify(
    app: tauri::AppHandle,
    title: String,
    body: String,
    sound: bool,
    open: serde_json::Value,
) {
    use tauri_plugin_notification::NotificationExt;
    let mut note = app
        .notification()
        .builder()
        .title(title)
        .body(body)
        .extra(OPEN, open);
    if sound {
        note = note.sound(crate::sounds::SYSTEM);
    }
    let _ = note.show();
}

/// The name a notification keeps its tab under.
const OPEN: &str = "open";

/// Shows the tab a clicked notification is about. Registered at start: only notifications sent
/// after that report clicks.
pub fn open_on_click(app: &tauri::AppHandle) {
    use tauri::Emitter;
    use tauri_plugin_notification::NotificationExt;
    let handle = app.clone();
    let _ = app.notification().on_action(move |click| {
        let Some(tab) = clicked(click) else { return };
        // The main window knows which window has the tab.
        let main = crate::windows::MAIN;
        let _ = crate::windows::window_show(handle.clone(), main.into());
        let ask = serde_json::json!({ "action": "open", "args": [tab] });
        let _ = handle.emit_to(main, "windows://do", ask);
    });
}

/// The tab a click asks for, if its notification is about one.
fn clicked(click: &tauri_plugin_notification::ActionPerformed) -> Option<serde_json::Value> {
    let tab = click.notification()?.extra().get(OPEN)?;
    (!tab.is_null()).then(|| tab.clone())
}

/// Pushes a local change soon, so other devices see it without waiting for a poll.
pub(crate) fn local_change(ready: &Ready) {
    if let Some(p) = &ready.sync {
        p.signal(crate::sync::engine::Signal::LocalChange);
    }
}

/// Opens the OS folder picker. Runs on the Rust side so the webview itself
/// gets no file-system permission. None = the user cancelled.
#[tauri::command]
pub async fn projects_pick_folder(app: tauri::AppHandle) -> Option<PathBuf> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().pick_folder(move |folder| {
        let _ = tx.send(folder);
    });
    rx.await.ok().flatten().and_then(|f| f.into_path().ok())
}

/// Opens the OS file picker for chat attachments.
/// Rust side, like [`projects_pick_folder`]. Empty = the user cancelled.
#[tauri::command]
pub async fn attachments_pick(
    app: tauri::AppHandle,
    picked: State<'_, crate::attachments::Picked>,
) -> Result<Vec<PathBuf>, ApiError> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().pick_files(move |files| {
        let _ = tx.send(files);
    });
    let files = rx.await.ok().flatten().unwrap_or_default();
    let paths: Vec<PathBuf> = files
        .into_iter()
        .filter_map(|f| f.into_path().ok())
        .collect();
    picked.grant(paths.clone());
    Ok(paths)
}

/// Whether a picked file will be left where it is, for the agent to open there.
#[tauri::command]
pub async fn attachments_in_place(
    picked: State<'_, crate::attachments::Picked>,
    path: PathBuf,
) -> Result<bool, ApiError> {
    picked.check(&[crate::attachments::AttachmentSource::Path { path: path.clone() }])?;
    Ok(crate::attachments::in_place(&path)?)
}

/// Sessions whose conversation text mentions `query` (sidebar search).
#[tauri::command]
pub fn messages_search(
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<sessions::messages::SearchHit>, ApiError> {
    Ok(sessions::messages::search(&state.ready()?.db, &query)?)
}

/// A project's sessions.
#[tauri::command]
pub fn sessions_list(
    state: State<'_, AppState>,
    project_id: Uuid,
) -> Result<Vec<Session>, ApiError> {
    Ok(sessions::list(&state.ready()?.db, project_id)?)
}

/// Creates a session (no process until the first message).
#[tauri::command]
pub async fn sessions_create(
    state: State<'_, AppState>,
    new: NewSession,
) -> Result<Session, ApiError> {
    let r = state.ready()?;
    Ok(r.sessions.create(new, &r.data_dir).await?)
}

/// Creates a session with a new worktree, telling `on_progress` how far it is.
/// `sessions_create_cancel` with the same `key` stops it.
#[tauri::command]
pub async fn sessions_create_worktree(
    state: State<'_, AppState>,
    new: NewSession,
    key: String,
    on_progress: Channel<CreationProgress>,
) -> Result<Session, ApiError> {
    let r = state.ready()?;
    // A closed window no longer listens; the creation goes on.
    let tell = move |p| {
        let _ = on_progress.send(p);
    };
    Ok(r.sessions
        .create_watched(new, &r.data_dir, &key, tell)
        .await?)
}

/// Stops the creation `key` and clears away what it made.
#[tauri::command]
pub fn sessions_create_cancel(state: State<'_, AppState>, key: String) -> Result<(), ApiError> {
    state.ready()?.sessions.cancel_create(&key);
    Ok(())
}

/// Removes a session's worktree and branch (refused while it runs), after the project's
/// archive script when `run_archive` (`approved_once`: a "Run once" approval's hash).
#[tauri::command]
pub async fn sessions_delete_worktree(
    state: State<'_, AppState>,
    id: Uuid,
    run_archive: bool,
    approved_once: Option<String>,
) -> Result<Vec<KeptBranch>, ApiError> {
    let archive =
        crate::hooks_commands::archive_script(&state, id, run_archive, approved_once.as_deref())
            .await?;
    Ok(state
        .ready()?
        .sessions
        .delete_worktree(id, archive.as_deref())
        .await?)
}

/// What `sessions_continue_here` returns: the new session and its first message.
#[derive(serde::Serialize, specta::Type)]
pub struct Continued {
    pub session: Session,
    pub text: String,
}

/// "Continue here" for a session from another device (see
/// `SessionService::continue_here`). Uses `account_id`'s usage once.
#[tauri::command]
pub async fn sessions_continue_here(
    state: State<'_, AppState>,
    session_id: Uuid,
    account_id: Uuid,
) -> Result<Continued, ApiError> {
    let (session, text) = state
        .ready()?
        .sessions
        .continue_here(session_id, account_id)
        .await?;
    Ok(Continued { session, text })
}

/// "Hand off" a session to another account (see `SessionService::hand_off`).
/// Uses `account_id`'s usage once.
#[tauri::command]
pub async fn sessions_hand_off(
    state: State<'_, AppState>,
    session_id: Uuid,
    account_id: Uuid,
) -> Result<Continued, ApiError> {
    let (session, text) = state
        .ready()?
        .sessions
        .hand_off(session_id, account_id)
        .await?;
    Ok(Continued { session, text })
}

/// Has a chat's title written (see `SessionService::write_title`).
#[tauri::command]
pub async fn sessions_write_title(
    state: State<'_, AppState>,
    session_id: Uuid,
) -> Result<(), ApiError> {
    Ok(state.ready()?.sessions.write_title(session_id).await?)
}

/// Picks who writes titles, commit messages, pull requests and summaries (see `Writer`).
#[tauri::command]
pub fn sessions_set_writer(
    state: State<'_, AppState>,
    writer: Option<crate::sessions::service::Writer>,
) -> Result<(), ApiError> {
    state.ready()?.sessions.set_writer(writer);
    Ok(())
}

/// "Ask about this chat" in a side chat (see `SessionService::side_context`).
/// Uses `account_id`'s usage once.
#[tauri::command]
pub async fn sessions_side_context(
    state: State<'_, AppState>,
    session_id: Uuid,
    account_id: Uuid,
) -> Result<String, ApiError> {
    Ok(state
        .ready()?
        .sessions
        .side_context(session_id, account_id)
        .await?)
}

/// "Open as chat": a side chat becomes an ordinary chat.
#[tauri::command]
pub async fn sessions_open_as_chat(state: State<'_, AppState>, id: Uuid) -> Result<(), ApiError> {
    sessions::clear_parent(&state.ready()?.db, id)?;
    Ok(())
}

/// A chat-menu change: rename, pin, unread, archive, section, nest, keep awake.
#[tauri::command]
pub fn sessions_update(
    state: State<'_, AppState>,
    id: Uuid,
    patch: sessions::SessionPatch,
) -> Result<(), ApiError> {
    let ready = state.ready()?;
    sessions::update(&ready.db, id, patch)?;
    local_change(ready);
    Ok(())
}

/// Deletes a chat and its messages (stops its CLI first); with
/// `remove_worktree`, also its worktree unless another chat shares it.
#[tauri::command]
pub async fn sessions_delete(
    state: State<'_, AppState>,
    id: Uuid,
    remove_worktree: bool,
    run_archive: bool,
    approved_once: Option<String>,
) -> Result<Vec<KeptBranch>, ApiError> {
    let archive = if remove_worktree {
        crate::hooks_commands::archive_script(&state, id, run_archive, approved_once.as_deref())
            .await?
    } else {
        None
    };
    let ready = state.ready()?;
    let kept = ready
        .sessions
        .delete(id, remove_worktree, archive.as_deref())
        .await?;
    local_change(ready);
    Ok(kept)
}

/// "Fork": a new chat that starts with this chat's conversation. `exact`:
/// fail when the CLI can't copy it (Continue in terminal / in chat). `before`:
/// only up to that sent message (its number and text). `side`: a side chat
/// with that title, for a question about this one.
#[tauri::command]
pub async fn sessions_fork(
    state: State<'_, AppState>,
    id: Uuid,
    exact: bool,
    before: Option<(usize, String)>,
    side: Option<String>,
) -> Result<Session, ApiError> {
    let ready = state.ready()?;
    let how = Fork {
        exact,
        before,
        side,
    };
    let session = ready.sessions.fork(id, how).await?;
    local_change(ready);
    Ok(session)
}

/// What "Rewind to here" on the chat's sent message number `index` (its text
/// is `text`) would do to the files.
#[tauri::command]
pub async fn rewind_check(
    state: State<'_, AppState>,
    session_id: Uuid,
    index: u32,
    text: String,
) -> Result<rewind::RewindCheck, ApiError> {
    let sessions = &state.ready()?.sessions;
    Ok(sessions
        .rewind_check(session_id, index as usize, &text)
        .await?)
}

/// Takes the chat back to just before that message, with its files when
/// `files`. Returns the paths of what was attached to it, which may be sent again.
#[tauri::command]
pub async fn rewind_run(
    state: State<'_, AppState>,
    picked: State<'_, crate::attachments::Picked>,
    session_id: Uuid,
    index: u32,
    text: String,
    files: bool,
) -> Result<Vec<PathBuf>, ApiError> {
    let ready = state.ready()?;
    let attached = ready
        .sessions
        .rewind(session_id, index as usize, &text, files)
        .await?;
    picked.grant(attached.clone());
    local_change(ready);
    Ok(attached)
}

/// Undoes the chat's last rewind, until another message is sent.
#[tauri::command]
pub async fn rewind_undo(state: State<'_, AppState>, session_id: Uuid) -> Result<(), ApiError> {
    let ready = state.ready()?;
    ready.sessions.rewind_undo(session_id).await?;
    local_change(ready);
    Ok(())
}

/// A project's sidebar sections, in order.
#[tauri::command]
pub fn sections_list(
    state: State<'_, AppState>,
    project_id: Uuid,
) -> Result<Vec<sections::Section>, ApiError> {
    Ok(sections::list(&state.ready()?.db, project_id)?)
}

/// Adds a sidebar section at the end of the project's list.
#[tauri::command]
pub fn sections_create(
    state: State<'_, AppState>,
    project_id: Uuid,
    name: String,
) -> Result<sections::Section, ApiError> {
    let ready = state.ready()?;
    let section = sections::create(&ready.db, project_id, &name)?;
    local_change(ready);
    Ok(section)
}

/// Renames a sidebar section.
#[tauri::command]
pub fn sections_rename(state: State<'_, AppState>, id: Uuid, name: String) -> Result<(), ApiError> {
    let ready = state.ready()?;
    sections::rename(&ready.db, id, &name)?;
    local_change(ready);
    Ok(())
}

/// Deletes a sidebar section; its chats go back to the project.
#[tauri::command]
pub fn sections_delete(state: State<'_, AppState>, id: Uuid) -> Result<(), ApiError> {
    let ready = state.ready()?;
    sections::delete(&ready.db, id)?;
    local_change(ready);
    Ok(())
}

/// Picks this device's folder for a synced project that has none yet. The
/// picker runs here so the frontend never sends a path. False = cancelled.
#[tauri::command]
pub async fn projects_set_path(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: Uuid,
) -> Result<bool, ApiError> {
    let Some(path) = projects_pick_folder(app).await else {
        return Ok(false);
    };
    projects::set_path(&state.ready()?.db, id, &path)?;
    Ok(true)
}

/// A session's stored history.
#[tauri::command]
pub fn sessions_messages(
    state: State<'_, AppState>,
    id: Uuid,
) -> Result<Vec<StoredMessage>, ApiError> {
    Ok(messages::list(&state.ready()?.db, id)?)
}

/// The chats that were working when the app last ended. Told once, so a reload of the window
/// does not go on with them again.
#[tauri::command]
pub fn sessions_cut_off(state: State<'_, AppState>) -> Result<Vec<Uuid>, ApiError> {
    Ok(std::mem::take(&mut *state.ready()?.cut_off.lock().unwrap()))
}

/// Runs `action` on a chat's MCP servers (`/mcp`) and lists them; `None` = its CLI isn't running.
#[tauri::command]
pub async fn sessions_mcp(
    state: State<'_, AppState>,
    id: Uuid,
    action: McpAction,
) -> Result<Option<McpServers>, ApiError> {
    match state.ready()?.sessions.mcp(id, &action).await {
        // The CLI's own words say what is wrong with the server.
        Err(ServiceError::Adapter(AdapterError::Protocol(m))) => {
            Err(ApiError::new("mcp.failed", m))
        }
        other => Ok(other?),
    }
}

/// Makes an MCP App's page ready for its frame; `None` = it isn't on this device.
#[tauri::command]
pub async fn mcp_app_open(
    state: State<'_, AppState>,
    file: String,
    dark: bool,
) -> Result<Option<McpAppView>, ApiError> {
    let folder = state.ready()?.data_dir.join("attachments");
    Ok(crate::mcp_frame::open(&folder, &file, dark))
}

/// Runs what an MCP App asked of its server, once the user allowed it.
#[tauri::command]
pub async fn sessions_mcp_app(
    state: State<'_, AppState>,
    id: Uuid,
    server: String,
    request: McpAppRequest,
) -> Result<serde_json::Value, ApiError> {
    let r = state.ready()?;
    match r.sessions.mcp_app(id, &server, &request).await {
        Ok(Some(answer)) => Ok(answer),
        // The page gets these words, not the user.
        Ok(None) => Err(ApiError::new("mcp.failed", "The agent is not running.")),
        Err(ServiceError::Adapter(AdapterError::Protocol(m))) => {
            Err(ApiError::new("mcp.failed", m))
        }
        Err(e) => Err(e.into()),
    }
}

/// Sends a message; the session's events stream to `on_event`.
#[tauri::command]
pub async fn sessions_send(
    state: State<'_, AppState>,
    id: Uuid,
    mut text: String,
    attachments: Option<Vec<crate::attachments::AttachmentSource>>,
    picked: State<'_, crate::attachments::Picked>,
    on_event: Channel<AgentEvent>,
    view: tauri::Webview,
) -> Result<(), ApiError> {
    let r = state.ready()?;
    let sink = crate::windows::sink(&view, id, on_event);
    // A message sent again names the chat's own copies, which are already in place.
    let (mut saved, new) = own_copies(r, id, attachments.unwrap_or_default())?;
    // Copied before sending, so the stored message points at files that exist.
    saved.extend(save_attachments(r, &picked, id, new, &mut text)?);
    // A failed send keeps its copies: the user message is already stored and shows them.
    Ok(r.sessions.send_with(id, &text, saved, sink).await?)
}

/// Splits a message's files into those this chat already sent (its own copies) and the others.
fn own_copies(
    r: &Ready,
    session_id: Uuid,
    sources: Vec<crate::attachments::AttachmentSource>,
) -> Result<
    (
        Vec<crate::attachments::AttachmentRef>,
        Vec<crate::attachments::AttachmentSource>,
    ),
    ApiError,
> {
    let dir = r.data_dir.join("attachments").join(session_id.to_string());
    let own = |s: &crate::attachments::AttachmentSource| matches!(s, crate::attachments::AttachmentSource::Path { path } if path.starts_with(&dir));
    let (mut found, mut others) = (Vec::new(), Vec::new());
    if !sources.iter().any(own) {
        return Ok((found, sources));
    }
    // Only what a stored message names: a path alone proves nothing.
    let sent: Vec<_> = sessions::messages::list(&r.db, session_id)?
        .into_iter()
        .filter_map(|m| match m.event {
            AgentEvent::UserMessage { attachments, .. } => Some(attachments),
            _ => None,
        })
        .flatten()
        .collect();
    for source in sources {
        let known = match &source {
            crate::attachments::AttachmentSource::Path { path } => {
                sent.iter().find(|a| a.path.as_ref() == Some(path))
            }
            crate::attachments::AttachmentSource::Bytes { .. } => None,
        };
        match known {
            Some(a) => found.push(a.clone()),
            None => others.push(source),
        }
    }
    Ok((found, others))
}

/// The folders that belong to this app and to its accounts' CLIs.
fn private_dirs(r: &Ready) -> Result<Vec<PathBuf>, ApiError> {
    let accounts = accounts::list(&r.db)?.into_iter();
    let dirs = accounts.filter_map(|a| a.config_dir);
    Ok(std::iter::once(r.data_dir.clone()).chain(dirs).collect())
}

/// Copies a message's files into the chat's own folder, after checking the user picked them. The
/// path of a file that is left where it is goes at the end of `text`.
fn save_attachments(
    r: &Ready,
    picked: &crate::attachments::Picked,
    session_id: Uuid,
    sources: Vec<crate::attachments::AttachmentSource>,
    text: &mut String,
) -> Result<Vec<crate::attachments::AttachmentRef>, ApiError> {
    if sources.is_empty() {
        return Ok(Vec::new());
    }
    picked.check(&sources)?;
    let (home, private) = (home_dir(), private_dirs(r)?);
    let blocked = |p: &Path| crate::attachments::blocked(p, &r.data_dir, &home, &private);
    let remote = git_dir(r, Some(session_id), None, None).is_ok_and(|d| place::host(&d).is_some());
    let (sources, left) = crate::attachments::split(sources, remote, &blocked)?;
    let dir = r.data_dir.join("attachments").join(session_id.to_string());
    let saved = crate::attachments::save(&dir, &sources, &blocked)?;
    let parts = std::iter::once(text.clone()).filter(|t| !t.is_empty());
    let left = left.iter().map(|p| p.display().to_string());
    *text = parts.chain(left).collect::<Vec<_>>().join("\n\n");
    Ok(saved)
}

/// Every follow-up waiting in a chat's queue.
#[tauri::command]
pub fn follow_ups_list(state: State<'_, AppState>) -> Result<Vec<FollowUp>, ApiError> {
    Ok(followups::list(&state.ready()?.db)?)
}

/// Queues a message until the chat's turn ends.
#[tauri::command]
pub fn follow_ups_add(
    state: State<'_, AppState>,
    session_id: Uuid,
    mut text: String,
    attachments: Vec<crate::attachments::AttachmentSource>,
    picked: State<'_, crate::attachments::Picked>,
) -> Result<FollowUp, ApiError> {
    let r = state.ready()?;
    let saved = save_attachments(r, &picked, session_id, attachments, &mut text)?;
    Ok(followups::add(&r.db, session_id, &text, saved)?)
}

/// Changes a waiting message. A file it already had is named by its copy's path.
#[tauri::command]
pub fn follow_ups_update(
    state: State<'_, AppState>,
    id: Uuid,
    mut text: String,
    attachments: Vec<crate::attachments::AttachmentSource>,
    picked: State<'_, crate::attachments::Picked>,
) -> Result<(), ApiError> {
    let r = state.ready()?;
    // Sent or deleted meanwhile: said, or the edit would be lost without a word.
    let Some(old) = followups::get(&r.db, id)? else {
        return Err(ServiceError::NotFound(id).into());
    };
    let mut files = Vec::new();
    for source in attachments {
        let kept = match &source {
            crate::attachments::AttachmentSource::Path { path } => old
                .attachments
                .iter()
                .find(|a| a.path.as_ref() == Some(path)),
            crate::attachments::AttachmentSource::Bytes { .. } => None,
        };
        match kept {
            Some(a) => files.push(a.clone()),
            None => {
                let more = save_attachments(r, &picked, old.session_id, vec![source], &mut text)?;
                files.extend(more);
            }
        }
    }
    if files.len() > crate::attachments::MAX_COUNT {
        return Err(crate::attachments::AttachmentError::TooMany.into());
    }
    Ok(followups::update(&r.db, id, &text, &files)?)
}

/// Deletes a waiting message.
#[tauri::command]
pub fn follow_ups_remove(state: State<'_, AppState>, id: Uuid) -> Result<(), ApiError> {
    Ok(followups::remove(&state.ready()?.db, &[id])?)
}

/// Puts a chat's waiting messages in the order of `ids`.
#[tauri::command]
pub fn follow_ups_reorder(
    state: State<'_, AppState>,
    session_id: Uuid,
    ids: Vec<Uuid>,
) -> Result<(), ApiError> {
    Ok(followups::reorder(&state.ready()?.db, session_id, &ids)?)
}

/// Holds or releases a chat's queue.
#[tauri::command]
pub fn follow_ups_pause(
    state: State<'_, AppState>,
    session_id: Uuid,
    paused: bool,
) -> Result<(), ApiError> {
    Ok(followups::set_paused(
        &state.ready()?.db,
        Some(session_id),
        paused,
    )?)
}

/// Sends waiting messages as one, into the running turn if there is one.
#[tauri::command]
pub async fn follow_ups_send(
    state: State<'_, AppState>,
    session_id: Uuid,
    ids: Vec<Uuid>,
    on_event: Channel<AgentEvent>,
    view: tauri::Webview,
) -> Result<(), ApiError> {
    let sink = crate::windows::sink(&view, session_id, on_event);
    let r = state.ready()?;
    Ok(r.sessions.send_follow_ups(session_id, &ids, sink).await?)
}

/// Saves a pasted or dropped file for sending. The bytes come as the raw
/// request body (a JSON number array would stall on a large PDF) and the file
/// name as the `x-name` header, percent-encoded. Returns the staged path,
/// which can then be sent like a picked file.
#[tauri::command]
pub async fn attachments_stage(
    request: tauri::ipc::Request<'_>,
    state: State<'_, AppState>,
    picked: State<'_, crate::attachments::Picked>,
) -> Result<PathBuf, ApiError> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(ApiError::new(
            "command.bad_path",
            "expected the file's bytes",
        ));
    };
    let name = request
        .headers()
        .get("x-name")
        .and_then(|v| v.to_str().ok())
        .map(crate::attachments::percent_decode)
        .unwrap_or_default();
    let dir = state.ready()?.data_dir.join("attachments").join("staging");
    let path = crate::attachments::stage(&dir, &name, bytes)?;
    picked.grant(vec![path.clone()]);
    Ok(path)
}

/// Copies a file dropped or pasted on a terminal from outside Nexum into the
/// drop folder (the webview has its bytes, not its path) and returns the copy's
/// path, which the terminal types at the prompt. Bytes and name come as in
/// [`attachments_stage`]; any type, up to [`crate::drops::MAX_DROP`]. For the terminal of a chat
/// on a host, the copy is made there.
#[tauri::command]
pub async fn terminal_drop_stage(
    request: tauri::ipc::Request<'_>,
    state: State<'_, AppState>,
) -> Result<PathBuf, ApiError> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(ApiError::new(
            "command.bad_path",
            "expected the file's bytes",
        ));
    };
    if bytes.len() > crate::drops::MAX_DROP {
        return Err(ApiError::new("drop.too_big", "the file is too big to drop"));
    }
    let name = request
        .headers()
        .get("x-name")
        .and_then(|v| v.to_str().ok())
        .map(crate::attachments::percent_decode)
        .unwrap_or_default();
    let chat = request.headers().get("x-session");
    let chat = chat.and_then(|v| v.to_str().ok()?.parse::<Uuid>().ok());
    if chat.is_some() {
        let at = project_folder(state.ready()?, chat, None, None)?;
        if place::host(&at.dir).is_some() {
            let done = at.run(Op::Drop { name }, bytes.clone()).await?;
            return Ok(done.path.into());
        }
    }
    crate::drops::stage(&crate::drops::root(), &name, bytes)
        .map_err(|e| ApiError::new("drop.failed", e.to_string()))
}

/// An attachment's bytes, for showing it in the chat. Only files in Nexum's
/// attachments folder, and images the user picked, can be read.
#[tauri::command]
pub async fn attachments_read(
    state: State<'_, AppState>,
    picked: State<'_, crate::attachments::Picked>,
    path: PathBuf,
) -> Result<tauri::ipc::Response, ApiError> {
    let data_dir = &state.ready()?.data_dir;
    let bytes = match crate::attachments::read(data_dir, &path) {
        // The user picked this one from disk: its thumbnail, before it is sent.
        Err(crate::attachments::AttachmentError::Outside)
            if picked
                .check(&[crate::attachments::AttachmentSource::Path { path: path.clone() }])
                .is_ok() =>
        {
            crate::attachments::read_picked(&path)?
        }
        read => read?,
    };
    Ok(tauri::ipc::Response::new(bytes))
}

/// Answers a pending permission request.
#[tauri::command]
pub async fn sessions_answer_permission(
    state: State<'_, AppState>,
    id: Uuid,
    request_id: String,
    decision: PermissionDecision,
) -> Result<(), ApiError> {
    Ok(state
        .ready()?
        .sessions
        .answer_permission(id, &request_id, decision)
        .await?)
}

/// Answers what the agent asked: one list per question, empty for a skipped one.
#[tauri::command]
pub async fn sessions_answer_question(
    state: State<'_, AppState>,
    id: Uuid,
    request_id: String,
    answers: Vec<Vec<String>>,
) -> Result<(), ApiError> {
    Ok(state
        .ready()?
        .sessions
        .answer_question(id, &request_id, answers)
        .await?)
}

/// Answers the agent's plan.
#[tauri::command]
pub async fn sessions_answer_plan(
    state: State<'_, AppState>,
    id: Uuid,
    request_id: String,
    answer: crate::events::PlanAnswer,
) -> Result<(), ApiError> {
    Ok(state
        .ready()?
        .sessions
        .answer_plan(id, &request_id, answer)
        .await?)
}

/// Lets the user pick where `text` goes as a file called `name`: Markdown, or JSON when the name
/// says so. False: they cancelled.
#[tauri::command]
pub async fn text_save(
    app: tauri::AppHandle,
    name: String,
    text: String,
) -> Result<bool, ApiError> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    let (kind, ending) = match name.ends_with(".json") {
        true => ("JSON", "json"),
        false => ("Markdown", "md"),
    };
    let files = app.dialog().file().add_filter(kind, &[ending]);
    files.set_file_name(name).save_file(move |f| {
        let _ = tx.send(f);
    });
    let Some(path) = rx.await.ok().flatten().and_then(|f| f.into_path().ok()) else {
        return Ok(false);
    };
    std::fs::write(&path, text).map_err(|e| ApiError::new("storage.io", e.to_string()))?;
    Ok(true)
}

/// Ends a session's CLI process.
#[tauri::command]
pub async fn sessions_stop(state: State<'_, AppState>, id: Uuid) -> Result<(), ApiError> {
    Ok(state.ready()?.sessions.stop(id).await?)
}

/// Ends the agents idle for `minutes`; the next message to each starts it again.
#[tauri::command]
pub async fn sessions_stop_idle(state: State<'_, AppState>, minutes: u32) -> Result<(), ApiError> {
    let limit = std::time::Duration::from_secs(u64::from(minutes) * 60);
    state.ready()?.sessions.stop_idle(limit).await;
    Ok(())
}

/// Opens a session in the CLI view: the real CLI, interactive, in a PTY,
/// resuming the chat's conversation. When it exits the chat may send again. `tab` as in
/// [`pty_open_shell`].
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn sessions_open_cli(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    pty: State<'_, PtyService>,
    background: State<'_, Background>,
    id: Uuid,
    prompt: Option<String>,
    tab: Option<String>,
    cols: u16,
    rows: u16,
    on_output: Channel<PtyMessage>,
) -> Result<String, ApiError> {
    let sessions = &state.ready()?.sessions;
    let launch = sessions.open_cli(id, prompt).await?;
    let token = launch.token;
    let opened = open_lasting(
        &background,
        tab,
        &pty,
        &launch.spec.program,
        &launch.spec.args,
        &launch.spec.env,
        &launch.cwd,
        cols,
        rows,
        on_output,
        Some(close_view(app, id, token)),
    );
    if opened.is_err() {
        // No terminal means no CLI view: don't leave the chat blocked.
        sessions.close_cli(id, Some(token), &home_dir()).await?;
    }
    opened
}

/// Goes on with another account of the same CLI (its usage limit is used up); `left` is how much
/// of that account's limit is left, for the note in the chat.
#[tauri::command]
pub async fn sessions_switch_account(
    state: State<'_, AppState>,
    id: Uuid,
    account_id: Uuid,
    left: Option<f64>,
) -> Result<(), ApiError> {
    // Only the automatic switch calls this.
    crate::policy::permit(crate::policy::Feature::AutoAccountSwitch)?;
    let sessions = &state.ready()?.sessions;
    Ok(sessions
        .switch_account(id, account_id, left, &home_dir())
        .await?)
}

/// Goes on with another agent in the same chat, which hears it as text.
#[tauri::command]
pub async fn sessions_switch_client(
    state: State<'_, AppState>,
    id: Uuid,
    account_id: Uuid,
    model: Option<String>,
) -> Result<(), ApiError> {
    let sessions = &state.ready()?.sessions;
    Ok(sessions.switch_client(id, account_id, model).await?)
}

/// "/clear": the agent forgets the chat; its messages stay.
#[tauri::command]
pub async fn sessions_clear(state: State<'_, AppState>, id: Uuid) -> Result<(), ApiError> {
    Ok(state.ready()?.sessions.clear(id).await?)
}

/// Pauses, goes on with or removes the goal a chat's agent works towards.
#[tauri::command]
pub async fn sessions_goal(
    state: State<'_, AppState>,
    id: Uuid,
    step: crate::events::GoalStep,
) -> Result<(), ApiError> {
    Ok(state.ready()?.sessions.goal(id, step).await?)
}

/// The chats the user had with Claude Code or Codex outside this app.
#[tauri::command]
pub async fn import_scan(
    state: State<'_, AppState>,
) -> Result<Vec<sessions::import::OldChat>, ApiError> {
    let db = state.ready()?.db.clone();
    let run = move || sessions::import::scan(&db, &home_dir());
    Ok(tokio::task::spawn_blocking(run).await.expect("scan runs")?)
}

/// Brings one of them in.
#[tauri::command]
pub async fn import_chat(
    state: State<'_, AppState>,
    account_id: Uuid,
    id: String,
) -> Result<(), ApiError> {
    let db = state.ready()?.db.clone();
    let run = move || sessions::import::run(&db, &home_dir(), account_id, &id);
    Ok(tokio::task::spawn_blocking(run)
        .await
        .expect("import runs")?)
}

/// Moves a chat to another project; its files stay where they are.
#[tauri::command]
pub async fn sessions_move(
    state: State<'_, AppState>,
    id: Uuid,
    project_id: Uuid,
) -> Result<(), ApiError> {
    Ok(state.ready()?.sessions.move_to(id, project_id).await?)
}

/// The usage limit a chat open as a terminal stopped at since then (Unix ms), if it did.
#[tauri::command]
pub async fn sessions_cli_limit(
    state: State<'_, AppState>,
    id: Uuid,
    since: f64,
) -> Result<Option<AgentEvent>, ApiError> {
    Ok(state.ready()?.sessions.cli_limit(id, since, &home_dir())?)
}

/// Marks the CLI view closed (the frontend killed its terminal, or it ended).
#[tauri::command]
pub async fn sessions_close_cli(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: Uuid,
) -> Result<(), ApiError> {
    let sessions = &state.ready()?.sessions;
    sessions.close_cli(id, None, &home_dir()).await?;
    // On its own: starting the agent again must not hold up the switch back to the chat.
    tauri::async_runtime::spawn(async move {
        crate::teams::commands::hears_again(&app, id).await;
    });
    Ok(())
}

/// The folder a git command works in: the session's (its worktree, else
/// its project) when one is given, else the project's.
pub(crate) fn git_dir(
    ready: &Ready,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<&str>,
) -> Result<PathBuf, ApiError> {
    let dir = if let Some(id) = session_id {
        let session = sessions::get(&ready.db, id)?.ok_or(ServiceError::NotFound(id))?;
        ready.sessions.work_dir(&session)?
    } else {
        let id = project_id.ok_or_else(|| ApiError::new("session.not_found", "no target"))?;
        project_dir(ready, id)?
    };
    match repo {
        Some(name) => Ok(repos::inside(&dir, name).ok_or(git::GitError::NotRepo)?),
        None => Ok(dir),
    }
}

/// The repositories in a folder that is not one: a task folder's, or a project folder's.
fn repos_in(ready: &Ready, session_id: Option<Uuid>, dir: &Path) -> Result<Vec<String>, ApiError> {
    if let Some(id) = session_id
        && let Some(s) = sessions::get(&ready.db, id)?
        && !s.repos.is_empty()
    {
        return Ok(s.repos);
    }
    Ok(repos::find(dir))
}

/// The repositories in a project's folder; none when it is a repository itself.
#[tauri::command]
pub async fn projects_repos(
    state: State<'_, AppState>,
    project_id: Uuid,
) -> Result<Vec<repos::ProjectRepo>, ApiError> {
    let ready = state.ready()?;
    let chosen = projects::hooks::settings(&ready.db, project_id)?.repos;
    Ok(repos::list(&project_dir(ready, project_id)?, &chosen).await)
}

/// The project's worktrees that Nexum didn't make.
#[tauri::command]
pub async fn projects_other_worktrees(
    state: State<'_, AppState>,
    project_id: Uuid,
) -> Result<Vec<git::others::OtherWorktree>, ApiError> {
    let ready = state.ready()?;
    let own = ready.data_dir.join("worktrees");
    Ok(git::others::list(&project_dir(ready, project_id)?, &own).await?)
}

/// The git state of a session's or a project's folder; None if not a repo.
#[tauri::command]
pub async fn git_status(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
) -> Result<Option<git::GitStatus>, ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(git::source_control::status_full(&dir).await?)
}

/// The project files the composer's `@` picker offers; None if not a repo.
/// With `ignored`, the files git ignores instead.
#[tauri::command]
pub async fn git_files(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    ignored: Option<bool>,
) -> Result<Option<Vec<String>>, ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    let ignored = ignored.unwrap_or_default();
    if let Some(found) = git::files(&dir).await? {
        return Ok(Some(if ignored {
            git::ignored_files(&dir).await?
        } else {
            found
        }));
    }
    let names = repos_in(state.ready()?, session_id, &dir)?;
    if names.is_empty() {
        return Ok(None);
    }
    let mut all = Vec::new();
    for name in names {
        let sub = dir.join(&name);
        let found = if ignored {
            git::ignored_files(&sub).await?
        } else {
            git::files(&sub).await?.unwrap_or_default()
        };
        all.extend(found.into_iter().map(|f| format!("{name}/{f}")));
    }
    all.truncate(git::MAX_FILES);
    Ok(Some(all))
}

/// Lines changed in a project's own folder, for the sidebar.
#[tauri::command]
pub async fn git_counts(
    state: State<'_, AppState>,
    project_id: Uuid,
) -> Result<Option<git::DiffCounts>, ApiError> {
    let dir = project_dir(state.ready()?, project_id)?;
    if let Some(counts) = git::diff_counts(&dir, None).await? {
        return Ok(Some(counts));
    }
    let names = repos::find(&dir);
    let mut all = git::DiffCounts::default();
    for name in &names {
        if let Some(one) = git::diff_counts(&dir.join(name), None).await? {
            all.add(&one);
        }
    }
    Ok((!names.is_empty()).then_some(all))
}

/// Lines changed in a session's worktree since it left the project folder's
/// branch: its commits, uncommitted edits and untracked files.
#[tauri::command]
pub async fn git_worktree_counts(
    state: State<'_, AppState>,
    session_id: Uuid,
) -> Result<Option<git::DiffCounts>, ApiError> {
    let ready = state.ready()?;
    let session =
        sessions::get(&ready.db, session_id)?.ok_or(ServiceError::NotFound(session_id))?;
    if !session.repos.is_empty() {
        let mut all = git::DiffCounts::default();
        let project = project_dir(ready, session.project_id)?;
        for c in repos::checkouts(&ready.db, &session, &project)? {
            let base = match c.base {
                Some(b) => Some(b),
                None => git::status(&c.repo).await?.and_then(|s| s.branch),
            };
            if let Some(one) = git::diff_counts(&c.path, base.as_deref()).await? {
                all.add(&one);
            }
        }
        return Ok(Some(all));
    }
    let dir = ready.sessions.work_dir(&session)?;
    // What the worktree started from, while that is still there; else the project folder's
    // branch, as for Open PR and Merge. Detached (no branch): the worktree's own HEAD counts
    // instead, so only uncommitted work shows.
    let base = match &session.base {
        Some(b) if git::branches::commit_of(&dir, b).await.is_some() => Some(b.clone()),
        _ => git::status(&project_dir(ready, session.project_id)?)
            .await?
            .and_then(|s| s.branch),
    };
    Ok(git::diff_counts(&dir, base.as_deref()).await?)
}

/// A commit message for a session's changes, written by its CLI.
#[tauri::command]
pub async fn git_write_message(
    state: State<'_, AppState>,
    session_id: Uuid,
    repo: Option<String>,
) -> Result<String, ApiError> {
    Ok(state
        .ready()?
        .sessions
        .write_commit_message(session_id, repo.as_deref())
        .await?)
}

/// The background tasks the frontend can't see itself (one-shot runs).
#[tauri::command]
pub fn tasks_list(state: State<'_, AppState>) -> Result<Vec<crate::tasks::Task>, ApiError> {
    Ok(state.ready()?.sessions.tasks.list())
}

/// Stops a running one-shot (its CLI's process tree is killed).
#[tauri::command]
pub fn tasks_stop(state: State<'_, AppState>, id: Uuid) -> Result<(), ApiError> {
    state.ready()?.sessions.tasks.stop(id);
    Ok(())
}

/// Removes a finished task's row.
#[tauri::command]
pub fn tasks_dismiss(state: State<'_, AppState>, id: Uuid) -> Result<(), ApiError> {
    state.ready()?.sessions.tasks.dismiss(id);
    Ok(())
}

/// A session's worktree branch, its folder and its project's folder; fails
/// for a session without its own worktree or with uncommitted work there.
async fn worktree_parts(
    ready: &Ready,
    session_id: Uuid,
) -> Result<(String, PathBuf, PathBuf), ApiError> {
    let session =
        sessions::get(&ready.db, session_id)?.ok_or(ServiceError::NotFound(session_id))?;
    let (Some(path), Some(branch)) = (session.worktree_path, session.branch) else {
        return Err(ApiError::new(
            "git.no_worktree",
            "the session has no worktree",
        ));
    };
    let clean = git::status(&path)
        .await?
        .is_some_and(|s| s.files.is_empty());
    if !clean {
        return Err(ApiError::new(
            "git.uncommitted",
            "commit the worktree's changes first",
        ));
    }
    Ok((branch, path, project_dir(ready, session.project_id)?))
}

/// Merges a session's worktree branch into the project folder's branch;
/// true when it stopped on conflicts.
#[tauri::command]
pub async fn git_merge_worktree(
    state: State<'_, AppState>,
    session_id: Uuid,
) -> Result<bool, ApiError> {
    let (branch, _, project) = worktree_parts(state.ready()?, session_id).await?;
    Ok(git::merge::merge(&project, &branch).await?)
}

/// The branch a worktree session's pull request goes into: the one it was made from, else the
/// project folder's; None when neither is a branch.
pub(crate) async fn pr_base(
    ready: &Ready,
    session_id: Uuid,
    project: &Path,
) -> Result<Option<String>, ApiError> {
    let made_from = sessions::get(&ready.db, session_id)?.and_then(|s| s.base);
    if let Some(branch) = made_from.as_deref().and_then(git::branches::branch_of) {
        return Ok(Some(branch.to_owned()));
    }
    Ok(git::status(project).await?.and_then(|s| s.branch))
}

/// The branches a new worktree of the project can start from, newest first.
#[tauri::command]
pub async fn git_branches(
    state: State<'_, AppState>,
    project_id: Uuid,
    repo: Option<String>,
    host: Option<Uuid>,
) -> Result<Vec<git::branches::Branch>, ApiError> {
    let ready = state.ready()?;
    let dir = match host {
        Some(host) => ready.sessions.repo(project_id, Some(host))?,
        None => git_dir(ready, None, Some(project_id), repo.as_deref())?,
    };
    Ok(git::branches::list(&dir).await?)
}

/// The title of the issue or pull request at `url`, from the user's gh or glab; None when
/// they can't tell.
#[tauri::command]
pub async fn link_title(
    state: State<'_, AppState>,
    project_id: Uuid,
    url: String,
) -> Result<Option<String>, ApiError> {
    let dir = project_dir(state.ready()?, project_id)?;
    Ok(git::links::title(&dir, &url).await)
}

/// Pushes a session's worktree branch and opens a PR into the branch it was made from, or
/// the project folder's, with gh; returns the PR's URL.
#[tauri::command]
pub async fn git_open_pr(state: State<'_, AppState>, session_id: Uuid) -> Result<String, ApiError> {
    let ready = state.ready()?;
    let (branch, path, project) = worktree_parts(ready, session_id).await?;
    let base = pr_base(ready, session_id, &project).await?.ok_or_else(|| {
        ApiError::new(
            "git.detached",
            "the project folder has no branch checked out",
        )
    })?;
    Ok(git::pr::open(&path, &branch, &base).await?)
}

/// Finishes (`abort` false: commits) or aborts the merge in progress.
#[tauri::command]
pub async fn git_merge_end(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    abort: bool,
) -> Result<(), ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    if abort {
        git::merge::abort(&dir).await?;
    } else {
        git::merge::finish(&dir).await?;
    }
    Ok(())
}

/// One conflicted file's parts.
#[tauri::command]
pub async fn conflict_file(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
) -> Result<git::merge::ConflictFile, ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(git::merge::conflict_file(&dir, &path).await?)
}

/// Resolves conflict `index` of a file (or, with no index, the whole file)
/// with one side.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn conflict_resolve(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
    index: Option<usize>,
    seen: Option<git::merge::Seen>,
    side: git::merge::Side,
) -> Result<(), ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    match index {
        Some(i) => git::merge::resolve(&dir, &path, i, seen, side).await?,
        None => git::merge::resolve_file(&dir, &path, side).await?,
    }
    Ok(())
}

/// Whether `url` may be opened: a web address (http or https with a host),
/// never `file:`, `javascript:` or another app's scheme.
pub(crate) fn link_allowed(url: &str) -> bool {
    tauri::Url::parse(url)
        .map(|u| matches!(u.scheme(), "http" | "https") && u.host().is_some())
        .unwrap_or(false)
}

/// Opens a web link (a pull request, a release page, an address the Browser
/// panel will not frame) in the default browser.
#[tauri::command]
pub fn open_link(app: tauri::AppHandle, url: String) -> Result<(), ApiError> {
    use tauri_plugin_opener::OpenerExt;
    if !link_allowed(&url) {
        return Err(ApiError::new(
            "command.bad_link",
            "only http and https links open",
        ));
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| ApiError::new("unknown", e.to_string()))
}

/// A session's or project's folder, with the private folders `files` must refuse besides the
/// CLIs' own: Nexum's data folder and every account's.
pub(crate) fn project_folder(
    r: &Ready,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<&str>,
) -> Result<Folder, ApiError> {
    let dir = git_dir(r, session_id, project_id, repo)?;
    Ok(Folder {
        dir,
        home: home_dir(),
        extra: private_dirs(r)?,
    })
}

/// Lines containing `query` in a session's or project's files (not in private
/// ones); None when the folder isn't a repository.
#[tauri::command]
pub async fn search_project(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    query: String,
    how: Option<git::SearchHow>,
) -> Result<Option<Vec<git::Match>>, ApiError> {
    let mut how = how.unwrap_or_default();
    let at = project_folder(state.ready()?, session_id, project_id, repo.as_deref())?;
    let dir = &at.dir;
    if query.trim().is_empty() {
        return Ok(Some(Vec::new()));
    }
    // git never opens a CLI's folder; the filter below is a second guard (rule 2).
    let exclude = match at.run(Op::Closed, vec![]).await {
        Err(files::FileError::Private) => return Ok(Some(Vec::new())),
        other => other?.names,
    };
    let found = match git::grep(dir, &query, &how, &exclude).await? {
        Some(found) => found,
        None => {
            let names = repos_in(state.ready()?, session_id, dir)?;
            if names.is_empty() {
                return Ok(None);
            }
            let mut all = Vec::new();
            // A folder's path starts with its repository's name here.
            let folder = how.folder.take();
            for name in names {
                how.folder = match folder
                    .as_deref()
                    .map(|f| f.split_once('/').unwrap_or((f, "")))
                {
                    Some((repo, _)) if repo != name => continue,
                    Some((_, rest)) if !rest.is_empty() => Some(rest.to_string()),
                    _ => None,
                };
                let repo = Folder {
                    dir: dir.join(&name),
                    ..at.clone()
                };
                let exclude = match repo.run(Op::Closed, vec![]).await {
                    Err(files::FileError::Private) => continue,
                    other => other?.names,
                };
                let found = git::grep(&repo.dir, &query, &how, &exclude)
                    .await?
                    .unwrap_or_default();
                all.extend(found.into_iter().map(|m| git::Match {
                    path: format!("{name}/{}", m.path),
                    ..m
                }));
            }
            all.truncate(git::MAX_MATCHES);
            all
        }
    };
    let mut paths: Vec<String> = found.iter().map(|m| m.path.clone()).collect();
    paths.dedup();
    let private = at.run(Op::Private { paths }, vec![]).await?.names;
    let open = |m: &git::Match| !private.contains(&m.path);
    Ok(Some(found.into_iter().filter(open).collect()))
}

/// One of a session's or project's files as text, for the right panel's preview.
#[tauri::command]
pub async fn files_read(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
) -> Result<String, ApiError> {
    let at = project_folder(state.ready()?, session_id, project_id, repo.as_deref())?;
    let kind = Kind::Text;
    let bytes = at.run(Op::Read { path, kind }, vec![]).await?.bytes;
    Ok(String::from_utf8(bytes).map_err(|_| files::FileError::NotText)?)
}

/// One of a session's or project's images as raw bytes, for a Markdown preview.
#[tauri::command]
pub async fn files_read_image(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
) -> Result<tauri::ipc::Response, ApiError> {
    let at = project_folder(state.ready()?, session_id, project_id, repo.as_deref())?;
    let kind = Kind::Image;
    let done = at.run(Op::Read { path, kind }, vec![]).await?;
    Ok(tauri::ipc::Response::new(done.bytes))
}

/// A project PDF's bytes for the file panel's viewer (as raw bytes, not JSON).
#[tauri::command]
pub async fn files_read_pdf(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
) -> Result<tauri::ipc::Response, ApiError> {
    let at = project_folder(state.ready()?, session_id, project_id, repo.as_deref())?;
    let kind = Kind::Pdf;
    let done = at.run(Op::Read { path, kind }, vec![]).await?;
    Ok(tauri::ipc::Response::new(done.bytes))
}

/// A sound, a video or a big table as raw bytes, for the file panel.
#[tauri::command]
pub async fn files_read_data(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
) -> Result<tauri::ipc::Response, ApiError> {
    let at = project_folder(state.ready()?, session_id, project_id, repo.as_deref())?;
    let kind = Kind::Data;
    let done = at.run(Op::Read { path, kind }, vec![]).await?;
    Ok(tauri::ipc::Response::new(done.bytes))
}

/// Opens one of a session's or project's files in the OS default app.
#[tauri::command]
pub async fn open_project_file(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
) -> Result<(), ApiError> {
    use tauri_plugin_opener::OpenerExt;
    let at = project_folder(state.ready()?, session_id, project_id, repo.as_deref())?;
    let file = at.here()?.file(&path).await?;
    app.opener()
        .open_path(file.to_string_lossy(), None::<&str>)
        .map_err(|e| ApiError::new("unknown", e.to_string()))
}

/// The ponytail band of a Claude chat, from ponytail's own ledger; `None` when
/// ponytail never ran in it, it has no CLI session yet, or the band is hidden.
#[tauri::command]
pub fn ponytail_band(
    state: State<'_, AppState>,
    session_id: Uuid,
) -> Result<Option<crate::ponytail::Band>, ApiError> {
    let r = state.ready()?;
    let session = sessions::get(&r.db, session_id)?.ok_or(ServiceError::NotFound(session_id))?;
    let Some(cli) = session
        .cli_session_id
        .filter(|_| session.client == ClientKind::Claude)
    else {
        return Ok(None);
    };
    let home = home_dir();
    let dir = shared::account_dir(account(r, session.account_id)?.config_dir.as_deref(), &home);
    Ok(crate::ponytail::read(
        &crate::ponytail::ledger_dir(&home),
        &dir,
        &cli,
    ))
}

/// Opens ponytail's board (every task of every project) in the default browser app.
#[tauri::command]
pub fn ponytail_board(app: tauri::AppHandle) -> Result<(), ApiError> {
    use tauri_plugin_opener::OpenerExt;
    let file = crate::ponytail::ledger_dir(&home_dir()).join("board.html");
    app.opener()
        .open_path(file.to_string_lossy(), None::<&str>)
        .map_err(|e| ApiError::new("unknown", e.to_string()))
}

/// One recorded edit of a reply, for `chat_undo`.
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)] // A command input: a wrong key fails instead of being dropped.
pub struct UndoDiff {
    path: String,
    unified: String,
}

/// Puts back the files a reply changed, as they were before it. The CLI
/// reports absolute paths; each must be a file inside the chat's folder that
/// is not private, and nothing is written unless every file still matches.
#[tauri::command]
pub async fn chat_undo(
    state: State<'_, AppState>,
    session_id: Uuid,
    diffs: Vec<UndoDiff>,
) -> Result<(), ApiError> {
    let at = project_folder(state.ready()?, Some(session_id), None, None)?;
    let diffs = diffs.into_iter().map(|d| (d.path, d.unified)).collect();
    at.run(Op::Undo { diffs }, vec![]).await?;
    Ok(())
}

/// Marks a conflicted file resolved as it is now.
#[tauri::command]
pub async fn conflict_mark_resolved(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
) -> Result<(), ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(git::merge::mark_resolved(&dir, &path).await?)
}

/// Brings a file's conflicts back.
#[tauri::command]
pub async fn conflict_restart(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
) -> Result<(), ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(git::merge::restart(&dir, &path).await?)
}

/// Makes a project's folder a git repository.
#[tauri::command]
pub async fn git_init(state: State<'_, AppState>, project_id: Uuid) -> Result<(), ApiError> {
    let dir = project_dir(state.ready()?, project_id)?;
    Ok(git::init(&dir).await?)
}

/// A project's saved commands, or those of every project (None).
#[tauri::command]
pub fn commands_list(
    state: State<'_, AppState>,
    project_id: Option<Uuid>,
) -> Result<Vec<SavedCommand>, ApiError> {
    Ok(saved::list(&state.ready()?.db, project_id)?)
}

/// Saves a new quick command, or changes command `id`.
#[tauri::command]
pub fn commands_save(
    state: State<'_, AppState>,
    id: Option<Uuid>,
    mut input: CommandInput,
) -> Result<SavedCommand, ApiError> {
    input.command = input.command.trim().to_string();
    input.label = input.label.trim().to_string();
    if input.command.is_empty() {
        return Err(ApiError::new("command.empty", "empty command"));
    }
    Ok(saved::save(&state.ready()?.db, id, &input)?)
}

/// Forgets a saved command.
#[tauri::command]
pub fn commands_remove(state: State<'_, AppState>, id: Uuid) -> Result<(), ApiError> {
    Ok(saved::remove(&state.ready()?.db, id)?)
}

/// Runs a project's command line through the user's shell, in the project's folder. Prompts and
/// commands of every project never come here: a prompt is not for a shell.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn commands_run(
    state: State<'_, AppState>,
    pty: State<'_, PtyService>,
    background: State<'_, Background>,
    id: Uuid,
    tab: Option<String>,
    cols: u16,
    rows: u16,
    on_output: Channel<PtyMessage>,
) -> Result<String, ApiError> {
    let ready = state.ready()?;
    let c = saved::get(&ready.db, id)?
        .filter(|c| c.agent.is_none())
        .ok_or(ServiceError::NotFound(id))?;
    let project = c.project_id.ok_or(ServiceError::NotFound(id))?;
    let shell = default_shell();
    open_lasting(
        &background,
        tab,
        &pty,
        &shell,
        &command_args(&shell, &c.command, &std::env::temp_dir())
            .map_err(|e| ApiError::new("storage.io", e))?,
        &[],
        &project_dir(ready, project)?,
        cols,
        rows,
        on_output,
        None,
    )
}

/// A project's saved split-grid layout, if any.
#[tauri::command]
pub fn layouts_get(
    state: State<'_, AppState>,
    project_id: Uuid,
) -> Result<Option<Layout>, ApiError> {
    Ok(layouts::get(&state.ready()?.db, project_id)?)
}

/// Saves a project's split-grid layout.
#[tauri::command]
pub fn layouts_save(state: State<'_, AppState>, layout: Layout) -> Result<(), ApiError> {
    Ok(layouts::save(&state.ready()?.db, &layout)?)
}

/// Changes a session's model, effort and permission mode (stops a running CLI;
/// the next message resumes with the new options).
#[tauri::command]
pub async fn sessions_set_options(
    state: State<'_, AppState>,
    id: Uuid,
    model: Option<String>,
    effort: Option<String>,
    permission_mode: Option<String>,
) -> Result<(), ApiError> {
    Ok(state
        .ready()?
        .sessions
        .set_options(id, model, effort, permission_mode)
        .await?)
}

/// The account's most recent usage reading, if any.
#[tauri::command]
pub fn usage_latest(
    state: State<'_, AppState>,
    account_id: Uuid,
) -> Result<Option<UsageSnapshot>, ApiError> {
    Ok(usage::latest(&state.ready()?.db, account_id)?)
}

/// Asks the account's provider for its limits, with the sign-in its CLI has; the user turned this
/// on. `force`: they clicked just now.
#[tauri::command]
pub async fn usage_live(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    account_id: Uuid,
    force: bool,
) -> Result<LiveState, ApiError> {
    let db = &state.ready()?.db;
    let Some(account) = accounts::get(db, account_id)? else {
        return Ok(LiveState::NoLimits);
    };
    let world = World::real();
    let found =
        provider_usage::refresh(db, &account, force, crate::storage::now_ms(), &world).await;
    if found == LiveState::Ok {
        let _ = tauri::Emitter::emit(&app, "usage://updated", account_id);
    }
    Ok(found)
}

/// Live usage was turned off: forgets what was read for it.
#[tauri::command]
pub fn usage_live_forget() {
    provider_usage::forget();
}

/// Every account's last week of readings and its turn cost since `since` (ms).
#[tauri::command]
pub fn usage_history(
    state: State<'_, AppState>,
    since: i64,
) -> Result<Vec<AccountUsage>, ApiError> {
    Ok(usage::history(&state.ready()?.db, since)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::test_db;

    #[test]
    fn a_clicked_notification_opens_its_tab() {
        let click = |extra: serde_json::Value| {
            let note = serde_json::json!({ "id": 1, "title": "Reply ready", "extra": extra });
            let click = serde_json::json!({ "actionId": "tap", "notification": note });
            clicked(&serde_json::from_value(click).unwrap())
        };
        let tab = serde_json::json!({ "kind": "session", "id": "s1", "view": "chat" });
        assert_eq!(click(serde_json::json!({ "open": tab })), Some(tab));
        assert_eq!(click(serde_json::json!({ "open": null })), None);
        assert_eq!(click(serde_json::json!({})), None);
    }

    #[test]
    fn links_open_for_web_addresses_only() {
        assert!(link_allowed("https://github.com/a/b/pull/1"));
        assert!(link_allowed("http://localhost:5173/"));
        assert!(link_allowed("http://127.0.0.1:3000"));
        assert!(link_allowed("http://[::1]:6006/"));
        // The Browser panel sends every address it won't frame to the system browser.
        assert!(link_allowed("http://example.com"));
        assert!(link_allowed("HTTPS://example.com"));
        assert!(!link_allowed("file:///etc/passwd"));
        assert!(!link_allowed("javascript:alert(1)"));
        assert!(!link_allowed("data:text/html,hi"));
        assert!(!link_allowed("tauri://localhost/"));
        assert!(!link_allowed("smb://host/share"));
    }

    #[test]
    fn errors_serialize_with_code() {
        let e = ApiError::from(StorageError::WrongKey);
        let json = serde_json::to_value(&e).unwrap();
        assert_eq!(json["code"], "storage.wrong_key");
        assert!(json["message"].is_string());
    }

    #[test]
    fn accounts_add_default_has_no_dir() {
        let (d, db) = test_db();
        let a = add_account(&db, d.path(), ClientKind::Claude, "Work", "#d97757", true).unwrap();
        assert_eq!(a.config_dir, None);
        assert!(!d.path().join("accounts").exists());
    }

    #[test]
    fn accounts_add_creates_folder() {
        let (d, db) = test_db();
        let a = add_account(
            &db,
            d.path(),
            ClientKind::Claude,
            "Personal",
            "#a78bfa",
            false,
        )
        .unwrap();
        let dir = a.config_dir.expect("own folder");
        assert!(dir.is_dir());
        assert!(dir.starts_with(d.path().join("accounts")));
        assert_eq!(
            accounts::list(&db).unwrap(),
            vec![Account {
                config_dir: Some(dir),
                ..a
            }]
        );
    }

    #[test]
    fn every_error_code_has_en_and_es_text() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/i18n");
        for lang in ["en", "es"] {
            let text = std::fs::read_to_string(root.join(format!("{lang}.json"))).unwrap();
            let json: serde_json::Value = serde_json::from_str(&text).unwrap();
            for code in ERROR_CODES {
                let mut node = &json["errors"];
                for part in code.split('.') {
                    node = &node[part];
                }
                assert!(
                    node.as_str().is_some_and(|s| !s.is_empty()),
                    "{lang}: errors.{code} missing"
                );
            }
        }
    }
}
