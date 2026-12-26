//! Automations (Phase 4 §6.7.1): prompts that run by themselves, on a schedule. This file keeps
//! them and their runs; `schedule` says when, `runner` runs one, `closed` does so with the app
//! closed, and `commands` is what the window calls. Modelled on Orca's `src/main/automations`.
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

pub mod closed;
pub mod commands;
pub mod runner;
pub mod schedule;
pub mod timer;

use crate::sessions::{self, SessionStatus, opt_uuid};
use crate::storage::{Db, StorageError, enum_from, enum_text, now_ms, uuid_from};
use chrono::{DateTime, Local};
use rusqlite::{OptionalExtension, params};
use schedule::Schedule;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// How many runs of an automation are remembered.
const KEPT_RUNS: i64 = 100;

/// What the user chooses.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AutomationSetup {
    pub name: String,
    pub prompt: String,
    pub project_id: Uuid,
    /// None = its account was removed: it cannot run until another is picked.
    pub account_id: Option<Uuid>,
    pub permission_mode: Option<String>,
    /// Each run gets a new worktree; otherwise it works in the project's folder.
    pub worktree: bool,
    /// A command that must end well for a run to go on.
    pub precheck: Option<String>,
    /// A cron line or an RRULE.
    pub schedule: String,
    pub enabled: bool,
    /// It also runs while the app is closed.
    pub while_closed: bool,
    /// How late a run may still start.
    pub grace_minutes: u32,
}

/// One automation.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Automation {
    pub id: Uuid,
    pub setup: AutomationSetup,
    #[specta(type = i32)]
    pub next_run_at: i64,
    /// Its newest run.
    pub last_run: Option<Run>,
}

/// How a run stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename = "AutomationRunStatus", rename_all = "snake_case")]
pub enum RunStatus {
    Running,
    /// Its agent asks something. Stored only when the app was closed; else worked out on read.
    Waiting,
    Done,
    Failed,
    /// The check said no, or the last run was still going.
    Skipped,
    /// The computer was off, or the app closed, for too long.
    Missed,
}

/// One run.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename = "AutomationRun", rename_all = "camelCase")]
pub struct Run {
    pub id: Uuid,
    pub automation_id: Uuid,
    #[specta(type = i32)]
    pub due_at: i64,
    #[specta(type = Option<i32>)]
    pub ended_at: Option<i64>,
    /// Started with Run now.
    pub manual: bool,
    pub status: RunStatus,
    /// Why it failed or was skipped: an error code, or one of `REASONS`.
    pub reason: Option<String>,
    /// What the check or the setup script printed.
    pub output: Option<String>,
    /// Its chat; None before there is one, or once deleted.
    pub session_id: Option<Uuid>,
}

/// The usage limit ended the run; its chat may go on later, and so does the run.
pub const LIMIT: &str = "limit";
/// The app ended during the run; the same.
pub const CUT_OFF: &str = "cut_off";
/// The run before it had not ended.
pub const STILL_RUNNING: &str = "still_running";
/// The check ended badly.
pub const CHECK: &str = "check";
/// The check took too long or could not run.
pub const CHECK_BROKEN: &str = "check_broken";
/// Its account was removed.
pub const NO_ACCOUNT: &str = "no_account";
/// The agent ended its turn with an error.
pub const AGENT: &str = "agent";
/// Every reason that is no error code, for the interface's texts.
pub const REASONS: &[&str] = &[
    LIMIT,
    CUT_OFF,
    STILL_RUNNING,
    CHECK,
    CHECK_BROKEN,
    NO_ACCOUNT,
    AGENT,
];

/// What `automation` reads, after `FROM automations`.
const COLUMNS: &str = "id, name, prompt, project_id, account_id, permission_mode, \
     worktree, precheck, schedule, enabled, while_closed, grace_minutes, next_run_at";
/// What `run` reads.
const RUN: &str = "id, automation_id, due_at, ended_at, manual, status, reason, output, session_id";

/// Maps a row of `COLUMNS`.
fn automation(r: &rusqlite::Row) -> rusqlite::Result<Automation> {
    Ok(Automation {
        id: uuid_from(&r.get::<_, String>(0)?)?,
        setup: AutomationSetup {
            name: r.get(1)?,
            prompt: r.get(2)?,
            project_id: uuid_from(&r.get::<_, String>(3)?)?,
            account_id: opt_uuid(r, 4)?,
            permission_mode: r.get(5)?,
            worktree: r.get(6)?,
            precheck: r.get(7)?,
            schedule: r.get(8)?,
            enabled: r.get(9)?,
            while_closed: r.get(10)?,
            grace_minutes: r.get(11)?,
        },
        next_run_at: r.get(12)?,
        last_run: None,
    })
}

/// Maps a row of `RUN`.
fn run(r: &rusqlite::Row) -> rusqlite::Result<Run> {
    Ok(Run {
        id: uuid_from(&r.get::<_, String>(0)?)?,
        automation_id: uuid_from(&r.get::<_, String>(1)?)?,
        due_at: r.get(2)?,
        ended_at: r.get(3)?,
        manual: r.get(4)?,
        status: enum_from(&r.get::<_, String>(5)?)?,
        reason: r.get(6)?,
        output: r.get(7)?,
        session_id: opt_uuid(r, 8)?,
    })
}

/// The first run of `schedule` after `now` (Unix ms), by this computer's clock; None when it
/// cannot be read or never comes.
pub fn next_run(schedule: &str, now: i64) -> Option<i64> {
    let now: DateTime<Local> = DateTime::from_timestamp_millis(now)?.into();
    let next = Schedule::parse(schedule)?.next_after(&now)?;
    Some(next.timestamp_millis())
}

/// Adds an automation, or changes `id`. None = its name or prompt is empty, or its schedule
/// never runs.
pub fn save(
    db: &Db,
    id: Option<Uuid>,
    setup: AutomationSetup,
    now: i64,
) -> Result<Option<Automation>, StorageError> {
    if setup.name.trim().is_empty() || setup.prompt.trim().is_empty() {
        return Ok(None);
    }
    let Some(next) = next_run(&setup.schedule, now) else {
        return Ok(None);
    };
    let id = id.unwrap_or_else(Uuid::now_v7);
    let precheck = setup.precheck.filter(|c| !c.trim().is_empty());
    db.with(|c| {
        c.execute(
            "INSERT INTO automations (id, name, prompt, project_id, account_id, permission_mode,
                 worktree, precheck, schedule, enabled, while_closed, grace_minutes, next_run_at,
                 created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
             ON CONFLICT (id) DO UPDATE SET name = excluded.name, prompt = excluded.prompt,
                 project_id = excluded.project_id, account_id = excluded.account_id,
                 permission_mode = excluded.permission_mode, worktree = excluded.worktree,
                 precheck = excluded.precheck, schedule = excluded.schedule,
                 enabled = excluded.enabled, while_closed = excluded.while_closed,
                 grace_minutes = excluded.grace_minutes, next_run_at = excluded.next_run_at",
            params![
                id.to_string(),
                setup.name.trim(),
                setup.prompt.trim(),
                setup.project_id.to_string(),
                setup.account_id.map(|a| a.to_string()),
                setup.permission_mode,
                setup.worktree,
                precheck,
                setup.schedule.trim(),
                setup.enabled,
                setup.while_closed,
                setup.grace_minutes,
                next,
                now,
            ],
        )
    })?;
    get(db, id)
}

/// One automation, with its newest run.
pub fn get(db: &Db, id: Uuid) -> Result<Option<Automation>, StorageError> {
    Ok(list(db)?.into_iter().find(|a| a.id == id))
}

/// Every automation, oldest first, each with its newest run.
pub fn list(db: &Db) -> Result<Vec<Automation>, StorageError> {
    db.with(|c| {
        let mut all = c
            .prepare(&format!(
                "SELECT {COLUMNS} FROM automations ORDER BY created_at, id"
            ))?
            .query_map([], automation)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut last = c.prepare(&format!(
            "SELECT {RUN} FROM automation_runs WHERE automation_id = ?1
             ORDER BY due_at DESC, id DESC LIMIT 1"
        ))?;
        for a in &mut all {
            a.last_run = last.query_row([a.id.to_string()], run).optional()?;
        }
        Ok(all)
    })
}

/// Forgets an automation and its runs. The chats they made stay.
pub fn remove(db: &Db, id: Uuid) -> Result<(), StorageError> {
    db.with(|c| c.execute("DELETE FROM automations WHERE id = ?1", [id.to_string()]))?;
    Ok(())
}

/// Turns an automation on, from its next time after `now`, or off.
pub fn set_enabled(db: &Db, id: Uuid, on: bool, now: i64) -> Result<(), StorageError> {
    let Some(a) = get(db, id)? else {
        return Ok(());
    };
    let next = next_run(&a.setup.schedule, now).unwrap_or(a.next_run_at);
    db.with(|c| {
        c.execute(
            "UPDATE automations SET enabled = ?2, next_run_at = ?3 WHERE id = ?1",
            params![id.to_string(), on, next],
        )
    })?;
    Ok(())
}

/// An automation's runs, newest first.
pub fn runs(db: &Db, id: Uuid) -> Result<Vec<Run>, StorageError> {
    db.with(|c| {
        c.prepare(&format!(
            "SELECT {RUN} FROM automation_runs WHERE automation_id = ?1
             ORDER BY due_at DESC, id DESC"
        ))?
        .query_map([id.to_string()], run)?
        .collect()
    })
}

/// When the next automation that runs with the app closed is due.
pub fn next_while_closed(db: &Db) -> Result<Option<i64>, StorageError> {
    db.with(|c| {
        c.query_row(
            "SELECT min(next_run_at) FROM automations WHERE enabled AND while_closed",
            [],
            |r| r.get(0),
        )
    })
}

/// Records a new run of `a` and forgets the oldest ones.
fn add_run(
    c: &rusqlite::Connection,
    a: &Automation,
    due_at: i64,
    manual: bool,
    status: RunStatus,
    reason: Option<&str>,
) -> rusqlite::Result<Run> {
    let new = Run {
        id: Uuid::now_v7(),
        automation_id: a.id,
        due_at,
        ended_at: (status != RunStatus::Running).then(now_ms),
        manual,
        status,
        reason: reason.map(String::from),
        output: None,
        session_id: None,
    };
    c.execute(
        "INSERT INTO automation_runs (id, automation_id, due_at, ended_at, manual, status, reason)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            new.id.to_string(),
            a.id.to_string(),
            due_at,
            new.ended_at,
            manual,
            enum_text(&status),
            reason
        ],
    )?;
    c.execute(
        "DELETE FROM automation_runs WHERE automation_id = ?1 AND id NOT IN (
             SELECT id FROM automation_runs WHERE automation_id = ?1
             ORDER BY due_at DESC, id DESC LIMIT ?2)",
        params![a.id.to_string(), KEPT_RUNS],
    )?;
    Ok(new)
}

/// Whether a run of `id` is still going: another would work on the same things beside it.
fn busy(c: &rusqlite::Connection, id: Uuid) -> rusqlite::Result<bool> {
    c.query_row(
        "SELECT EXISTS (SELECT 1 FROM automation_runs r LEFT JOIN sessions s ON s.id = r.session_id
             WHERE r.automation_id = ?1
               AND (r.status = 'running' OR (r.status = 'waiting' AND s.status = 'running')))",
        [id.to_string()],
        |r| r.get(0),
    )
}

/// Takes the runs due at `now` (with the app `closed`, only of those that asked for it) and
/// moves each automation on to its next time, in one step, so no two takers get the same run.
/// One later than allowed is recorded as missed; several missed ones count as one.
pub fn claim_due(db: &Db, now: i64, closed: bool) -> Result<Vec<(Automation, Run)>, StorageError> {
    let due = |a: &Automation| {
        a.setup.enabled && a.next_run_at <= now && (a.setup.while_closed || !closed)
    };
    let mut claimed = Vec::new();
    for a in list(db)?.into_iter().filter(due) {
        // A schedule an older app could read and this one can't: tried again in a day.
        let next = next_run(&a.setup.schedule, now).unwrap_or(now + 86_400_000);
        let taken = db.tx(|c| {
            let moved = c.execute(
                "UPDATE automations SET next_run_at = ?3 WHERE id = ?1 AND next_run_at = ?2",
                params![a.id.to_string(), a.next_run_at, next],
            )?;
            if moved == 0 {
                return Ok(None);
            }
            let late = now - a.next_run_at > i64::from(a.setup.grace_minutes) * 60_000;
            let (status, reason) = if late {
                (RunStatus::Missed, None)
            } else if busy(c, a.id)? {
                (RunStatus::Skipped, Some(STILL_RUNNING))
            } else {
                (RunStatus::Running, None)
            };
            add_run(c, &a, a.next_run_at, false, status, reason).map(Some)
        })?;
        if let Some(run) = taken.filter(|r| r.status == RunStatus::Running) {
            claimed.push((a, run));
        }
    }
    Ok(claimed)
}

/// Records a run started by hand at `now`; its schedule stays. None = no such automation.
pub fn start_now(db: &Db, id: Uuid, now: i64) -> Result<Option<(Automation, Run)>, StorageError> {
    let Some(a) = get(db, id)? else {
        return Ok(None);
    };
    let run = db.tx(|c| add_run(c, &a, now, true, RunStatus::Running, None))?;
    Ok(Some((a, run)))
}

/// Whether any run is going on.
pub fn any_running(db: &Db) -> Result<bool, StorageError> {
    db.with(|c| {
        c.query_row(
            "SELECT EXISTS (SELECT 1 FROM automation_runs WHERE status = 'running')",
            [],
            |r| r.get(0),
        )
    })
}

/// Notes the chat a run works in.
pub fn set_session(db: &Db, run: Uuid, session: Uuid) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "UPDATE automation_runs SET session_id = ?2 WHERE id = ?1",
            [run.to_string(), session.to_string()],
        )
    })?;
    Ok(())
}

/// Keeps what a run's setup script printed.
pub fn set_output(db: &Db, run: Uuid, output: &str) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "UPDATE automation_runs SET output = ?2 WHERE id = ?1",
            [run.to_string().as_str(), output],
        )
    })?;
    Ok(())
}

/// Records how a run ended (or that it `Waiting`s). `output` replaces the kept one when given.
pub fn finish(
    db: &Db,
    run: Uuid,
    status: RunStatus,
    reason: Option<&str>,
    output: Option<&str>,
) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "UPDATE automation_runs SET status = ?2, reason = ?3,
                 output = COALESCE(?4, output), ended_at = ?5 WHERE id = ?1",
            params![
                run.to_string(),
                enum_text(&status),
                reason,
                output,
                now_ms()
            ],
        )
    })?;
    Ok(())
}

/// The run going on in a chat, or one its limit or the app's end stopped (which may go on).
pub fn run_of(db: &Db, session: Uuid) -> Result<Option<Run>, StorageError> {
    db.with(|c| {
        c.query_row(
            &format!(
                "SELECT {RUN} FROM automation_runs WHERE session_id = ?1
                   AND (status IN ('running', 'waiting')
                        OR (status = 'failed' AND reason IN ('{LIMIT}', '{CUT_OFF}')))"
            ),
            [session.to_string()],
            run,
        )
        .optional()
    })
}

/// A chat's turn ended, badly when there is a `reason`: ends its run, if it has one. Returns
/// whether a run changed.
pub fn turn_ended(db: &Db, session: Uuid, reason: Option<&str>) -> Result<bool, StorageError> {
    let Some(run) = run_of(db, session)? else {
        return Ok(false);
    };
    // Messages sent meanwhile each end a turn: the run ends with the last. A limit ends it now.
    let working = sessions::get(db, session)?.is_some_and(|s| s.status == SessionStatus::Running);
    let stopped = run.status == RunStatus::Failed;
    if (working && reason != Some(LIMIT)) || (stopped && reason.is_some()) {
        return Ok(false);
    }
    let status = if reason.is_some() {
        RunStatus::Failed
    } else {
        RunStatus::Done
    };
    finish(db, run.id, status, reason, None)?;
    Ok(true)
}

/// At the start: the runs the end of the app cut off count as failed, until their chat goes on.
pub fn settle(db: &Db) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "UPDATE automation_runs SET status = 'failed', reason = ?1, ended_at = ?2
             WHERE status = 'running'",
            params![CUT_OFF, now_ms()],
        )
    })?;
    Ok(())
}

#[cfg(test)]
mod tests;
