//! Worktree hooks' commands (Phase 4 §6.1.1, Orca's setup and archive scripts): a project's
//! hook settings and approvals, the setup plan for a new worktree, and running setup in a
//! terminal. The archive script runs inside `sessions_delete_worktree`.

use crate::adapters::pty::PtyService;
use crate::commands::{ApiError, AppState, PtyMessage, default_shell, open_pty, project_dir};
use crate::git;
use crate::projects::worktree_files::{self, TopEntry};
use crate::projects::{
    self,
    hooks::{self, HookKind, HookPlan, HookSettings, RepoHooks, SetupPolicy},
};
use crate::sessions::{self, service::ServiceError};
use crate::storage::Db;
use serde::Serialize;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use tauri::State;
use tauri::ipc::Channel;
use uuid::Uuid;

/// A project's hooks as Settings shows them.
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HooksView {
    pub settings: HookSettings,
    /// `nexum.yaml` or `orca.yaml` when the project's checkout has one.
    pub file_name: Option<String>,
    pub file: Option<RepoHooks>,
    /// Why the repo file could not be read (not YAML, too large).
    pub file_error: Option<String>,
    /// Whether the file's setup / archive script may run without asking (true when it has none).
    pub setup_trusted: bool,
    pub archive_trusted: bool,
    /// Hashes of the file's scripts, for "Approve".
    pub setup_hash: Option<String>,
    pub archive_hash: Option<String>,
    /// What is at the top of the repository, offered as shared paths.
    pub entries: Vec<TopEntry>,
}

/// A hook about to run for a session, and how.
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RunPlan {
    pub plan: HookPlan,
    pub trusted: bool,
    /// Untrusted, though an earlier content of the file was approved: "changed — run the new version?"
    pub changed: bool,
    pub policy: SetupPolicy,
    pub wait: bool,
    /// `nexum.yaml` or `orca.yaml`, for the approval prompt.
    pub file_name: Option<String>,
}

/// The repo file in `dir`, as (name, contents, error).
fn repo_file(dir: &Path) -> (Option<String>, Option<RepoHooks>, Option<String>) {
    match hooks::read_repo_file(dir) {
        Ok(Some((name, file))) => (Some(name), Some(file), None),
        Ok(None) => (None, None, None),
        Err(e) => (None, None, Some(e)),
    }
}

/// A project's hook settings, its repo file and what is approved.
#[tauri::command]
pub async fn hooks_get(
    state: State<'_, AppState>,
    project_id: Uuid,
) -> Result<HooksView, ApiError> {
    let ready = state.ready()?;
    let settings = hooks::settings(&ready.db, project_id)?;
    let dir = project_dir(ready, project_id)?;
    let entries = worktree_files::top_entries(&dir).await;
    let (file_name, file, file_error) = repo_file(&dir);
    // Trust is judged on the file's own scripts, whatever the command source.
    let file_only = HookSettings {
        source: Some(hooks::CommandSource::File),
        ..settings.clone()
    };
    let of = |kind| hooks::plan(kind, file.as_ref(), &file_only);
    let (setup, archive) = (of(HookKind::Setup), of(HookKind::Archive));
    Ok(HooksView {
        setup_trusted: setup.as_ref().is_none_or(|p| hooks::trusted(p, &settings)),
        archive_trusted: archive
            .as_ref()
            .is_none_or(|p| hooks::trusted(p, &settings)),
        setup_hash: setup.and_then(|p| p.hash),
        archive_hash: archive.and_then(|p| p.hash),
        settings,
        file_name,
        file,
        file_error,
        entries,
    })
}

/// Saves a project's hook settings. Approvals are kept: only `hooks_approve` and
/// `hooks_revoke` change them.
#[tauri::command]
pub fn hooks_save(
    state: State<'_, AppState>,
    project_id: Uuid,
    settings: HookSettings,
) -> Result<(), ApiError> {
    let db = &state.ready()?.db;
    let old = hooks::settings(db, project_id)?;
    let mut shared_paths: Vec<String> = Vec::new();
    for raw in &settings.shared_paths {
        let path = worktree_files::clean_path(raw)
            .ok_or_else(|| ApiError::new("hooks.bad_path", raw.clone()))?;
        if !shared_paths.contains(&path) {
            shared_paths.push(path);
        }
    }
    let s = HookSettings {
        always_trust: old.always_trust,
        approved: old.approved,
        shared_paths,
        ..settings
    };
    Ok(hooks::save_settings(db, project_id, &s)?)
}

/// Approves one script content (`hash`), or every content of the project's repo file (`always`).
#[tauri::command]
pub fn hooks_approve(
    state: State<'_, AppState>,
    project_id: Uuid,
    hash: Option<String>,
    always: bool,
) -> Result<(), ApiError> {
    let db = &state.ready()?.db;
    let mut s = hooks::settings(db, project_id)?;
    if let Some(h) = hash
        && !s.approved.contains(&h)
    {
        s.approved.push(h);
    }
    s.always_trust |= always;
    Ok(hooks::save_settings(db, project_id, &s)?)
}

/// Writes the project's own scripts and shared paths into its folder, for the team; returns the
/// files written. The scripts in them are the user's own, so they count as approved.
#[tauri::command]
pub fn hooks_share(state: State<'_, AppState>, project_id: Uuid) -> Result<Vec<String>, ApiError> {
    let ready = state.ready()?;
    let mut s = hooks::settings(&ready.db, project_id)?;
    let dir = project_dir(ready, project_id)?;
    let written = projects::share::write(&dir, &s).map_err(|e| match e.kind() {
        std::io::ErrorKind::AlreadyExists => ApiError::new("hooks.file_there", e.to_string()),
        _ => ApiError::new("storage.io", e.to_string()),
    })?;
    if let Ok(Some((_, file))) = hooks::read_repo_file(&dir) {
        for (kind, script) in [
            (HookKind::Setup, file.setup),
            (HookKind::Archive, file.archive),
        ] {
            let hash = script.map(|text| hooks::content_hash(kind, &text));
            s.approved.extend(hash.filter(|h| !s.approved.contains(h)));
        }
        hooks::save_settings(&ready.db, project_id, &s)?;
    }
    Ok(written)
}

/// Forgets every approval of the project's repo file.
#[tauri::command]
pub fn hooks_revoke(state: State<'_, AppState>, project_id: Uuid) -> Result<(), ApiError> {
    let db = &state.ready()?.db;
    let mut s = hooks::settings(db, project_id)?;
    s.always_trust = false;
    s.approved.clear();
    Ok(hooks::save_settings(db, project_id, &s)?)
}

/// A worktree session's folder, its checkout's root and its project's folder.
async fn session_dirs(
    db: &Db,
    session_id: Uuid,
) -> Result<(Uuid, PathBuf, PathBuf, PathBuf), ApiError> {
    let session = sessions::get(db, session_id)?.ok_or(ServiceError::NotFound(session_id))?;
    let work = session
        .worktree_path
        .clone()
        .ok_or(ServiceError::NotFound(session_id))?;
    // The stored folder may be a subfolder of the checkout (see `SessionService::create`).
    let top = git::review::top(&work)
        .await
        .unwrap_or_else(|_| work.clone());
    let root = projects::get(db, session.project_id)?
        .and_then(|p| p.path)
        .ok_or(ServiceError::NotFound(session.project_id))?;
    Ok((session.project_id, work, top, root))
}

/// The plan for `kind` in a worktree session: setup reads the new worktree's repo file,
/// archive the project's own checkout (Orca's rule).
pub(crate) async fn run_plan(
    db: &Db,
    session_id: Uuid,
    kind: HookKind,
) -> Result<Option<(RunPlan, PathBuf, PathBuf)>, ApiError> {
    let session = sessions::get(db, session_id)?;
    let at = session.and_then(|s| s.worktree_path);
    // shortcut: no scripts on a host; their repo file has to be read and approved there first.
    if at.as_deref().and_then(crate::ssh::place::host).is_some() {
        return Ok(None);
    }
    let (project_id, work, top, root) = session_dirs(db, session_id).await?;
    let settings = hooks::settings(db, project_id)?;
    let (file_name, file, _) = repo_file(if kind == HookKind::Setup { &top } else { &root });
    let Some(plan) = hooks::plan(kind, file.as_ref(), &settings) else {
        return Ok(None);
    };
    let trusted = hooks::trusted(&plan, &settings);
    let run = RunPlan {
        trusted,
        changed: !trusted && !settings.approved.is_empty(),
        policy: settings.setup_policy,
        wait: hooks::wait_for_setup(file.as_ref(), &settings),
        file_name: file_name.filter(|_| plan.file_script.is_some()),
        plan,
    };
    Ok(Some((run, work, root)))
}

/// What setup would run in a new worktree session, if anything.
#[tauri::command]
pub async fn hooks_setup_plan(
    state: State<'_, AppState>,
    session_id: Uuid,
) -> Result<Option<RunPlan>, ApiError> {
    Ok(run_plan(&state.ready()?.db, session_id, HookKind::Setup)
        .await?
        .map(|(p, ..)| p))
}

/// What the archive script would run before a session's worktree is deleted, if anything.
#[tauri::command]
pub async fn hooks_archive_plan(
    state: State<'_, AppState>,
    session_id: Uuid,
) -> Result<Option<RunPlan>, ApiError> {
    Ok(run_plan(&state.ready()?.db, session_id, HookKind::Archive)
        .await?
        .map(|(p, ..)| p))
}

/// The archive script to run before deleting `session_id`'s worktree, checked against the
/// user's approval; `None` when there is none or `run` is false ("Don't run").
pub(crate) async fn archive_script(
    state: &AppState,
    session_id: Uuid,
    run: bool,
    approved_once: Option<&str>,
) -> Result<Option<String>, ApiError> {
    if !run {
        return Ok(None);
    }
    let Some((plan, ..)) = run_plan(&state.ready()?.db, session_id, HookKind::Archive).await?
    else {
        return Ok(None);
    };
    let settings = settings_of(state, session_id)?;
    if !hooks::may_run(&plan.plan, &settings, approved_once) {
        return Err(ApiError::new(
            "hooks.untrusted",
            "the archive script is not approved",
        ));
    }
    Ok(Some(plan.plan.script))
}

/// The hook settings of `session_id`'s project.
fn settings_of(state: &AppState, session_id: Uuid) -> Result<HookSettings, ApiError> {
    let db = &state.ready()?.db;
    let session = sessions::get(db, session_id)?.ok_or(ServiceError::NotFound(session_id))?;
    Ok(hooks::settings(db, session.project_id)?)
}

/// Runs a worktree session's setup script in a terminal, from the worktree folder.
/// `approved_once` is the hash a "Run once" approved; anything else needs trust.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn hooks_run_setup(
    state: State<'_, AppState>,
    pty: State<'_, PtyService>,
    session_id: Uuid,
    approved_once: Option<String>,
    cols: u16,
    rows: u16,
    on_output: Channel<PtyMessage>,
) -> Result<String, ApiError> {
    let Some((run, work, root)) = run_plan(&state.ready()?.db, session_id, HookKind::Setup).await?
    else {
        return Err(ApiError::new("hooks.untrusted", "no setup script"));
    };
    let settings = settings_of(&state, session_id)?;
    if !hooks::may_run(&run.plan, &settings, approved_once.as_deref()) {
        return Err(ApiError::new(
            "hooks.untrusted",
            "the setup script is not approved",
        ));
    }
    // shortcut: one runner file per run, left in the temp folder like saved commands' .cmd files.
    let stem = std::env::temp_dir().join(format!("nexum-setup-{}", Uuid::now_v7()));
    let (program, args) = if cfg!(windows) {
        let file = stem.with_extension("cmd");
        std::fs::write(&file, hooks::windows_runner(&run.plan.script))?;
        (
            default_shell(),
            vec![OsString::from("/C"), file.into_os_string()],
        )
    } else {
        let file = stem.with_extension("sh");
        let (program, args, text) = hooks::posix_runner(&run.plan.script, &file);
        std::fs::write(&file, text)?;
        (program, args)
    };
    open_pty(
        &pty,
        &program,
        &args,
        &hooks::env_vars(&root, &work),
        &work,
        cols,
        rows,
        on_output,
        None,
    )
}
