//! The Review screen's commands: a file's chunks, keeping and undoing them, comparing with
//! another branch or commit, and pictures before and after.

use crate::commands::{ApiError, AppState, git_dir};
use crate::git;
use crate::git::compare::{ComparedFile, RefHit};
use crate::scm_commands::base_branch;
use crate::sessions::{self, edits::AgentEdit};
use tauri::State;
use uuid::Uuid;

/// One changed file's chunks in the target folder, for the Review screen; with `base`, everything
/// since that commit.
#[tauri::command]
pub async fn review_diff(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
    base: Option<String>,
    ignore_space: bool,
) -> Result<git::review::FileDiff, ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(git::review::file_diff(&dir, &path, base.as_deref(), ignore_space).await?)
}

/// Keeps, unkeeps or undoes one chunk with the patch `review_diff` gave it.
#[tauri::command]
pub async fn review_apply(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    patch: String,
    action: git::review::Action,
) -> Result<(), ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(git::review::apply(&dir, &patch, action).await?)
}

/// Keeps (`undo` false) or undoes a whole file.
#[tauri::command]
pub async fn review_file(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
    undo: bool,
) -> Result<(), ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    if undo {
        git::review::undo_file(&dir, &path).await?;
    } else {
        git::review::keep_file(&dir, &path).await?;
    }
    Ok(())
}

/// The commit where the target folder's branch started: from `base`, else from the branch a new
/// pull request would go into.
#[tauri::command]
pub async fn review_start(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    base: Option<String>,
) -> Result<String, ApiError> {
    let ready = state.ready()?;
    let base = match base {
        Some(base) => base,
        None => base_branch(ready, session_id, project_id, repo.as_deref()).await?,
    };
    let dir = git_dir(ready, session_id, project_id, repo.as_deref())?;
    Ok(git::compare::start(&dir, &base).await?)
}

/// The snapshot from before a chat's last message: what differs from it is the last reply's work.
#[tauri::command]
pub async fn review_last_reply(
    state: State<'_, AppState>,
    session_id: Uuid,
    repo: Option<String>,
) -> Result<String, ApiError> {
    let ready = state.ready()?;
    let dir = git_dir(ready, Some(session_id), None, repo.as_deref())?;
    Ok(ready.sessions.last_reply(session_id, &dir).await?)
}

/// The changes agents made to a file, the newest first, to mark the lines they wrote.
#[tauri::command]
pub async fn review_edits(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
) -> Result<Vec<AgentEdit>, ApiError> {
    let ready = state.ready()?;
    let project = match session_id {
        Some(id) => sessions::get(&ready.db, id)?.map(|s| s.project_id),
        None => project_id,
    };
    let Some(project) = project else {
        return Ok(Vec::new());
    };
    let dir = git_dir(ready, session_id, project_id, repo.as_deref())?;
    // `path` is from the repository's top; a chat's folder may be above it (several
    // repositories) or below it (a project that is a part of one).
    let below = git::compare::prefix(&dir).await?;
    let mut paths: Vec<String> = path
        .strip_prefix(&below)
        .map(String::from)
        .into_iter()
        .collect();
    paths.push(path);
    if let Some(repo) = repo {
        paths = paths.iter().map(|p| format!("{repo}/{p}")).collect();
    }
    Ok(sessions::edits::of_file(&ready.db, project, &paths)?)
}

/// Branches, tags and commits to compare with.
#[tauri::command]
pub async fn review_refs(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    query: String,
) -> Result<Vec<RefHit>, ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(git::compare::refs(&dir, &query).await?)
}

/// The files that differ from `base`.
#[tauri::command]
pub async fn review_files(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    base: String,
) -> Result<Vec<ComparedFile>, ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(git::compare::files(&dir, &base).await?)
}

/// A changed file's whole text (what is staged when `kept`), for the lines between its chunks.
#[tauri::command]
pub async fn review_text(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
    kept: bool,
) -> Result<Option<String>, ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(git::compare::text(&dir, &path, kept).await?)
}

/// A changed picture before (at `base`, else the last commit) or now; empty when it isn't there.
#[tauri::command]
#[allow(clippy::too_many_arguments)] // The target, then what to read.
pub async fn review_picture(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
    before: bool,
    base: Option<String>,
) -> Result<tauri::ipc::Response, ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    let bytes = git::compare::picture(&dir, &path, before, base.as_deref()).await?;
    Ok(tauri::ipc::Response::new(bytes))
}
