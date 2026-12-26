//! What the window calls for automations (Phase 4 §6.7.1), and the watcher that starts what is
//! due while the app is open. `automations://changed` tells the window to read them again.

use super::{Automation, AutomationSetup, Run, RunStatus, closed, runner, timer};
use crate::commands::{ApiError, AppState, Ready};
use crate::events::AgentEvent;
use crate::relay::client::remote_sink;
use crate::storage::now_ms;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::broadcast::error::RecvError;
use uuid::Uuid;

/// How often the open app looks for due automations.
const TICK: Duration = Duration::from_secs(20);

/// Tells the window something changed, and the timer when the next run is due.
fn changed(app: &AppHandle) {
    if let Ok(r) = &app.state::<AppState>().0 {
        closed::write_next(&r.db, &r.data_dir);
    }
    let _ = app.emit("automations://changed", ());
}

/// A run as the window shows it: one whose agent asks something waits.
fn shown(r: &Ready, mut run: Run) -> Run {
    if run.status == RunStatus::Running && run.session_id.is_some_and(|s| r.sessions.waiting(s)) {
        run.status = RunStatus::Waiting;
    }
    run
}

/// Every automation, with its newest run.
#[tauri::command]
pub fn automations_list(state: State<'_, AppState>) -> Result<Vec<Automation>, ApiError> {
    let r = state.ready()?;
    let mut all = super::list(&r.db)?;
    for a in &mut all {
        a.last_run = a.last_run.take().map(|run| shown(r, run));
    }
    Ok(all)
}

/// An automation's runs, newest first.
#[tauri::command]
pub fn automations_runs(state: State<'_, AppState>, id: Uuid) -> Result<Vec<Run>, ApiError> {
    let r = state.ready()?;
    let runs = super::runs(&r.db, id)?;
    Ok(runs.into_iter().map(|run| shown(r, run)).collect())
}

/// When `schedule` runs next; None when it can't be read or never runs.
#[tauri::command]
pub fn automations_next(schedule: String) -> Option<i64> {
    super::next_run(&schedule, now_ms())
}

/// Sets the system's timer when an automation wants it with the app closed, or takes it away.
fn set_timer(r: &Ready, more: bool) -> Result<(), ApiError> {
    let wanted = more || super::next_while_closed(&r.db)?.is_some();
    timer::set(wanted, &r.data_dir).map_err(|e| ApiError::new("automation.timer", e))
}

/// Adds an automation, or changes `id`.
#[tauri::command]
pub async fn automations_save(
    app: AppHandle,
    state: State<'_, AppState>,
    id: Option<Uuid>,
    setup: AutomationSetup,
) -> Result<Automation, ApiError> {
    let r = state.ready()?;
    // First: an automation that could not run as promised is not saved.
    set_timer(r, setup.enabled && setup.while_closed)?;
    let saved = super::save(&r.db, id, setup, now_ms())?;
    let _ = set_timer(r, false);
    changed(&app);
    saved.ok_or_else(|| ApiError::new("automation.invalid", "nothing to run, or never"))
}

/// Turns an automation on or off.
#[tauri::command]
pub async fn automations_set_enabled(
    app: AppHandle,
    state: State<'_, AppState>,
    id: Uuid,
    on: bool,
) -> Result<(), ApiError> {
    let r = state.ready()?;
    super::set_enabled(&r.db, id, on, now_ms())?;
    let timed = set_timer(r, false);
    if timed.is_err() && on {
        super::set_enabled(&r.db, id, false, now_ms())?;
    }
    changed(&app);
    timed
}

/// Forgets an automation and its runs; the chats they made stay.
#[tauri::command]
pub async fn automations_remove(
    app: AppHandle,
    state: State<'_, AppState>,
    id: Uuid,
) -> Result<(), ApiError> {
    let r = state.ready()?;
    super::remove(&r.db, id)?;
    changed(&app);
    set_timer(r, false)
}

/// Starts an automation now; its schedule stays as it is.
#[tauri::command]
pub fn automations_run(
    app: AppHandle,
    state: State<'_, AppState>,
    id: Uuid,
) -> Result<(), ApiError> {
    if let Some((a, run)) = super::start_now(&state.ready()?.db, id, now_ms())? {
        start_run(&app, a, run);
        changed(&app);
    }
    Ok(())
}

/// Runs `a` beside everything else.
fn start_run(app: &AppHandle, a: Automation, run: Run) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        let Ok(r) = &state.0 else { return };
        let runner = runner::Runner {
            svc: &r.sessions,
            db: &r.db,
            data_dir: &r.data_dir,
            sink: &|chat| remote_sink(app.clone(), chat),
            changed: &|| changed(&app),
        };
        runner.run(a, run).await;
    });
}

/// For the life of the app: starts what is due, and ends each run with its chat's turn.
pub fn start(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        let Ok(r) = &state.0 else { return };
        let _ = super::settle(&r.db);
        // The program may have moved since the timer was set.
        let _ = set_timer(r, false);
        let mut feed = r.sessions.subscribe();
        let mut tick = tokio::time::interval(TICK);
        loop {
            tokio::select! {
                _ = tick.tick() => {
                    for (a, run) in super::claim_due(&r.db, now_ms(), false).unwrap_or_default() {
                        start_run(&app, a, run);
                        changed(&app);
                    }
                }
                heard = feed.recv() => match heard {
                    // Asked or answered: the run waits, or goes on.
                    Ok((chat, AgentEvent::PermissionRequest { .. } | AgentEvent::ToolResult { .. }))
                        if super::run_of(&r.db, chat).is_ok_and(|run| run.is_some()) => changed(&app),
                    Ok((chat, event)) => {
                        if runner::note(&r.db, chat, &event).unwrap_or(false) {
                            changed(&app);
                        }
                    }
                    Err(RecvError::Lagged(_)) => {}
                    Err(RecvError::Closed) => return,
                },
            }
        }
    });
}
