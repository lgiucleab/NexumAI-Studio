//! What Settings → Connections calls: the list, a change to where a server is on, its removal.

use super::{Place, Setup, SharedServer, adopt, args, changes, forget, list, set_place};
use crate::accounts::Account;
use crate::adapters::ClientKind;
use crate::adapters::discovery::{find_cli, forget_keys, keys_missing, learn_keys};
use crate::commands::{ApiError, AppState, Ready, account};
use crate::market::runner::{CHANGE_TIMEOUT, LIST_TIMEOUT, run_cli_in};
use crate::market::service::MarketState;
use crate::market::{MarketError, RunResult, known};
use crate::projects;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, State};
use uuid::Uuid;

/// The servers of the list.
#[tauri::command]
pub fn mcp_servers_list(state: State<'_, AppState>) -> Result<Vec<SharedServer>, ApiError> {
    Ok(list(&state.ready()?.db)?
        .into_iter()
        .map(|(setup, places)| SharedServer {
            missing: keys_missing(&setup.keys),
            setup,
            places,
        })
        .collect())
}

/// Well-known servers, ready to add: name and address.
#[tauri::command]
pub fn mcp_servers_known() -> Vec<(String, String)> {
    known::CONNECTORS
        .iter()
        .map(|(name, url)| (name.to_string(), url.to_string()))
        .collect()
}

/// Turns the server on in `places` and off everywhere else. One result for each change; what
/// failed stays as it was, and the rest is kept. `had`: accounts whose CLI has it already, when
/// the user hands over a server they set up there.
#[tauri::command]
pub async fn mcp_servers_save(
    state: State<'_, AppState>,
    market: State<'_, MarketState>,
    setup: Setup,
    places: Vec<Place>,
    had: Vec<Uuid>,
) -> Result<Vec<RunResult>, ApiError> {
    let r = state.ready()?;
    setup.check()?;
    let known = list(&r.db)?.into_iter().find(|(s, _)| s.name == setup.name);
    // The list's own server is what the CLIs have: another one under its name is a mistake.
    if known.as_ref().is_some_and(|(s, _)| *s != setup) {
        return Err(MarketError::InvalidId(setup.name).into());
    }
    let now = adopt(&r.db, &setup, &had)?;
    learn_keys_of(&r.db).await?;
    let (off, on) = changes(&now, &places);
    let work = off.into_iter().map(|p| (p, false));
    let mut results = Vec::new();
    for (place, turn_on) in work.chain(on.into_iter().map(|p| (p, true))) {
        let done = switch(r, &setup, place, turn_on).await;
        if done.is_ok() {
            set_place(&r.db, &setup.name, place, turn_on)?;
        }
        market.invalidate(place.account_id);
        results.push(RunResult {
            account_id: place.account_id,
            ok: done.is_ok(),
            message: done.err().map(|e| e.to_string()).unwrap_or_default(),
            shown_command: None,
        });
    }
    Ok(results)
}

/// Turns the server off everywhere and, when that worked, forgets it.
#[tauri::command]
pub async fn mcp_servers_remove(
    state: State<'_, AppState>,
    market: State<'_, MarketState>,
    name: String,
) -> Result<Vec<RunResult>, ApiError> {
    let r = state.ready()?;
    let Some((setup, _)) = list(&r.db)?.into_iter().find(|(s, _)| s.name == name) else {
        return Ok(vec![]);
    };
    let results = mcp_servers_save(state.clone(), market, setup, vec![], vec![]).await?;
    if results.iter().all(|x| x.ok) {
        forget(&r.db, &name)?;
        learn_keys_of(&r.db).await?;
    }
    Ok(results)
}

/// Runs the CLI's own command for one change.
async fn switch(r: &Ready, s: &Setup, place: Place, on: bool) -> Result<(), MarketError> {
    let failed = |e: String| MarketError::Cli(e);
    let a: Account = account(r, place.account_id).map_err(|e| failed(e.message))?;
    let folder: Option<PathBuf> = match place.project_id {
        Some(id) => projects::get(&r.db, id)
            .map_err(|e| failed(e.to_string()))?
            .and_then(|p| p.path),
        None => None,
    };
    let gone = place.project_id.is_some() && !folder.as_ref().is_some_and(|f| f.is_dir());
    // OpenCode can't remove: the window says how to, and Nexum lets go of it. Neither can a
    // project whose folder is gone, where nothing reads the server any more.
    if !on && (a.client == ClientKind::OpenCode || gone) {
        return Ok(());
    }
    let project = place.project_id.is_some();
    let words = if on {
        args::add(a.client, s, project)?
    } else {
        args::remove(a.client, &s.name, project)?
    };
    if gone {
        return Err(failed("the project's folder is not there".into()));
    }
    let cli = find_cli(a.client, None).ok_or(MarketError::Adapter(
        crate::adapters::discovery::missing(a.client),
    ))?;
    run(&cli, &a, s, &words, folder.as_deref(), on).await
}

/// Runs `words` for the account. Only Claude refuses to add over a server of the same name; for
/// the others Nexum looks first, so one the user made there is never overwritten.
pub(super) async fn run(
    cli: &Path,
    a: &Account,
    s: &Setup,
    words: &[OsString],
    folder: Option<&Path>,
    on: bool,
) -> Result<(), MarketError> {
    let who = a.to_ref();
    if on && a.client != ClientKind::Claude {
        let mut ask: Vec<OsString> = vec!["mcp".into(), "list".into()];
        if a.client == ClientKind::Codex {
            ask.push("--json".into());
        }
        let text = run_cli_in(a.client, cli, &who, &ask, LIST_TIMEOUT, &[], None).await?;
        if crate::market::service::parse_connectors(a.client, &text)?
            .iter()
            .any(|i| i.name == s.name)
        {
            return Err(MarketError::Cli(format!(
                "MCP server {} already exists",
                s.name
            )));
        }
    }
    // Codex would open the browser to sign in as soon as a server is added. Without a way out it
    // can't ask the server, so it only writes its settings; Sign in does the rest.
    let quiet: Vec<(OsString, OsString)> = if on && a.client == ClientKind::Codex {
        ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"]
            .iter()
            .map(|k| (k.into(), "http://127.0.0.1:9".into()))
            .chain([("NO_PROXY".into(), "".into())])
            .collect()
    } else {
        vec![]
    };
    match run_cli_in(a.client, cli, &who, words, CHANGE_TIMEOUT, &quiet, folder).await {
        // The user removed it in the CLI: off is what was asked for.
        Err(MarketError::Cli(m)) if !on && m.contains("No MCP server") => Ok(()),
        other => other.map(drop),
    }
}

/// Reads the variables the listed servers name, for the CLIs Nexum starts from now on.
async fn learn_keys_of(db: &crate::storage::Db) -> Result<(), ApiError> {
    let names: Vec<String> = list(db)?.into_iter().flat_map(|(s, _)| s.keys).collect();
    if names.is_empty() {
        forget_keys();
        return Ok(());
    }
    // A slow shell must not hold up the window's other calls.
    let _ = tokio::task::spawn_blocking(move || learn_keys(&names)).await;
    Ok(())
}

/// At startup: the same, without waiting for it.
pub fn start(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Ok(r) = app.state::<AppState>().ready() {
            let _ = learn_keys_of(&r.db).await;
        }
    });
}
