//! Tests for keeping automations and claiming what is due.

use super::*;
use crate::accounts;
use crate::adapters::ClientKind;
use crate::projects;
use crate::sessions::{self, SessionStatus};
use crate::storage::test_db;

const MINUTE: i64 = 60_000;

/// An automation that runs every hour, in a new project with a new account.
fn hourly(db: &Db, dir: &std::path::Path) -> AutomationSetup {
    let project = projects::add(db, dir).unwrap();
    let account = accounts::create(db, ClientKind::Claude, "Work", "#fff", None).unwrap();
    AutomationSetup {
        name: "Audit".into(),
        prompt: "Look".into(),
        project_id: project.id,
        account_id: Some(account.id),
        permission_mode: None,
        worktree: false,
        precheck: None,
        schedule: "FREQ=HOURLY;BYMINUTE=0".into(),
        enabled: true,
        while_closed: false,
        grace_minutes: 30,
    }
}

/// A database with one hourly automation.
fn one() -> (tempfile::TempDir, Db, Automation) {
    let (d, db) = test_db();
    let setup = hourly(&db, d.path());
    let a = save(&db, None, setup, 0).unwrap().unwrap();
    (d, db, a)
}

#[test]
fn an_automation_is_kept_changed_and_removed() {
    let (_d, db, a) = one();
    assert!(a.next_run_at > 0 && a.next_run_at <= 60 * MINUTE);
    assert_eq!(list(&db).unwrap(), std::slice::from_ref(&a));
    let setup = AutomationSetup {
        name: "Nightly".into(),
        schedule: "0 3 * * *".into(),
        ..a.setup.clone()
    };
    let changed = save(&db, Some(a.id), setup, 0).unwrap().unwrap();
    assert_eq!((changed.id, changed.setup.name.as_str()), (a.id, "Nightly"));
    assert_ne!(changed.next_run_at, a.next_run_at);
    remove(&db, a.id).unwrap();
    assert!(list(&db).unwrap().is_empty());
}

#[test]
fn a_schedule_that_never_runs_or_an_empty_text_is_refused() {
    let (_d, db, a) = one();
    let with = |f: fn(&mut AutomationSetup)| {
        let mut s = a.setup.clone();
        f(&mut s);
        save(&db, Some(a.id), s, 0).unwrap()
    };
    assert!(with(|s| s.schedule = "0 9 31 2 *".into()).is_none());
    assert!(with(|s| s.name = " ".into()).is_none());
    assert!(with(|s| s.prompt = "\n".into()).is_none());
    assert_eq!(list(&db).unwrap(), [a]);
}

#[test]
fn what_is_due_is_claimed_once_and_moves_on() {
    let (_d, db, a) = one();
    assert!(claim_due(&db, a.next_run_at - 1, false).unwrap().is_empty());
    let now = a.next_run_at + 2 * MINUTE;
    let got = claim_due(&db, now, false).unwrap();
    assert_eq!(got.len(), 1);
    let (due, run) = &got[0];
    assert_eq!(
        (due.id, run.due_at, run.status),
        (a.id, a.next_run_at, RunStatus::Running)
    );
    assert!(claim_due(&db, now, false).unwrap().is_empty());
    assert_eq!(
        list(&db).unwrap()[0].next_run_at,
        a.next_run_at + 60 * MINUTE
    );
}

#[test]
fn a_run_too_late_is_missed_and_several_count_as_one() {
    let (_d, db, a) = one();
    let now = a.next_run_at + 5 * 60 * MINUTE + 31 * MINUTE;
    assert!(claim_due(&db, now, false).unwrap().is_empty());
    let runs = runs(&db, a.id).unwrap();
    assert_eq!(runs.len(), 1);
    assert_eq!(runs[0].status, RunStatus::Missed);
    assert!(list(&db).unwrap()[0].next_run_at > now);
}

#[test]
fn a_paused_one_does_not_run_and_starts_afresh() {
    let (_d, db, a) = one();
    set_enabled(&db, a.id, false, 0).unwrap();
    assert!(
        claim_due(&db, a.next_run_at + MINUTE, false)
            .unwrap()
            .is_empty()
    );
    let later = a.next_run_at + 600 * MINUTE;
    set_enabled(&db, a.id, true, later).unwrap();
    assert!(claim_due(&db, later, false).unwrap().is_empty());
    assert!(runs(&db, a.id).unwrap().is_empty());
}

#[test]
fn with_the_app_closed_only_those_that_asked_for_it_run() {
    let (_d, db, a) = one();
    assert_eq!(next_while_closed(&db).unwrap(), None);
    let now = a.next_run_at + MINUTE;
    assert!(claim_due(&db, now, true).unwrap().is_empty());
    let setup = AutomationSetup {
        while_closed: true,
        ..a.setup.clone()
    };
    save(&db, Some(a.id), setup, 0).unwrap();
    assert_eq!(next_while_closed(&db).unwrap(), Some(a.next_run_at));
    assert_eq!(claim_due(&db, now, true).unwrap().len(), 1);
}

#[test]
fn a_run_waits_for_the_one_before_it() {
    let (_d, db, a) = one();
    claim_due(&db, a.next_run_at, false).unwrap();
    let second = a.next_run_at + 60 * MINUTE;
    assert!(claim_due(&db, second, false).unwrap().is_empty());
    let last = runs(&db, a.id).unwrap().remove(0);
    assert_eq!(
        (last.status, last.reason.as_deref()),
        (RunStatus::Skipped, Some(STILL_RUNNING))
    );
}

/// A run with a chat of its own.
fn chatting(db: &Db, a: &Automation) -> (Run, Uuid) {
    let run = start_now(db, a.id, 5).unwrap().unwrap().1;
    let s = sessions::fixture::session(db);
    set_session(db, run.id, s.id).unwrap();
    sessions::set_status(db, s.id, SessionStatus::Idle).unwrap();
    (run, s.id)
}

#[test]
fn the_end_of_the_chats_turn_ends_the_run_once() {
    let (_d, db, a) = one();
    let (run, chat) = chatting(&db, &a);
    assert!(turn_ended(&db, chat, None).unwrap());
    let got = runs(&db, a.id).unwrap().remove(0);
    assert_eq!((got.id, got.status), (run.id, RunStatus::Done));
    assert!(got.ended_at.is_some());
    // The user goes on in the chat: the run stays as it ended.
    assert!(!turn_ended(&db, chat, Some(AGENT)).unwrap());
    assert!(!turn_ended(&db, Uuid::now_v7(), None).unwrap());
}

#[test]
fn a_run_stopped_by_a_limit_ends_well_when_its_chat_goes_on() {
    let (_d, db, a) = one();
    let (_, chat) = chatting(&db, &a);
    assert!(turn_ended(&db, chat, Some(LIMIT)).unwrap());
    // The error that ends the same turn does not hide why.
    assert!(!turn_ended(&db, chat, Some(AGENT)).unwrap());
    assert_eq!(runs(&db, a.id).unwrap()[0].reason.as_deref(), Some(LIMIT));
    assert!(turn_ended(&db, chat, None).unwrap());
    let got = runs(&db, a.id).unwrap().remove(0);
    assert_eq!((got.status, got.reason), (RunStatus::Done, None));
}

#[test]
fn a_turn_with_more_to_answer_does_not_end_the_run() {
    let (_d, db, a) = one();
    let (_, chat) = chatting(&db, &a);
    sessions::set_status(&db, chat, SessionStatus::Running).unwrap();
    assert!(!turn_ended(&db, chat, None).unwrap());
}

#[test]
fn what_the_end_of_the_app_cut_off_no_longer_holds_up_the_next() {
    let (_d, db, a) = one();
    claim_due(&db, a.next_run_at, false).unwrap();
    settle(&db).unwrap();
    let run = runs(&db, a.id).unwrap().remove(0);
    assert_eq!(
        (run.status, run.reason.as_deref()),
        (RunStatus::Failed, Some(CUT_OFF))
    );
    assert_eq!(
        claim_due(&db, a.next_run_at + 60 * MINUTE, false)
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn an_account_removed_leaves_the_automation_without_one() {
    let (_d, db, a) = one();
    accounts::remove(&db, a.setup.account_id.unwrap()).unwrap();
    assert_eq!(list(&db).unwrap()[0].setup.account_id, None);
}

#[test]
fn old_runs_are_forgotten() {
    let (_d, db, a) = one();
    for i in 0..KEPT_RUNS + 5 {
        let run = start_now(&db, a.id, i).unwrap().unwrap().1;
        finish(&db, run.id, RunStatus::Done, None, None).unwrap();
    }
    let kept = runs(&db, a.id).unwrap();
    assert_eq!(
        (kept.len() as i64, kept[0].due_at),
        (KEPT_RUNS, KEPT_RUNS + 4)
    );
}
