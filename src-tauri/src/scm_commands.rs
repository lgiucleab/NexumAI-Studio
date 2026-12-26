//! The Source Control panel's commands (Orca's panel): stage, unstage and
//! discard chosen files, commit or amend the staged side, push (plainly or
//! with lease), the menu's remote operations, and the branch's pull request.
//! Each acts on a session's folder (its worktree, else its project) or a project's.

use crate::commands::{ApiError, AppState, Ready, git_dir, pr_base, project_dir};
use crate::git::source_control::{self as sc, NewPr, PushMode, Remote};
use crate::github::{self, BranchPr, MergeMethod, PrAction, PrInfo, PrPage, PrStack, StackParent};
use crate::projects::repos;
use crate::{git, sessions};
use tauri::State;
use uuid::Uuid;

/// Stages the given repository-relative paths.
#[tauri::command]
pub async fn scm_stage(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    paths: Vec<String>,
) -> Result<(), ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(sc::stage(&dir, &paths).await?)
}

/// Unstages the given paths, keeping their working copies.
#[tauri::command]
pub async fn scm_unstage(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    paths: Vec<String>,
) -> Result<(), ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(sc::unstage(&dir, &paths).await?)
}

/// Throws away the unstaged side of the given paths (untracked ones are deleted).
#[tauri::command]
pub async fn scm_discard(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    paths: Vec<String>,
) -> Result<(), ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(sc::discard(&dir, &paths).await?)
}

/// Commits the staged side, or amends the last commit with it.
#[tauri::command]
pub async fn scm_commit(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    message: String,
    amend: bool,
) -> Result<(), ApiError> {
    if message.trim().is_empty() && !amend {
        return Err(ApiError::new("git.empty_message", "empty commit message"));
    }
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(sc::commit(&dir, &message, amend).await?)
}

/// Pushes HEAD to origin, plainly or with `--force-with-lease`.
#[tauri::command]
pub async fn scm_push(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    mode: PushMode,
) -> Result<(), ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(sc::push(&dir, mode).await?)
}

/// Makes a repository on GitHub for a project without a remote, and pushes to it.
#[tauri::command]
pub async fn scm_publish(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    name: String,
    private: bool,
) -> Result<(), ApiError> {
    let r = state.ready()?;
    // A chat's worktree has a branch of its own: the project's folder is what gets published.
    let project_id = match session_id {
        Some(id) => sessions::get(&r.db, id)?.map(|s| s.project_id),
        None => project_id,
    };
    let dir = git_dir(r, None, project_id, repo.as_deref())?;
    Ok(github::publish(&dir, &name, private).await?)
}

/// Pull, fast-forward, fetch or sync.
#[tauri::command]
pub async fn scm_remote(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    op: Remote,
) -> Result<(), ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(sc::remote(&dir, op).await?)
}

/// The branch's pull request, if gh knows one.
#[tauri::command]
pub async fn scm_pr_info(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
) -> Result<Option<PrInfo>, ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(github::pr_info(&dir).await)
}

/// The repository's open pull requests, by branch.
#[tauri::command]
pub async fn scm_open_prs(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
) -> Result<Vec<BranchPr>, ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(github::open_prs(&dir).await?)
}

/// The end of a failed check's log (a GitHub Actions job's page).
#[tauri::command]
pub async fn scm_check_log(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    url: String,
) -> Result<String, ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(github::log(&dir, &url).await?)
}

/// Runs a GitHub Actions job again.
#[tauri::command]
pub async fn scm_check_rerun(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    url: String,
) -> Result<(), ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(github::rerun(&dir, &url).await?)
}

/// The stack a pull request is in, if any.
#[tauri::command]
pub async fn scm_stack(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    number: u32,
) -> Result<Option<PrStack>, ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(github::stack(&dir, number).await)
}

/// The pull request a new one into `base` can go on top of, if any.
#[tauri::command]
pub async fn scm_stack_parent(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    base: String,
) -> Result<Option<StackParent>, ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(github::parent(&dir, &base).await)
}

/// Puts pull request `child` on top of `parent`.
#[tauri::command]
pub async fn scm_stack_add(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    parent: u32,
    child: u32,
) -> Result<(), ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(github::add(&dir, parent, child).await?)
}

/// A pull request with its conversation, review threads and files.
#[tauri::command]
pub async fn scm_pr_page(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    number: u32,
) -> Result<PrPage, ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(github::page(&dir, number).await?)
}

/// Comments on a pull request, answers or resolves a thread, reacts, or merges it.
#[tauri::command]
pub async fn scm_pr_act(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    number: u32,
    action: PrAction,
) -> Result<(), ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(github::act(&dir, number, &action).await?)
}

/// Merges a stack up to pull request `number`; false when GitHub is still at it.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn scm_stack_merge(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    number: u32,
    queue: bool,
    method: MergeMethod,
) -> Result<bool, ApiError> {
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(github::merge_through(&dir, number, queue, method).await?)
}

/// The base a new PR proposes: for a session in its own worktree, the
/// branch it was made from or the project folder's; else origin's default branch.
pub(crate) async fn base_branch(
    ready: &Ready,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<&str>,
) -> Result<String, ApiError> {
    if let (Some(id), Some(name)) = (session_id, repo)
        && let Some(s) = sessions::get(&ready.db, id)?
        && !s.repos.is_empty()
    {
        let project = project_dir(ready, s.project_id)?;
        let all = repos::checkouts(&ready.db, &s, &project)?;
        if let Some(c) = all.into_iter().find(|c| c.repo == project.join(name)) {
            let made_from = c.base.as_deref().and_then(git::branches::branch_of);
            let branch = match made_from {
                Some(b) => Some(b.to_owned()),
                None => git::status(&c.repo).await?.and_then(|s| s.branch),
            };
            if let Some(b) = branch {
                return Ok(b);
            }
        }
    }
    if let Some(id) = session_id
        && repo.is_none()
        && let Some(s) = sessions::get(&ready.db, id)?
        && s.worktree_path.is_some()
        && let Some(branch) = pr_base(ready, id, &project_dir(ready, s.project_id)?).await?
    {
        return Ok(branch);
    }
    let dir = git_dir(ready, session_id, project_id, repo)?;
    Ok(sc::default_base(&dir).await)
}

/// [`base_branch`] for the composer.
#[tauri::command]
pub async fn scm_pr_base(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
) -> Result<String, ApiError> {
    base_branch(state.ready()?, session_id, project_id, repo.as_deref()).await
}

/// Pushes the branch and opens a pull request; returns its URL.
#[tauri::command]
pub async fn scm_pr_create(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    pr: NewPr,
) -> Result<String, ApiError> {
    if pr.title.trim().is_empty() || pr.base.trim().is_empty() {
        return Err(ApiError::new(
            "git.pr_incomplete",
            "a PR needs a title and a base",
        ));
    }
    let dir = git_dir(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(sc::pr_create(&dir, &pr).await?)
}

/// A PR title (first line) and description from the session's CLI.
#[tauri::command]
pub async fn scm_write_pr(
    state: State<'_, AppState>,
    session_id: Uuid,
    repo: Option<String>,
    base: String,
) -> Result<String, ApiError> {
    Ok(state
        .ready()?
        .sessions
        .write_pr_details(session_id, repo.as_deref(), &base)
        .await?)
}
