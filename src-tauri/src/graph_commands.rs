//! The Git graph's commands (Phase 4 §6.4.6).

use crate::commands::{ApiError, AppState, git_dir};
use crate::git::graph::{self, CommitDetails, Graph, GraphAction, GraphOutcome};
use crate::sessions::service::ServiceError;
use tauri::State;
use uuid::Uuid;

/// The latest `count` commits of the target folder: of every branch, or the one checked out.
#[tauri::command]
pub async fn graph_log(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    all: bool,
    count: u32,
) -> Result<Graph, ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(graph::log(&dir, all, count).await?)
}

/// What one commit says and changes.
#[tauri::command]
pub async fn graph_details(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    id: String,
) -> Result<CommitDetails, ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(graph::details(&dir, &id).await?)
}

/// Checks a commit out, starts a branch there, cherry-picks or reverts it; refused while a chat
/// works in the folder.
#[tauri::command]
pub async fn graph_act(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    id: String,
    action: GraphAction,
) -> Result<GraphOutcome, ApiError> {
    let ready = state.ready()?;
    // A task's chats work in the folder that holds its repositories.
    let whole = git_dir(ready, session_id, project_id, None)?;
    let dir = git_dir(ready, session_id, project_id, repo.as_deref())?;
    if ready.sessions.busy_in(&whole)? || (dir != whole && ready.sessions.busy_in(&dir)?) {
        return Err(ServiceError::Working.into());
    }
    Ok(graph::act(&dir, &id, &action).await?)
}
