//! Worktree cleanup's commands (Phase 4 §6.1.7) and the hourly run of its rules.

use super::{CleanupRules, ProjectCleanup, Removal, Rule, Shared, Worktree};
use crate::adapters::pty::PtyService;
use crate::commands::{ApiError, AppState, Ready, local_change};
use crate::git::leftover::{self, KeptBranch};
use crate::hooks_commands::archive_script;
use crate::projects::{self, hooks};
use crate::sessions::{self, SessionPatch, SessionStatus, service::ServiceError};
use futures_util::{StreamExt, future::BoxFuture, stream};
use serde::Serialize;
use std::collections::HashMap;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use uuid::Uuid;

/// How long after the app starts the rules first run, and how often after that.
const FIRST: Duration = Duration::from_secs(5 * 60);
const EVERY: Duration = Duration::from_secs(60 * 60);
/// Worktrees looked at together; each takes several git runs.
const TOGETHER: usize = 6;

/// One run of the rules at a time.
static RUNNING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Settings → Worktree cleanup: the app's rules and what they removed.
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CleanupView {
    pub rules: CleanupRules,
    pub log: Vec<Removal>,
}

/// The app's cleanup rules and activity.
#[tauri::command]
pub fn cleanup_get(state: State<'_, AppState>) -> Result<CleanupView, ApiError> {
    let db = &state.ready()?.db;
    Ok(CleanupView {
        rules: super::rules(db)?,
        log: super::log(db)?,
    })
}

/// Saves the app's cleanup rules.
#[tauri::command]
pub fn cleanup_save(state: State<'_, AppState>, rules: CleanupRules) -> Result<(), ApiError> {
    Ok(super::save_rules(&state.ready()?.db, rules)?)
}

/// Whether an agent or a terminal runs in the worktree.
fn up(ready: &Ready, pty: &PtyService, w: &Shared) -> bool {
    pty.any_in(&w.path) || w.chats.iter().any(|s| ready.sessions.is_up(s.id))
}

/// Looks at one worktree; `None` when git can't read it (it is then never removed by a rule).
async fn look(
    ready: &Ready,
    pty: &PtyService,
    w: &Shared,
    rules: Option<&CleanupRules>,
) -> Option<Worktree> {
    super::look(w, rules, up(ready, pty, w)).await.ok()
}

/// The worktrees of a project, or of all, and which of `rules` would remove each. Over all
/// projects the rules count only where a project follows the app's.
#[tauri::command]
pub async fn cleanup_scan(
    state: State<'_, AppState>,
    pty: State<'_, PtyService>,
    project_id: Option<Uuid>,
    rules: CleanupRules,
) -> Result<Vec<Worktree>, ApiError> {
    let ready = state.ready()?;
    let rules = rules.clamped();
    let mut all = Vec::new();
    for p in super::projects_of(&ready.db, project_id)? {
        let follows = project_id.is_some()
            || hooks::settings(&ready.db, p.id)?.cleanup == ProjectCleanup::Follow;
        let found = super::worktrees(&ready.db, &p)?;
        all.extend(found.into_iter().map(|w| (w, follows.then_some(&rules))));
    }
    // Boxed: the compiler can't prove a closure's borrowed futures `Send` here.
    let mut looks: Vec<BoxFuture<'_, Option<Worktree>>> = Vec::new();
    for (w, rules) in &all {
        looks.push(Box::pin(look(ready, &pty, w, *rules)));
    }
    let seen: Vec<_> = stream::iter(looks).buffered(TOGETHER).collect().await;
    Ok(seen.into_iter().flatten().collect())
}

/// The worktree a chat works in.
fn worktree_of(ready: &Ready, session_id: Uuid) -> Result<Shared, ApiError> {
    let gone = || ServiceError::NotFound(session_id);
    let s = sessions::get(&ready.db, session_id)?.ok_or_else(gone)?;
    let p = projects::get(&ready.db, s.project_id)?.ok_or_else(gone)?;
    let found = super::worktrees(&ready.db, &p)?;
    let has = |w: &Shared| w.chats.iter().any(|c| c.id == session_id);
    Ok(found.into_iter().find(has).ok_or_else(gone)?)
}

/// The disk space a folder takes, measured off the async threads.
async fn size(path: std::path::PathBuf) -> u64 {
    tokio::task::spawn_blocking(move || super::disk_size(&path))
        .await
        .unwrap_or_default()
}

/// The disk space a chat's worktree takes.
#[tauri::command]
pub async fn cleanup_size(state: State<'_, AppState>, session_id: Uuid) -> Result<u64, ApiError> {
    Ok(size(worktree_of(state.ready()?, session_id)?.path).await)
}

/// Removes a worktree and archives its chats; returns the branches kept.
async fn remove(
    ready: &Ready,
    w: &Shared,
    archive: Option<&str>,
) -> Result<Vec<KeptBranch>, ApiError> {
    let kept = ready
        .sessions
        .delete_worktree(w.chats[0].id, archive)
        .await?;
    for s in w.chats.iter().filter(|s| s.archived_at.is_none()) {
        let patch = SessionPatch {
            archived: Some(true),
            ..Default::default()
        };
        sessions::update(&ready.db, s.id, patch)?;
    }
    local_change(ready);
    Ok(kept)
}

/// Removes a chat's worktree by hand and archives its chats. Work that exists nowhere else is
/// refused unless `changes` says the user agreed to lose it.
#[tauri::command]
pub async fn cleanup_remove(
    state: State<'_, AppState>,
    pty: State<'_, PtyService>,
    session_id: Uuid,
    changes: bool,
    run_archive: bool,
    approved_once: Option<String>,
) -> Result<Vec<KeptBranch>, ApiError> {
    let ready = state.ready()?;
    let w = worktree_of(ready, session_id)?;
    let replying = w.chats.iter().any(|s| s.status == SessionStatus::Running);
    if replying || pty.any_in(&w.path) {
        return Err(ServiceError::Busy(session_id).into());
    }
    let archive = archive_script(&state, session_id, run_archive, approved_once.as_deref()).await?;
    // Looked at again: the list the user picked from may be old.
    if !changes
        && look(ready, &pty, &w, None)
            .await
            .is_none_or(|l| l.changes > 0)
    {
        return Err(ApiError::new("cleanup.changed", w.branch));
    }
    // An agent waiting for the next message would block it.
    for s in &w.chats {
        ready.sessions.stop(s.id).await?;
    }
    remove(ready, &w, archive.as_deref()).await
}

/// Which of the chats `ids` would lose work that exists nowhere else if they were deleted
/// together with their worktrees; asked before anything is deleted.
#[tauri::command]
pub async fn cleanup_losing(
    state: State<'_, AppState>,
    ids: Vec<Uuid>,
) -> Result<Vec<(Uuid, Option<u32>)>, ApiError> {
    let ready = state.ready()?;
    Ok(super::losing(&ready.sessions, &ready.db, &ids).await?)
}

/// Deletes kept branches the user picked, with their commits.
#[tauri::command]
pub async fn branches_delete(
    state: State<'_, AppState>,
    branches: Vec<KeptBranch>,
) -> Result<(), ApiError> {
    let known = projects::list(&state.ready()?.db)?;
    for b in branches {
        // The folder comes from the window: only a project's own repository is touched.
        let ours = |p: &projects::Project| p.path.as_ref().is_some_and(|d| b.repo.starts_with(d));
        if !known.iter().any(ours) {
            return Err(crate::git::GitError::NotRepo.into());
        }
        leftover::delete(&b.repo, &b.name, &b.commit).await?;
    }
    Ok(())
}

/// Runs the rules now; returns what they removed.
#[tauri::command]
pub async fn cleanup_run(app: AppHandle) -> Result<Vec<Removal>, ApiError> {
    run(&app).await
}

/// Removes every worktree a rule in force matches. One that can't be removed (its archive
/// script fails or was never approved, a file is locked) stays and doesn't stop the others.
async fn run(app: &AppHandle) -> Result<Vec<Removal>, ApiError> {
    let _one = RUNNING.lock().await;
    let (state, pty) = (app.state::<AppState>(), app.state::<PtyService>());
    let ready = state.ready()?;
    let app_rules = super::rules(&ready.db)?;
    let mut done: HashMap<Rule, (u32, u64)> = HashMap::new();
    for p in projects::list(&ready.db)? {
        let Some(rules) = super::rules_for(&ready.db, p.id, &app_rules)?.filter(|r| r.any()) else {
            continue;
        };
        for w in super::worktrees(&ready.db, &p)? {
            let Some(rule) = look(ready, &pty, &w, Some(&rules))
                .await
                .and_then(|l| l.rules.first().copied())
            else {
                continue;
            };
            let Ok(archive) = archive_script(&state, w.chats[0].id, true, None).await else {
                continue;
            };
            let bytes = size(w.path.clone()).await;
            if remove(ready, &w, archive.as_deref()).await.is_ok() {
                let sum = done.entry(rule).or_default();
                *sum = (sum.0 + 1, sum.1 + bytes);
            }
        }
    }
    for (rule, (removed, bytes)) in &done {
        super::record(&ready.db, *rule, *removed, *bytes)?;
    }
    if !done.is_empty() {
        let _ = app.emit("cleanup://ran", ());
    }
    Ok(super::log(&ready.db)?
        .into_iter()
        .take(done.len())
        .collect())
}

/// Runs the rules a little after the app starts, then every hour.
pub fn start(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST).await;
        loop {
            // What failed is tried again next time.
            let _ = run(&app).await;
            tokio::time::sleep(EVERY).await;
        }
    });
}
