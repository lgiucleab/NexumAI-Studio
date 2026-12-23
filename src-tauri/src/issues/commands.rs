//! What the window calls for the Tasks page and Settings → Integrations (Phase 4 §6.7.2).

use super::jira::{self, Jira};
use super::linear::{self, Linear};
use super::{Board, Choice, Filter, Issue, IssueEdit, IssueError, IssuePage, Source};
use super::{boards, github, gitlab};
use crate::commands::{ApiError, AppState, project_dir};
use crate::git::GitError;
use crate::storage::key;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::State;
use uuid::Uuid;

/// The keys of Linear and Jira as read from the secret store, so it is asked once.
#[derive(Default)]
pub struct Logins(Mutex<HashMap<Source, Option<String>>>);

/// The name a service's key is kept under.
fn name(source: Source) -> &'static str {
    match source {
        Source::Github => "github",
        Source::Gitlab => "gitlab",
        Source::Linear => "linear",
        Source::Jira => "jira",
    }
}

impl Logins {
    /// The key of `source`.
    fn get(&self, source: Source) -> Result<String, ApiError> {
        let mut known = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if let std::collections::hash_map::Entry::Vacant(e) = known.entry(source) {
            e.insert(key::login(name(source))?);
        }
        let login = known.get(&source).cloned().flatten();
        Ok(login.ok_or(IssueError::SignedOut)?)
    }

    /// Keeps a new key, or forgets it.
    fn set(&self, source: Source, login: Option<String>) -> Result<(), ApiError> {
        key::set_login(name(source), login.as_deref())?;
        let mut known = self.0.lock().unwrap_or_else(|e| e.into_inner());
        known.insert(source, login);
        Ok(())
    }

    /// Linear, signed in.
    fn linear(&self) -> Result<Linear, ApiError> {
        Ok(Linear::new(linear::API, &self.get(Source::Linear)?)?)
    }

    /// Jira, signed in.
    fn jira(&self) -> Result<Jira, ApiError> {
        let login = serde_json::from_str(&self.get(Source::Jira)?);
        Ok(Jira::new(login.map_err(|_| IssueError::SignedOut)?)?)
    }
}

/// The project's folder, which tells gh and glab the repository.
fn folder(state: &AppState, project: Uuid) -> Result<PathBuf, ApiError> {
    project_dir(state.ready()?, project)
}

/// An issue's number, for the services that count them.
fn number(id: &str) -> Result<u32, IssueError> {
    id.parse()
        .map_err(|_| IssueError::Refused("no such issue".into()))
}

/// The open issues or pull requests of `source` that `filter` asks for.
#[tauri::command]
pub async fn issues_list(
    state: State<'_, AppState>,
    logins: State<'_, Logins>,
    source: Source,
    project: Uuid,
    filter: Filter,
) -> Result<Vec<Issue>, ApiError> {
    Ok(match source {
        Source::Github => github::list(&folder(&state, project)?, &filter).await?,
        Source::Gitlab => gitlab::list(&folder(&state, project)?, &filter).await?,
        Source::Linear => logins.linear()?.list(&filter).await?,
        Source::Jira => logins.jira()?.list(&filter).await?,
    })
}

/// One issue with its text, its comments and what it can become.
#[tauri::command]
pub async fn issues_page(
    state: State<'_, AppState>,
    logins: State<'_, Logins>,
    source: Source,
    project: Uuid,
    id: String,
) -> Result<IssuePage, ApiError> {
    Ok(match source {
        Source::Github => github::page(&folder(&state, project)?, number(&id)?).await?,
        Source::Gitlab => gitlab::page(&folder(&state, project)?, number(&id)?).await?,
        Source::Linear => logins.linear()?.page(&id).await?,
        Source::Jira => logins.jira()?.page(&id).await?,
    })
}

/// Changes an issue, or comments on it.
#[tauri::command]
pub async fn issues_edit(
    state: State<'_, AppState>,
    logins: State<'_, Logins>,
    source: Source,
    project: Uuid,
    id: String,
    edit: IssueEdit,
) -> Result<(), ApiError> {
    match source {
        Source::Github => github::edit(&folder(&state, project)?, number(&id)?, &edit).await?,
        Source::Gitlab => gitlab::edit(&folder(&state, project)?, number(&id)?, &edit).await?,
        Source::Linear => logins.linear()?.edit(&id, &edit).await?,
        Source::Jira => logins.jira()?.edit(&id, &edit).await?,
    }
    Ok(())
}

/// Where a new issue can go: Linear's teams or Jira's projects.
#[tauri::command]
pub async fn issues_spaces(
    logins: State<'_, Logins>,
    source: Source,
) -> Result<Vec<Choice>, ApiError> {
    Ok(match source {
        Source::Github | Source::Gitlab => Vec::new(),
        Source::Linear => logins.linear()?.teams().await?,
        Source::Jira => logins.jira()?.projects().await?,
    })
}

/// Opens a new issue: in the project's repository, or in `space`.
#[tauri::command]
pub async fn issues_create(
    state: State<'_, AppState>,
    logins: State<'_, Logins>,
    source: Source,
    project: Uuid,
    space: String,
    title: String,
    body: String,
) -> Result<Issue, ApiError> {
    Ok(match source {
        Source::Github => github::create(&folder(&state, project)?, &title, &body).await?,
        Source::Gitlab => gitlab::create(&folder(&state, project)?, &title, &body).await?,
        Source::Linear => logins.linear()?.create(&space, &title, &body).await?,
        Source::Jira => logins.jira()?.create(&space, &title, &body).await?,
    })
}

/// The GitHub Projects of the repository's owner.
#[tauri::command]
pub async fn issues_boards(
    state: State<'_, AppState>,
    project: Uuid,
) -> Result<Vec<Choice>, ApiError> {
    Ok(boards::list(&folder(&state, project)?).await?)
}

/// One GitHub Project as a board.
#[tauri::command]
pub async fn issues_board(
    state: State<'_, AppState>,
    project: Uuid,
    number: u32,
) -> Result<Board, ApiError> {
    Ok(boards::board(&folder(&state, project)?, number).await?)
}

/// Moves a card of a GitHub Project to another column.
#[tauri::command]
pub async fn issues_board_move(
    state: State<'_, AppState>,
    project: Uuid,
    board: String,
    field: String,
    card: String,
    column: String,
) -> Result<(), ApiError> {
    let dir = folder(&state, project)?;
    Ok(boards::place(&dir, &board, &field, &card, &column).await?)
}

/// How a service stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum IntegrationState {
    Connected,
    SignedOut,
    /// Its CLI is not installed.
    Missing,
    /// It could not be asked just now.
    Unknown,
}

/// A service in Settings → Integrations.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct Integration {
    pub source: Source,
    pub state: IntegrationState,
    /// Who is signed in.
    pub who: Option<String>,
}

/// How each service stands.
#[tauri::command]
pub async fn integrations_status(logins: State<'_, Logins>) -> Result<Vec<Integration>, ApiError> {
    let home = crate::commands::home_dir();
    let linear = async {
        let linear = logins.linear().map_err(|e| e.code)?;
        linear.who().await.map_err(|e| e.code().into())
    };
    let jira = async {
        let jira = logins.jira().map_err(|e| e.code)?;
        jira.who().await.map_err(|e| e.code().into())
    };
    let cli = |e: IssueError| match e {
        // gh and glab fail in words when signed out.
        IssueError::Cli(GitError::Failed(_)) => "issues.signed_out".to_string(),
        e => e.code().into(),
    };
    let (gh, glab, linear, jira) =
        tokio::join!(github::who(&home), gitlab::who(&home), linear, jira);
    let read = |source, who: Result<String, String>| Integration {
        source,
        state: match who.as_ref().map_err(String::as_str) {
            Ok(_) => IntegrationState::Connected,
            Err("issues.signed_out") => IntegrationState::SignedOut,
            Err("gh.missing" | "issues.no_glab") => IntegrationState::Missing,
            Err(_) => IntegrationState::Unknown,
        },
        who: who.ok(),
    };
    Ok(vec![
        read(Source::Github, gh.map_err(cli)),
        read(Source::Gitlab, glab.map_err(cli)),
        read(Source::Linear, linear),
        read(Source::Jira, jira),
    ])
}

/// What the user typed to connect a service.
#[derive(Deserialize)]
#[serde(tag = "source", rename_all = "snake_case", deny_unknown_fields)]
pub enum Connect {
    Linear {
        secret: String,
    },
    /// `user` is empty for a token that stands alone.
    Jira {
        site: String,
        user: String,
        secret: String,
    },
}

/// Checks a key with its service and keeps it; returns whose it is.
#[tauri::command]
pub async fn integration_connect(
    logins: State<'_, Logins>,
    login: Connect,
) -> Result<String, ApiError> {
    match login {
        Connect::Linear { secret } => {
            let secret = secret.trim().to_string();
            let who = Linear::new(linear::API, &secret)?.who().await?;
            logins.set(Source::Linear, Some(secret))?;
            Ok(who)
        }
        Connect::Jira { site, user, secret } => {
            let (login, who) = jira::sign_in(&site, &user, &secret).await?;
            let login = serde_json::to_string(&login).map_err(|e| ApiError::new("unknown", e))?;
            logins.set(Source::Jira, Some(login))?;
            Ok(who)
        }
    }
}

/// Forgets a service's key.
#[tauri::command]
pub async fn integration_disconnect(
    logins: State<'_, Logins>,
    source: Source,
) -> Result<(), ApiError> {
    logins.set(source, None)
}
