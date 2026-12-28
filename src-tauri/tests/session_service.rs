//! SessionService against the fake CLI: history, resume, "always allow"
//! rules, usage, stale resumes and independence between sessions.

mod common;

use nexum_lib::adapters::claude::ClaudeAdapter;
use nexum_lib::adapters::{AgentAdapter, ClientKind};
use nexum_lib::events::{AgentEvent, PermissionDecision, PlanAnswer};
use nexum_lib::projects::repos::RepoPick;
use nexum_lib::sessions::fork::Fork;
use nexum_lib::sessions::service::{
    CreationProgress, CreationStep, EventSink, SessionService, Writer,
};
use nexum_lib::sessions::{self, NewSession, Session, messages, rules};
use nexum_lib::storage::Db;
use nexum_lib::tasks::{TaskKind, TaskState};
use nexum_lib::{accounts, projects, usage};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// One service with one project, account and session, driving `fake_cli`.
struct Env {
    _dir: tempfile::TempDir,
    db: Arc<Db>,
    svc: SessionService,
    argv: PathBuf,
    stdin: PathBuf,
}

/// `fixtures` are the per-spawn fixture names (or `hang`).
fn env(fixtures: &[&str]) -> Env {
    env_with(fixtures, &[])
}

/// Like [`env`], with extra environment for the fake CLI.
fn env_with(fixtures: &[&str], more: &[(&str, &str)]) -> Env {
    let dir = tempfile::tempdir().unwrap();
    let db = Arc::new(Db::open(&dir.path().join("n.db"), &[7; 32]).unwrap());
    let argv = dir.path().join("argv.log");
    let stdin = dir.path().join("stdin.log");
    let list: Vec<String> = fixtures
        .iter()
        .map(|f| match f.strip_prefix('@') {
            // `@name`: a fixture the test writes into its own temp folder.
            Some(own) => dir.path().join(own).display().to_string(),
            None if *f == "hang" => "hang".into(),
            None => common::claude_fixture(f).display().to_string(),
        })
        .collect();
    let extra: Vec<(OsString, OsString)> = [
        ("FAKE_CLI_FIXTURE".into(), list.join(";").into()),
        ("FAKE_CLI_COUNTER".into(), dir.path().join("count").into()),
        ("FAKE_CLI_ARGV_LOG".into(), argv.clone().into()),
        ("FAKE_CLI_STDIN_LOG".into(), stdin.clone().into()),
    ]
    .into_iter()
    .chain(
        more.iter()
            .map(|(k, v)| (OsString::from(k), OsString::from(v))),
    )
    .collect();
    let factory = Arc::new(move |_client: ClientKind| {
        Ok(Box::new(ClaudeAdapter {
            cli_override: Some(common::fake_cli()),
            extra_env: extra.clone(),
        }) as Box<dyn AgentAdapter>)
    });
    let svc = SessionService::new(db.clone(), factory);
    Env {
        _dir: dir,
        db,
        svc,
        argv,
        stdin,
    }
}

impl Env {
    /// A new session on a new project folder with a default-login account.
    fn session(&self) -> Session {
        let folder = self._dir.path().join(uuid::Uuid::now_v7().to_string());
        std::fs::create_dir_all(&folder).unwrap();
        let p = projects::add(&self.db, &folder).unwrap();
        let a = accounts::create(&self.db, ClientKind::Claude, "Work", "#fff", None).unwrap();
        sessions::create(
            &self.db,
            NewSession {
                repos: Vec::new(),
                project_id: p.id,
                account_id: a.id,
                client: ClientKind::Claude,
                title: "t".into(),
                model: None,
                worktree_path: None,
                branch: None,
                base: None,
                link: None,
                nest_parent_id: None,
                effort: None,
                permission_mode: None,
                use_worktree: false,
                host: None,
                parent_session_id: None,
            },
        )
        .unwrap()
    }
}

/// A sink collecting every event it receives.
fn collector() -> (EventSink, Arc<Mutex<Vec<AgentEvent>>>) {
    let got = Arc::new(Mutex::new(Vec::new()));
    let g = got.clone();
    (
        Arc::new(move |e: &AgentEvent| g.lock().unwrap().push(e.clone())),
        got,
    )
}

/// Waits up to `secs` for `pred` to hold on the collected events.
async fn wait_for(
    got: &Arc<Mutex<Vec<AgentEvent>>>,
    secs: u64,
    pred: impl Fn(&[AgentEvent]) -> bool,
) -> bool {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(secs);
    while tokio::time::Instant::now() < deadline {
        if pred(&got.lock().unwrap()) {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    false
}

fn turn_ended(n: usize) -> impl Fn(&[AgentEvent]) -> bool {
    move |es| {
        es.iter()
            .filter(|e| matches!(e, AgentEvent::TurnEnd { .. }))
            .count()
            >= n
    }
}

fn kinds(db: &Db, s: &Session) -> Vec<String> {
    messages::list(db, s.id)
        .unwrap()
        .into_iter()
        .map(|m| {
            serde_json::to_value(&m.event).unwrap()["type"]
                .as_str()
                .unwrap()
                .to_string()
        })
        .collect()
}

#[tokio::test]
async fn send_spawns_and_persists_events() {
    let e = env(&["multi_turn.jsonl"]);
    let s = e.session();
    let (sink, got) = collector();
    e.svc.send(s.id, "hi", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await, "no TurnEnd");
    let k = kinds(&e.db, &s);
    assert_eq!(k.first().map(String::as_str), Some("user_message"));
    assert!(
        k.contains(&"session_started".into()) && k.contains(&"turn_end".into()),
        "{k:?}"
    );
    assert_eq!(
        k.iter().filter(|x| *x == "text_delta").count(),
        1,
        "deltas combined: {k:?}"
    );
    // The stored text is everything the sink streamed.
    let streamed: String = got
        .lock()
        .unwrap()
        .iter()
        .filter_map(|e| {
            if let AgentEvent::TextDelta { text } = e {
                Some(text.clone())
            } else {
                None
            }
        })
        .collect();
    let stored = messages::list(&e.db, s.id)
        .unwrap()
        .into_iter()
        .find_map(|m| match m.event {
            AgentEvent::TextDelta { text } => Some(text),
            _ => None,
        });
    assert_eq!(stored, Some(streamed));
    let after = sessions::get(&e.db, s.id).unwrap().unwrap();
    assert_eq!(
        after.cli_session_id.as_deref(),
        Some("a3f1a58a-747b-4804-a9f4-5fd38450585f")
    );
    assert_eq!(after.status, sessions::SessionStatus::Idle);
}

#[tokio::test]
async fn send_after_exit_resumes() {
    let e = env(&["multi_turn.jsonl", "resume.jsonl"]);
    let s = e.session();
    let (sink, got) = collector();
    e.svc.send(s.id, "hi", sink.clone()).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await);
    e.svc.stop(s.id).await.unwrap();
    assert_eq!(
        sessions::get(&e.db, s.id).unwrap().unwrap().status,
        sessions::SessionStatus::Stopped
    );
    e.svc.send(s.id, "continue", sink).await.unwrap();
    assert!(
        wait_for(&got, 10, turn_ended(2)).await,
        "resumed turn did not end"
    );
    let argv = std::fs::read_to_string(&e.argv).unwrap();
    let lines: Vec<&str> = argv.lines().collect();
    assert_eq!(lines.len(), 2, "{argv}");
    assert!(!lines[0].contains("--resume"));
    assert!(
        lines[1].contains("--resume a3f1a58a-747b-4804-a9f4-5fd38450585f"),
        "{argv}"
    );
}

#[tokio::test]
async fn always_allow_rule_auto_answers() {
    let e = env(&["@perm.jsonl"]);
    let s = e.session();
    // The recording writes /PROJECT/perm.txt: point it inside this project.
    let folder = projects::get(&e.db, s.project_id)
        .unwrap()
        .unwrap()
        .path
        .unwrap();
    let inside = serde_json::to_string(&folder.join("perm.txt")).unwrap();
    let fixture = std::fs::read_to_string(common::claude_fixture("perm_allow.jsonl")).unwrap();
    std::fs::write(
        e._dir.path().join("perm.jsonl"),
        fixture.replace("\"/PROJECT/perm.txt\"", &inside),
    )
    .unwrap();
    rules::add(&e.db, s.project_id, ClientKind::Claude, "Write", "*").unwrap();
    let (sink, got) = collector();
    e.svc.send(s.id, "write perm.txt", sink).await.unwrap();
    assert!(
        wait_for(&got, 10, turn_ended(1)).await,
        "{:?}",
        got.lock().unwrap()
    );
    let events = got.lock().unwrap().clone();
    // Live events match what is stored: the request, then its automatic answer.
    let request = events
        .iter()
        .position(|e| matches!(e, AgentEvent::PermissionRequest { .. }));
    let answer = events.iter().position(|e| {
        matches!(
            e,
            AgentEvent::PermissionAnswered {
                automatic: true,
                ..
            }
        )
    });
    assert!(
        matches!((request, answer), (Some(r), Some(a)) if r < a),
        "{events:?}"
    );
    let sent = std::fs::read_to_string(&e.stdin).unwrap();
    assert!(
        sent.contains("control_response") && sent.contains("\"allow\""),
        "{sent}"
    );
}

#[tokio::test]
async fn usage_is_recorded() {
    let e = env(&["multi_turn.jsonl"]);
    let s = e.session();
    let (sink, got) = collector();
    e.svc.send(s.id, "hi", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await);
    assert!(usage::latest(&e.db, s.account_id).unwrap().is_some());
}

#[tokio::test]
async fn stale_resume_starts_fresh() {
    let e = env(&["resume_missing.jsonl", "multi_turn.jsonl"]);
    let s = e.session();
    sessions::set_cli_session_id(&e.db, s.id, Some("0199a0e2-0000-7000-8000-000000000000"))
        .unwrap();
    let (sink, got) = collector();
    e.svc.send(s.id, "hi", sink).await.unwrap();
    assert!(
        wait_for(&got, 10, |es| es.iter().any(|e| matches!(
            e,
            AgentEvent::TurnEnd {
                is_error: false,
                ..
            }
        )))
        .await
    );
    let after = sessions::get(&e.db, s.id).unwrap().unwrap();
    assert_eq!(
        after.cli_session_id.as_deref(),
        Some("a3f1a58a-747b-4804-a9f4-5fd38450585f")
    );
    let stored = messages::list(&e.db, s.id).unwrap();
    assert!(stored.iter().any(|m| matches!(&m.event, AgentEvent::Error { message } if message.contains("No conversation found"))));
    let argv = std::fs::read_to_string(&e.argv).unwrap();
    let lines: Vec<&str> = argv.lines().collect();
    assert!(lines[0].contains("--resume 0199a0e2"), "{argv}");
    assert!(!lines[1].contains("--resume"), "{argv}");
}

#[tokio::test]
async fn sessions_do_not_block_each_other() {
    let e = env(&["hang", "multi_turn.jsonl"]);
    let (a, b) = (e.session(), e.session());
    let (sink_a, _) = collector();
    e.svc.send(a.id, "hang", sink_a).await.unwrap();
    // The fake CLIs pick their script by start order: let A start first.
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    while std::fs::read_to_string(&e.argv)
        .map(|l| l.lines().count())
        .unwrap_or(0)
        < 1
    {
        assert!(std::time::Instant::now() < deadline, "A never started");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let (sink_b, got_b) = collector();
    tokio::time::timeout(Duration::from_secs(5), e.svc.send(b.id, "hi", sink_b))
        .await
        .expect("send B blocked")
        .unwrap();
    assert!(wait_for(&got_b, 5, turn_ended(1)).await, "B never finished");
    e.svc.shutdown_all().await;
}

#[tokio::test]
async fn shutdown_all_stops_every_session() {
    let e = env(&["hang", "hang"]);
    let (a, b) = (e.session(), e.session());
    for s in [&a, &b] {
        let (sink, _) = collector();
        e.svc.send(s.id, "hang", sink).await.unwrap();
    }
    tokio::time::timeout(Duration::from_secs(10), e.svc.shutdown_all())
        .await
        .expect("shutdown_all hung");
    for s in [&a, &b] {
        // Still marked as working, so the next start knows they were cut off.
        assert_eq!(status(&e, s), sessions::SessionStatus::Running);
    }
}

#[tokio::test]
async fn a_chat_that_was_not_working_is_not_cut_off_by_the_quit() {
    let e = env(&["tool_use.jsonl"]);
    let s = e.session();
    let (sink, got) = collector();
    e.svc.send(s.id, "hi", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await);
    e.svc.shutdown_all().await;
    assert_eq!(status(&e, &s), sessions::SessionStatus::Stopped);
}

#[tokio::test]
async fn a_message_that_never_reached_a_conversation_goes_along_with_the_next_one() {
    let e = env(&["tool_use.jsonl"]);
    let s = e.session();
    let lost = AgentEvent::UserMessage {
        text: "Fix the rail".into(),
        attachments: vec![],
        from: None,
    };
    messages::append(&e.db, s.id, "user", &lost).unwrap();
    let (sink, got) = collector();
    e.svc.send(s.id, "go on", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await);
    e.svc.shutdown_all().await;
    let stdin = std::fs::read_to_string(&e.stdin).unwrap();
    assert!(stdin.contains("User: Fix the rail"), "{stdin}");
}

/// The chat's stored state.
fn status(e: &Env, s: &Session) -> sessions::SessionStatus {
    sessions::get(&e.db, s.id).unwrap().unwrap().status
}

#[tokio::test]
async fn a_message_that_joined_the_running_turn_does_not_leave_the_chat_running() {
    let e = env(&["@joined.jsonl"]);
    // `replay` stops after a line with a compact result: nothing real ends the first message.
    let nothing = r#"{"type":"status","x":{"type":"result"}}"#;
    let result = r#"{"type": "result", "subtype": "success", "is_error": false}"#;
    let idle = r#"{"type":"system","subtype":"session_state_changed","state":"idle"}"#;
    std::fs::write(
        e._dir.path().join("joined.jsonl"),
        [nothing, result, idle].join("\n"),
    )
    .unwrap();
    let s = e.session();
    let (sink, got) = collector();
    e.svc.send(s.id, "one", sink.clone()).await.unwrap();
    e.svc.send(s.id, "two", sink).await.unwrap();
    let ended = |es: &[AgentEvent]| es.contains(&AgentEvent::Idle);
    assert!(wait_for(&got, 10, ended).await, "{:?}", got.lock().unwrap());
    assert_eq!(status(&e, &s), sessions::SessionStatus::Idle);
}

#[tokio::test]
async fn follow_ups_go_as_one_message_and_leave_the_queue() {
    let e = env(&["multi_turn.jsonl"]);
    let s = e.session();
    let a = sessions::followups::add(&e.db, s.id, "write tests", vec![]).unwrap();
    let b = sessions::followups::add(&e.db, s.id, "then the docs", vec![]).unwrap();
    let (sink, got) = collector();
    e.svc
        .send_follow_ups(s.id, &[a.id, b.id], sink)
        .await
        .unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await);
    let sent = std::fs::read_to_string(&e.stdin).unwrap();
    assert!(sent.contains(r"write tests\n\nthen the docs"), "{sent}");
    assert!(sessions::followups::list(&e.db).unwrap().is_empty());
}

#[tokio::test]
async fn a_failed_follow_up_stays_in_the_queue() {
    let e = env(&["multi_turn.jsonl"]);
    let s = e.session();
    let a = sessions::followups::add(&e.db, s.id, "later", vec![]).unwrap();
    // The CLI view owns the chat: it takes no message.
    e.svc.open_cli(s.id, None).await.unwrap();
    let (sink, _) = collector();
    assert!(e.svc.send_follow_ups(s.id, &[a.id], sink).await.is_err());
    assert_eq!(sessions::followups::list(&e.db).unwrap().len(), 1);
}

/// One streamed word of Claude's reply.
fn word(text: &str) -> String {
    serde_json::json!({"type": "stream_event", "parent_tool_use_id": null, "event":
        {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": text}}})
    .to_string()
}

#[tokio::test]
async fn thinking_is_stored_as_one_row_before_the_answer() {
    let e = env(&["@think.jsonl"]);
    let thought = |t: &str| {
        serde_json::json!({"type": "stream_event", "parent_tool_use_id": null, "event":
            {"type": "content_block_delta", "delta": {"type": "thinking_delta", "thinking": t}}})
        .to_string()
    };
    let end = r#"{"type":"result","subtype":"success","is_error":false}"#.to_string();
    let lines = [thought("I "), thought("see."), word("Done"), end].join("\n");
    std::fs::write(e._dir.path().join("think.jsonl"), lines).unwrap();
    let s = e.session();
    let (sink, got) = collector();
    e.svc.send(s.id, "hi", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await, "no TurnEnd");
    let stored: Vec<AgentEvent> = messages::list(&e.db, s.id)
        .unwrap()
        .into_iter()
        .map(|m| m.event)
        .filter(|e| {
            matches!(
                e,
                AgentEvent::Thinking { .. } | AgentEvent::TextDelta { .. }
            )
        })
        .collect();
    assert_eq!(
        stored,
        [
            AgentEvent::Thinking {
                text: "I see.".into()
            },
            AgentEvent::TextDelta {
                text: "Done".into()
            }
        ]
    );
}

/// Claude saying where the message just sent is.
fn lifecycle(state: &str) -> String {
    format!(r#"{{"type":"command_lifecycle","command_uuid":"$UUID","state":"{state}"}}"#)
}

/// Sends "one", then "two" into its turn, and stops once Claude said "second". Returns what waits
/// in the queue and what the chat was told about unread messages.
async fn stopped_after_steering(
    first: &[String],
    second: &[String],
) -> (Vec<sessions::followups::FollowUp>, Vec<AgentEvent>) {
    let e = env(&["@steer.jsonl"]);
    let lines = [first, &["---".into()], second].concat().join("\n");
    std::fs::write(e._dir.path().join("steer.jsonl"), lines).unwrap();
    let s = e.session();
    let said = |w: &'static str| {
        move |es: &[AgentEvent]| {
            es.iter()
                .any(|e| matches!(e, AgentEvent::TextDelta { text } if text == w))
        }
    };
    let (sink, got) = collector();
    e.svc.send(s.id, "one", sink.clone()).await.unwrap();
    assert!(wait_for(&got, 10, said("first")).await);
    e.svc.send(s.id, "two", sink).await.unwrap();
    assert!(wait_for(&got, 10, said("second")).await);
    e.svc.stop(s.id).await.unwrap();
    let told = messages::list(&e.db, s.id)
        .unwrap()
        .into_iter()
        .map(|m| m.event)
        .filter(|e| matches!(e, AgentEvent::NotRead { .. }))
        .collect();
    (sessions::followups::list(&e.db).unwrap(), told)
}

#[tokio::test]
async fn a_message_claude_had_not_read_at_stop_goes_back_to_the_queue() {
    let (queue, told) = stopped_after_steering(
        &[lifecycle("queued"), lifecycle("started"), word("first")],
        &[lifecycle("queued"), word("second")],
    )
    .await;
    assert_eq!(queue.len(), 1);
    assert_eq!((queue[0].text.as_str(), queue[0].paused), ("two", true));
    assert_eq!(
        told,
        [AgentEvent::NotRead {
            count: 1,
            queued: true
        }]
    );
}

#[tokio::test]
async fn a_message_claude_had_read_at_stop_stays_in_the_chat() {
    let (queue, told) = stopped_after_steering(
        &[lifecycle("queued"), lifecycle("started"), word("first")],
        &[lifecycle("queued"), lifecycle("started"), word("second")],
    )
    .await;
    assert_eq!((queue, told), (vec![], vec![]));
}

#[tokio::test]
async fn an_agent_that_does_not_say_what_it_read_leaves_a_maybe() {
    let (queue, told) = stopped_after_steering(&[word("first")], &[word("second")]).await;
    assert_eq!(queue, []);
    assert_eq!(
        told,
        [AgentEvent::NotRead {
            count: 1,
            queued: false
        }]
    );
}

#[tokio::test]
async fn stop_then_send_keeps_the_new_turn() {
    // The resumed run answers late, so the stopped process's exit is handled
    // while the new turn is starting.
    let e = env_with(
        &["multi_turn.jsonl", "resume.jsonl", "multi_turn.jsonl"],
        &[("FAKE_CLI_START_DELAY_MS", "300")],
    );
    let s = e.session();
    let (sink, got) = collector();
    e.svc.send(s.id, "hi", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await);
    e.svc.stop(s.id).await.unwrap();
    let (sink2, got2) = collector();
    e.svc.send(s.id, "continue", sink2.clone()).await.unwrap();
    assert!(
        wait_for(&got2, 10, turn_ended(1)).await,
        "new turn never ended"
    );
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(
        !got2
            .lock()
            .unwrap()
            .iter()
            .any(|e| matches!(e, AgentEvent::Exited { .. })),
        "old exit leaked into the new turn"
    );
    assert_eq!(
        sessions::get(&e.db, s.id).unwrap().unwrap().status,
        sessions::SessionStatus::Idle
    );
    // The new process is still the session's: another message reuses it.
    e.svc.send(s.id, "more", sink2).await.unwrap();
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(
        std::fs::read_to_string(&e.argv).unwrap().lines().count(),
        2,
        "a third process was started"
    );
}

#[tokio::test]
async fn streamed_text_is_stored_without_a_turn_end() {
    // The CLI streams part of a reply and then goes quiet (Nexum could be
    // killed now): the text must already be in the history.
    let e = env(&["partial_reply.jsonl"]);
    let s = e.session();
    let (sink, got) = collector();
    e.svc.send(s.id, "hi", sink).await.unwrap();
    assert!(
        wait_for(&got, 5, |es| es
            .iter()
            .any(|e| matches!(e, AgentEvent::TextDelta { .. })))
        .await
    );
    let deadline = std::time::Instant::now() + Duration::from_secs(3);
    loop {
        let stored = messages::list(&e.db, s.id).unwrap();
        if stored
            .iter()
            .any(|m| matches!(m.event, AgentEvent::TextDelta { .. }))
        {
            break;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "streamed text never stored"
        );
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    e.svc.shutdown_all().await;
}

#[tokio::test]
async fn always_allow_rule_skips_files_outside_the_project() {
    // The recording writes /PROJECT/perm.txt, which is outside this project.
    let e = env(&["perm_allow.jsonl"]);
    let s = e.session();
    rules::add(&e.db, s.project_id, ClientKind::Claude, "Write", "*").unwrap();
    let (sink, got) = collector();
    e.svc.send(s.id, "write perm.txt", sink).await.unwrap();
    assert!(
        wait_for(&got, 10, |es| es
            .iter()
            .any(|e| matches!(e, AgentEvent::PermissionRequest { .. })))
        .await,
        "an outside write must still ask"
    );
    e.svc.shutdown_all().await;
}

#[tokio::test]
async fn set_options_restarts_with_new_flags() {
    let e = env(&["multi_turn.jsonl", "resume.jsonl"]);
    let s = e.session();
    let (sink, got) = collector();
    e.svc.send(s.id, "hi", sink.clone()).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await);
    e.svc
        .set_options(s.id, None, Some("low".into()), None)
        .await
        .unwrap();
    e.svc.send(s.id, "continue", sink).await.unwrap();
    assert!(
        wait_for(&got, 10, turn_ended(2)).await,
        "second turn did not end"
    );
    let argv = std::fs::read_to_string(&e.argv).unwrap();
    let lines: Vec<&str> = argv.lines().collect();
    assert_eq!(lines.len(), 2, "the live process was not restarted: {argv}");
    assert!(lines[0].contains("--effort medium"), "{argv}");
    assert!(lines[1].contains("--effort low"), "{argv}");
    assert!(lines[1].contains("--resume"), "{argv}");
}

#[tokio::test]
async fn stop_tells_the_ui_the_cli_exited() {
    let e = env(&["multi_turn.jsonl"]);
    let s = e.session();
    let (sink, got) = collector();
    e.svc.send(s.id, "hi", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await);
    e.svc.stop(s.id).await.unwrap();
    // Without Exited the live chat keeps open permission cards clickable.
    assert!(
        wait_for(&got, 10, |es| es
            .iter()
            .any(|e| matches!(e, AgentEvent::Exited { .. })))
        .await,
        "{:?}",
        got.lock().unwrap()
    );
}

#[tokio::test]
async fn open_cli_stops_chat_and_records_id() {
    let e = env(&["multi_turn.jsonl"]);
    let s = e.session();
    let (sink, got) = collector();
    e.svc.send(s.id, "hi", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await);
    let launch = e.svc.open_cli(s.id, None).await.unwrap();
    let after = sessions::get(&e.db, s.id).unwrap().unwrap();
    assert_eq!(after.mode, sessions::SessionMode::Cli);
    assert_eq!(
        after.status,
        sessions::SessionStatus::Stopped,
        "chat process not stopped"
    );
    let id = after.cli_session_id.expect("cli id kept");
    let args: Vec<String> = launch
        .spec
        .args
        .iter()
        .map(|a| a.to_string_lossy().into_owned())
        .collect();
    assert_eq!(&args[..2], ["--resume", id.as_str()]);
    assert!(
        kinds(&e.db, &s).iter().any(|k| k == "cli_view"),
        "{:?}",
        kinds(&e.db, &s)
    );
}

#[tokio::test]
async fn open_cli_on_a_new_session_records_a_session_id() {
    let e = env(&[]);
    let s = e.session();
    let launch = e.svc.open_cli(s.id, None).await.unwrap();
    let id = sessions::get(&e.db, s.id)
        .unwrap()
        .unwrap()
        .cli_session_id
        .expect("id recorded");
    let args: Vec<String> = launch
        .spec
        .args
        .iter()
        .map(|a| a.to_string_lossy().into_owned())
        .collect();
    assert_eq!(&args[..2], ["--session-id", id.as_str()]);
    assert!(uuid::Uuid::parse_str(&id).is_ok());
}

#[tokio::test]
async fn chat_send_is_refused_while_cli_view_is_open() {
    let e = env(&["resume.jsonl"]);
    let s = e.session();
    e.svc.open_cli(s.id, None).await.unwrap();
    let (sink, got) = collector();
    let err = e.svc.send(s.id, "hi", sink.clone()).await.unwrap_err();
    assert_eq!(err.code(), "session.in_cli_view");
    e.svc.close_cli(s.id, None, e._dir.path()).await.unwrap();
    assert_eq!(
        sessions::get(&e.db, s.id).unwrap().unwrap().mode,
        sessions::SessionMode::Chat
    );
    e.svc.send(s.id, "hi", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await);
    let argv = std::fs::read_to_string(&e.argv).unwrap();
    assert!(argv.contains("--resume"), "{argv}");
}

#[tokio::test]
async fn what_was_said_in_the_terminal_joins_the_chat_once() {
    let e = env(&["resume.jsonl"]);
    let s = e.session();
    let home = e._dir.path();
    let config = home.join("claude-config");
    e.db.with(|c| {
        c.execute(
            "UPDATE accounts SET config_dir = ?1",
            [config.to_str().unwrap()],
        )
    })
    .unwrap();
    e.svc.open_cli(s.id, None).await.unwrap();
    let id = sessions::get(&e.db, s.id).unwrap().unwrap().cli_session_id;
    let file = config
        .join("projects/-demo")
        .join(format!("{}.jsonl", id.unwrap()));
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    let said = chrono::Utc::now() + chrono::Duration::seconds(5);
    let line = |kind: &str, uuid: &str, parent: &str, text: &str| {
        serde_json::json!({
            "type": kind, "uuid": uuid, "parentUuid": parent, "timestamp": said.to_rfc3339(),
            "message": { "content": [{ "type": "text", "text": text }] }
        })
        .to_string()
    };
    let text = [
        line("user", "a", "", "Test it too"),
        line("assistant", "b", "a", "Done."),
    ];
    std::fs::write(&file, text.join("\n")).unwrap();
    // The terminal's own end and the switch back, at the same time.
    let (one, two) = tokio::join!(
        e.svc.close_cli(s.id, None, home),
        e.svc.close_cli(s.id, None, home)
    );
    one.and(two).unwrap();
    let all = messages::list(&e.db, s.id).unwrap();
    let kinds: Vec<_> = kinds(&e.db, &s);
    assert_eq!(
        kinds,
        ["cli_view", "user_message", "text_delta", "cli_closed"]
    );
    assert_eq!(all[1].created_at, said.timestamp_millis());
    assert_eq!(
        all[3].event,
        AgentEvent::CliClosed {
            shown: true,
            remembered: true
        }
    );
}

#[tokio::test]
async fn a_stale_cli_exit_does_not_unlock_a_newer_cli_view() {
    let e = env(&["resume.jsonl"]);
    let s = e.session();
    let first = e.svc.open_cli(s.id, None).await.unwrap();
    let second = e.svc.open_cli(s.id, None).await.unwrap();
    // The first PTY's exit arrives after the second view opened.
    e.svc
        .close_cli(s.id, Some(first.token), e._dir.path())
        .await
        .unwrap();
    let (sink, _got) = collector();
    let err = e.svc.send(s.id, "hi", sink).await.unwrap_err();
    assert_eq!(err.code(), "session.in_cli_view");
    e.svc
        .close_cli(s.id, Some(second.token), e._dir.path())
        .await
        .unwrap();
    assert_eq!(
        sessions::get(&e.db, s.id).unwrap().unwrap().mode,
        sessions::SessionMode::Chat
    );
}

/// Runs git in `dir` for test setup, with a local identity only.
fn git(dir: &std::path::Path, args: &[&str]) {
    let out = std::process::Command::new("git")
        .args(args)
        .current_dir(dir)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
}

impl Env {
    /// A project folder that is a git repository (with one commit unless
    /// `unborn`), an account, and a `NewSession` for them asking for a worktree.
    fn worktree_request(&self, unborn: bool) -> NewSession {
        let folder = self._dir.path().join(uuid::Uuid::now_v7().to_string());
        std::fs::create_dir_all(&folder).unwrap();
        git(&folder, &["init", "-q", "-b", "main"]);
        git(&folder, &["config", "user.name", "Nexum Test"]);
        git(&folder, &["config", "user.email", "test@example.invalid"]);
        git(&folder, &["config", "commit.gpgsign", "false"]);
        if !unborn {
            std::fs::write(folder.join("a.txt"), "a\n").unwrap();
            git(&folder, &["add", "-A"]);
            git(&folder, &["commit", "-q", "-m", "first"]);
        }
        let p = projects::add(&self.db, &folder).unwrap();
        let a = accounts::create(&self.db, ClientKind::Claude, "Work", "#fff", None).unwrap();
        NewSession {
            repos: Vec::new(),
            project_id: p.id,
            account_id: a.id,
            client: ClientKind::Claude,
            title: "Fix the thing".into(),
            model: None,
            worktree_path: None,
            branch: None,
            base: None,
            link: None,
            nest_parent_id: None,
            effort: None,
            permission_mode: None,
            use_worktree: true,
            host: None,
            parent_session_id: None,
        }
    }

    /// Entries in `<data dir>/worktrees` (missing folder = none).
    fn worktree_entries(&self) -> usize {
        std::fs::read_dir(self._dir.path().join("worktrees")).map_or(0, |d| d.count())
    }
}

/// A project folder holding the repositories `api`, `web` and `infra` (on `main`) and a loose
/// `AGENTS.md`, and a request for a chat over the first two.
fn task_request(e: &Env) -> (PathBuf, NewSession) {
    let mut new = e.worktree_request(false);
    let one = projects::get(&e.db, new.project_id)
        .unwrap()
        .unwrap()
        .path
        .unwrap();
    let folder = e._dir.path().join("platform");
    std::fs::create_dir_all(&folder).unwrap();
    for name in ["api", "web", "infra"] {
        git(&folder, &["clone", "-q", one.to_str().unwrap(), name]);
        git(&folder.join(name), &["config", "user.name", "Nexum Test"]);
        git(
            &folder.join(name),
            &["config", "user.email", "test@example.invalid"],
        );
        git(&folder.join(name), &["config", "commit.gpgsign", "false"]);
    }
    std::fs::write(folder.join("AGENTS.md"), "rules").unwrap();
    new.project_id = projects::add(&e.db, &folder).unwrap().id;
    let pick = |name: &str, base: Option<&str>| RepoPick {
        name: name.into(),
        base: base.map(str::to_owned),
    };
    new.repos = vec![pick("web", None), pick("api", None)];
    (folder, new)
}

/// The branches of `repo`, one per line.
fn branches_of(repo: &Path) -> String {
    let out = std::process::Command::new("git")
        .args(["branch", "--format=%(refname:short)"])
        .current_dir(repo)
        .output()
        .unwrap();
    String::from_utf8(out.stdout).unwrap()
}

#[tokio::test]
async fn a_task_folder_has_a_worktree_of_each_picked_repository() {
    let e = env(&["multi_turn.jsonl"]);
    let (folder, mut new) = task_request(&e);
    // The name is taken in one repository, so both get the next free one.
    git(&folder.join("web"), &["branch", "nexum/fix-the-thing"]);
    git(&folder.join("web"), &["checkout", "-q", "-b", "develop"]);
    std::fs::write(folder.join("web/dev.txt"), "d").unwrap();
    git(&folder.join("web"), &["add", "-A"]);
    git(&folder.join("web"), &["commit", "-q", "-m", "dev"]);
    git(&folder.join("web"), &["checkout", "-q", "main"]);
    new.repos[0].base = Some("refs/heads/develop".into());
    let s = e.svc.create(new, e._dir.path()).await.unwrap();
    let path = s.worktree_path.clone().unwrap();
    assert_eq!(s.branch.as_deref(), Some("nexum/fix-the-thing-2"));
    assert!(path.join("api/a.txt").exists() && path.join("web/dev.txt").exists());
    assert!(!path.join("infra").exists());
    assert_eq!(
        std::fs::read_to_string(path.join("AGENTS.md")).unwrap(),
        "rules"
    );
    let stored = sessions::get(&e.db, s.id).unwrap().unwrap();
    assert_eq!(stored.repos, ["api", "web"]);
    // An unmerged commit keeps its branch in that repository only.
    std::fs::write(path.join("api/new.txt"), "n").unwrap();
    git(&path.join("api"), &["add", "-A"]);
    git(&path.join("api"), &["commit", "-q", "-m", "work"]);
    // Its shell history goes with it.
    let data = e
        .svc
        .attachments
        .get_or_init(|| e._dir.path().join("attachments"));
    let shell = nexum_lib::shell_history::env(data.parent().unwrap(), "bash".as_ref(), &path);
    let history = std::path::PathBuf::from(&shell[0].1);
    std::fs::write(&history, "ls").unwrap();
    let kept = e.svc.delete_worktree(s.id, None).await.unwrap();
    assert!(!history.exists());
    assert_eq!(kept.len(), 1);
    assert!(branches_of(&folder.join("api")).contains("nexum/fix-the-thing-2"));
    assert!(!branches_of(&folder.join("web")).contains("nexum/fix-the-thing-2"));
    assert!(!path.exists());
    assert_eq!(
        std::fs::read_to_string(folder.join("AGENTS.md")).unwrap(),
        "rules"
    );
    let stored = sessions::get(&e.db, s.id).unwrap().unwrap();
    assert!(stored.repos.is_empty() && stored.worktree_path.is_none());
}

#[tokio::test]
async fn a_task_folder_that_fails_leaves_nothing_in_any_repository() {
    let e = env(&["multi_turn.jsonl"]);
    let (folder, mut new) = task_request(&e);
    // A repository with no commit has nothing to check out.
    std::fs::create_dir_all(folder.join("empty")).unwrap();
    git(&folder.join("empty"), &["init", "-q"]);
    new.repos.push(RepoPick {
        name: "empty".into(),
        base: None,
    });
    assert!(e.svc.create(new.clone(), e._dir.path()).await.is_err());
    assert_eq!(e.worktree_entries(), 0);
    assert_eq!(branches_of(&folder.join("web")).trim(), "main");
    assert!(sessions::list(&e.db, new.project_id).unwrap().is_empty());
    // Nothing picked: every repository with a commit.
    new.repos = Vec::new();
    let s = e.svc.create(new.clone(), e._dir.path()).await.unwrap();
    assert_eq!(s.repos, ["api", "infra", "web"]);
    // A name that leads outside the project is refused.
    new.repos = vec![RepoPick {
        name: "../platform/api".into(),
        base: None,
    }];
    assert!(e.svc.create(new, e._dir.path()).await.is_err());
}

#[tokio::test]
async fn create_with_worktree_records_path_and_branch() {
    let dir_log = tempfile::tempdir().unwrap();
    let cwd_log = dir_log.path().join("cwd.log");
    let e = env_with(
        &["multi_turn.jsonl"],
        &[("FAKE_CLI_CWD_LOG", cwd_log.to_str().unwrap())],
    );
    let s = e
        .svc
        .create(e.worktree_request(false), e._dir.path())
        .await
        .unwrap();
    let wt = s.worktree_path.clone().expect("worktree path");
    assert!(wt.starts_with(e._dir.path().join("worktrees")), "{wt:?}");
    assert!(wt.join("a.txt").exists());
    assert_eq!(s.branch.as_deref(), Some("nexum/fix-the-thing"));
    assert_eq!(
        sessions::get(&e.db, s.id).unwrap().unwrap().worktree_path,
        Some(wt.clone())
    );
    let (sink, got) = collector();
    e.svc.send(s.id, "hi", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await, "no TurnEnd");
    let cwd = std::fs::read_to_string(&cwd_log).unwrap();
    assert_eq!(
        PathBuf::from(cwd.trim()).canonicalize().unwrap(),
        wt.canonicalize().unwrap()
    );
}

/// An agent that only waits for the next message stops with its worktree.
#[tokio::test]
async fn a_worktree_goes_while_its_agent_is_idle() {
    let e = env_with(&["multi_turn.jsonl"], &[]);
    let s = e
        .svc
        .create(e.worktree_request(false), e._dir.path())
        .await
        .unwrap();
    let (sink, got) = collector();
    e.svc.send(s.id, "hi", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await, "no TurnEnd");
    for _ in 0..100 {
        if sessions::get(&e.db, s.id).unwrap().unwrap().status == sessions::SessionStatus::Idle {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    e.svc.delete_worktree(s.id, None).await.unwrap();
    let stored = sessions::get(&e.db, s.id).unwrap().unwrap();
    assert!(stored.worktree_path.is_none());
    assert_eq!(stored.status, sessions::SessionStatus::Stopped);
    assert_eq!(e.worktree_entries(), 0);
}

/// The project's `.worktreeinclude` is applied to a new session's worktree.
#[tokio::test]
async fn create_with_worktree_copies_the_listed_ignored_files() {
    let e = env_with(&["multi_turn.jsonl"], &[]);
    let new = e.worktree_request(false);
    let folder = projects::get(&e.db, new.project_id)
        .unwrap()
        .and_then(|p| p.path)
        .unwrap();
    std::fs::write(folder.join(".gitignore"), ".env\n").unwrap();
    std::fs::write(folder.join(".worktreeinclude"), ".env\n").unwrap();
    std::fs::write(folder.join(".env"), "KEY=1").unwrap();
    let s = e.svc.create(new, e._dir.path()).await.unwrap();
    let copy = s.worktree_path.unwrap().join(".env");
    assert_eq!(std::fs::read_to_string(copy).unwrap(), "KEY=1");
}

/// Settings' "Shared paths" reach the worktree, and what can't be copied is reported.
#[cfg(unix)]
#[tokio::test]
async fn create_with_worktree_shares_own_paths_and_reports_what_is_left_out() {
    use std::os::unix::fs::PermissionsExt;
    let e = env_with(&["multi_turn.jsonl"], &[]);
    let new = e.worktree_request(false);
    let folder = projects::get(&e.db, new.project_id)
        .unwrap()
        .and_then(|p| p.path)
        .unwrap();
    std::fs::write(folder.join(".gitignore"), ".env\nlocked\n").unwrap();
    std::fs::write(folder.join(".worktreeinclude"), "locked\n").unwrap();
    std::fs::write(folder.join(".env"), "KEY=1").unwrap();
    std::fs::write(folder.join("locked"), "x").unwrap();
    std::fs::set_permissions(folder.join("locked"), PermissionsExt::from_mode(0o000)).unwrap();
    projects::hooks::save_settings(
        &e.db,
        new.project_id,
        &projects::hooks::HookSettings {
            shared_paths: vec![".env".into()],
            ..Default::default()
        },
    )
    .unwrap();
    let (tx, rx) = std::sync::mpsc::channel();
    let tx = std::sync::Mutex::new(tx);
    let told = Box::new(move |paths| tx.lock().unwrap().send(paths).unwrap());
    assert!(e.svc.on_left_out.set(told).is_ok());
    let s = e.svc.create(new, e._dir.path()).await.unwrap();
    let copy = s.worktree_path.unwrap().join(".env");
    assert_eq!(std::fs::read_to_string(copy).unwrap(), "KEY=1");
    assert_eq!(rx.try_recv().unwrap(), ["locked"]);
}

/// "Branch from": the worktree starts at the picked branch under the asked name, or at the
/// project's default, and the chat remembers which.
#[tokio::test]
async fn create_with_worktree_starts_from_the_picked_base() {
    let e = env_with(&["multi_turn.jsonl"], &[]);
    let mut new = e.worktree_request(false);
    let folder = projects::get(&e.db, new.project_id)
        .unwrap()
        .and_then(|p| p.path)
        .unwrap();
    git(&folder, &["checkout", "-q", "-b", "feature"]);
    std::fs::write(folder.join("b.txt"), "b\n").unwrap();
    git(&folder, &["add", "-A"]);
    git(&folder, &["commit", "-q", "-m", "second"]);
    git(&folder, &["checkout", "-q", "main"]);

    new.base = Some("refs/heads/feature".into());
    new.branch = Some("nexum/stacked".into());
    let s = e.svc.create(new.clone(), e._dir.path()).await.unwrap();
    assert!(s.worktree_path.unwrap().join("b.txt").exists());
    assert_eq!(s.branch.as_deref(), Some("nexum/stacked"));
    assert_eq!(s.base.as_deref(), Some("refs/heads/feature"));

    // The name is taken now, and the project's default applies when nothing is picked.
    new.base = None;
    projects::hooks::save_settings(
        &e.db,
        new.project_id,
        &projects::hooks::HookSettings {
            base_ref: Some("refs/heads/feature".into()),
            ..Default::default()
        },
    )
    .unwrap();
    let s = e.svc.create(new.clone(), e._dir.path()).await.unwrap();
    assert!(s.worktree_path.unwrap().join("b.txt").exists());
    assert_eq!(s.branch.as_deref(), Some("nexum/stacked-2"));

    new.base = Some("refs/heads/gone".into());
    let before = e.worktree_entries();
    let failed = e.svc.create(new, e._dir.path()).await.unwrap_err();
    assert_eq!(failed.code(), "git.no_base");
    assert_eq!(e.worktree_entries(), before);
}

/// What a watched creation reported, as `step percent`.
type Reports = Arc<Mutex<Vec<(CreationStep, Option<u8>)>>>;

/// Collects a creation's progress.
fn reports() -> (Reports, impl Fn(CreationProgress) + Send + Sync) {
    let seen = Reports::default();
    let into = seen.clone();
    (seen, move |p: CreationProgress| {
        into.lock().unwrap().push((p.step, p.percent))
    })
}

/// The repository folder a request is for.
fn folder_of(e: &Env, new: &NewSession) -> PathBuf {
    let project = projects::get(&e.db, new.project_id).unwrap().unwrap();
    project.path.unwrap()
}

/// The repository's `nexum/` branches and its worktrees besides the main one.
#[cfg(unix)]
fn left_in_git(folder: &std::path::Path) -> (String, usize) {
    let out = |args: &[&str]| {
        let out = std::process::Command::new("git")
            .args(args)
            .current_dir(folder)
            .output()
            .unwrap();
        String::from_utf8(out.stdout).unwrap()
    };
    let worktrees = out(&["worktree", "list", "--porcelain"]);
    (
        out(&["branch", "--list", "nexum/*"]),
        worktrees.matches("worktree ").count() - 1,
    )
}

/// Writes the repository's post-checkout hook, which `git worktree add` runs.
#[cfg(unix)]
fn checkout_hook(folder: &std::path::Path, script: &str) {
    use std::os::unix::fs::PermissionsExt;
    let hook = folder.join(".git/hooks/post-checkout");
    std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
    std::fs::write(&hook, format!("#!/bin/sh\n{script}\n")).unwrap();
    std::fs::set_permissions(&hook, PermissionsExt::from_mode(0o755)).unwrap();
}

/// Git's checkout percentage reaches the caller, then the files step when there are any.
#[cfg(unix)]
#[tokio::test]
async fn a_watched_creation_reports_its_steps() {
    let e = env(&[]);
    let new = e.worktree_request(false);
    let folder = folder_of(&e, &new);
    std::fs::write(folder.join(".gitignore"), ".env\n").unwrap();
    std::fs::write(folder.join(".worktreeinclude"), ".env\n").unwrap();
    std::fs::write(folder.join(".env"), "KEY=1").unwrap();
    checkout_hook(
        &folder,
        "printf 'Updating files:  42%% (42/100)\\r' >&2; sleep 0.2; printf 'Updating files: 100%% (100/100), done.\\n' >&2",
    );
    let (seen, tell) = reports();
    e.svc
        .create_watched(new, e._dir.path(), "c1", tell)
        .await
        .unwrap();
    assert_eq!(
        *seen.lock().unwrap(),
        [
            (CreationStep::Worktree, Some(42)),
            (CreationStep::Worktree, Some(100)),
            (CreationStep::Files, None),
        ]
    );
}

/// Starts a creation, cancels it once `ready` exists, and returns its error's code.
#[cfg(unix)]
async fn cancelled(e: &Env, new: NewSession, ready: &std::path::Path) -> &'static str {
    let made = e.svc.create_watched(new, e._dir.path(), "c1", |_| {});
    let cancel = async {
        while !ready.exists() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        e.svc.cancel_create("c1");
    };
    let (made, ()) = tokio::time::timeout(Duration::from_secs(20), async {
        tokio::join!(made, cancel)
    })
    .await
    .expect("cancelling did not stop git");
    made.unwrap_err().code()
}

/// Cancel stops git midway, even while it still holds its lock on the new worktree.
#[cfg(unix)]
#[tokio::test]
async fn cancelling_a_creation_leaves_nothing_behind() {
    let e = env(&[]);
    let new = e.worktree_request(false);
    let (folder, project) = (folder_of(&e, &new), new.project_id);
    let ready = e._dir.path().join("ready");
    git(&folder, &["config", "filter.slow.clean", "cat"]);
    let smudge = format!("touch '{}'; sleep 30; cat", ready.display());
    std::fs::write(folder.join(".gitattributes"), "*.txt filter=slow\n").unwrap();
    git(&folder, &["add", "-A"]);
    git(&folder, &["commit", "-q", "-m", "attrs"]);
    git(&folder, &["config", "filter.slow.smudge", &smudge]);
    assert_eq!(cancelled(&e, new, &ready).await, "task.stopped");
    assert!(sessions::list(&e.db, project).unwrap().is_empty());
    assert_eq!(e.worktree_entries(), 0);
    assert_eq!(left_in_git(&folder), (String::new(), 0));
}

/// Two chats with the same first line, started together, get a branch each.
#[tokio::test]
async fn creations_at_the_same_time_get_their_own_branches() {
    let e = env(&[]);
    let new = e.worktree_request(false);
    let (a, b, c) = tokio::join!(
        e.svc.create(new.clone(), e._dir.path()),
        e.svc.create(new.clone(), e._dir.path()),
        e.svc.create(new, e._dir.path()),
    );
    let mut branches = [a, b, c].map(|s| s.unwrap().branch.unwrap());
    branches.sort();
    assert_eq!(
        branches,
        [
            "nexum/fix-the-thing",
            "nexum/fix-the-thing-2",
            "nexum/fix-the-thing-3"
        ]
    );
}

/// Quitting stops a creation instead of leaving its folder half made.
#[cfg(unix)]
#[tokio::test]
async fn quitting_clears_away_an_unfinished_worktree() {
    let e = env(&[]);
    let new = e.worktree_request(false);
    let folder = folder_of(&e, &new);
    let ready = e._dir.path().join("ready");
    checkout_hook(&folder, &format!("touch '{}'; sleep 30", ready.display()));
    let made = e.svc.create_watched(new, e._dir.path(), "c1", |_| {});
    let quit = async {
        while !ready.exists() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        e.svc.shutdown_all().await;
        assert_eq!(e.worktree_entries(), 0);
    };
    let (made, ()) = tokio::join!(made, quit);
    assert!(made.is_err());
    assert_eq!(left_in_git(&folder), (String::new(), 0));
}

#[tokio::test]
async fn failed_worktree_creates_no_session() {
    let e = env(&[]);
    let req = e.worktree_request(true);
    let project = req.project_id;
    let err = e.svc.create(req, e._dir.path()).await.unwrap_err();
    assert_eq!(err.code(), "git.failed");
    assert!(sessions::list(&e.db, project).unwrap().is_empty());
    assert_eq!(e.worktree_entries(), 0);
}

#[tokio::test]
async fn delete_worktree_refuses_busy_session() {
    let e = env(&["hang"]);
    let s = e
        .svc
        .create(e.worktree_request(false), e._dir.path())
        .await
        .unwrap();
    let wt = s.worktree_path.clone().unwrap();
    let (sink, _got) = collector();
    e.svc.send(s.id, "hang", sink).await.unwrap();
    assert_eq!(
        e.svc.delete_worktree(s.id, None).await.unwrap_err().code(),
        "session.busy"
    );
    assert!(wt.exists());
    e.svc.stop(s.id).await.unwrap();
    e.svc.open_cli(s.id, None).await.unwrap();
    assert_eq!(
        e.svc.delete_worktree(s.id, None).await.unwrap_err().code(),
        "session.busy"
    );
    assert!(wt.exists());
}

#[cfg(unix)]
#[tokio::test]
async fn a_failing_archive_script_keeps_the_worktree() {
    let e = env(&[]);
    let s = e
        .svc
        .create(e.worktree_request(false), e._dir.path())
        .await
        .unwrap();
    let wt = s.worktree_path.clone().unwrap();
    let err = e
        .svc
        .delete_worktree(s.id, Some("echo cannot stop db\nexit 2"))
        .await
        .unwrap_err();
    assert_eq!(err.code(), "hooks.archive_failed");
    assert!(err.to_string().contains("cannot stop db"), "{err}");
    assert!(wt.exists());
    // A passing script runs in the worktree, then the worktree goes.
    let marker = e._dir.path().join("archived");
    let script = format!("touch '{}'", marker.display());
    e.svc.delete_worktree(s.id, Some(&script)).await.unwrap();
    assert!(marker.exists());
    assert!(!wt.exists());
}

#[tokio::test]
async fn delete_worktree_keeps_a_branch_with_unmerged_commits() {
    let e = env(&["multi_turn.jsonl"]);
    let s = e
        .svc
        .create(e.worktree_request(false), e._dir.path())
        .await
        .unwrap();
    let wt = s.worktree_path.clone().unwrap();
    std::fs::write(wt.join("b.txt"), "b").unwrap();
    git(&wt, &["add", "-A"]);
    git(&wt, &["commit", "-q", "-m", "work"]);
    let kept = e.svc.delete(s.id, true, None).await.unwrap();
    assert!(!wt.exists());
    assert_eq!(kept.len(), 1);
    assert_eq!(
        (
            kept[0].name.as_str(),
            kept[0].commits,
            kept[0].base.as_str()
        ),
        ("nexum/fix-the-thing", 1, "main")
    );
}

/// Asked before chats are deleted with their worktrees: which would lose work.
#[tokio::test]
async fn deleting_chats_tells_which_work_would_be_lost() {
    let e = env(&[]);
    let data = e._dir.path();
    e.svc.attachments.set(data.join("attachments")).unwrap();
    let request = e.worktree_request(false);
    let mut made = Vec::new();
    for _ in 0..4 {
        made.push(e.svc.create(request.clone(), data).await.unwrap());
    }
    let ids: Vec<_> = made.iter().map(|s| s.id).collect();
    let folder = |i: usize| made[i].worktree_path.clone().unwrap();
    let losing = async |ids: &[uuid::Uuid]| {
        nexum_lib::cleanup::losing(&e.svc, &e.db, ids)
            .await
            .unwrap()
    };
    assert_eq!(losing(&ids).await, []);
    // One with a new file, one with commits its branch keeps, one that is part of another
    // repository now that its `.git` file is gone.
    std::fs::write(folder(1).join("new.txt"), "n").unwrap();
    std::fs::write(folder(2).join("b.txt"), "b").unwrap();
    git(&folder(2), &["add", "-A"]);
    git(&folder(2), &["commit", "-q", "-m", "work"]);
    git(data, &["init", "-q"]);
    std::fs::write(data.join(".gitignore"), "*\n").unwrap();
    std::fs::remove_file(folder(3).join(".git")).unwrap();
    assert_eq!(losing(&ids).await, [(ids[1], Some(1)), (ids[3], None)]);
    // Another chat in the folder keeps it.
    let mut sharing = request.clone();
    sharing.use_worktree = false;
    sharing.worktree_path = made[1].worktree_path.clone();
    let other = e.svc.create(sharing, data).await.unwrap();
    assert_eq!(losing(&ids[1..2]).await, []);
    assert_eq!(losing(&[ids[1], other.id]).await, [(ids[1], Some(1))]);
}

/// Git forgets a worktree before it deletes its files, so a removal that stopped halfway (or a
/// `.git` file that is gone) is finished without it.
#[tokio::test]
async fn a_removal_git_can_no_longer_finish_is_finished() {
    for half in [true, false] {
        let e = env(&[]);
        let data = e._dir.path();
        e.svc.attachments.set(data.join("attachments")).unwrap();
        let s = e.svc.create(e.worktree_request(false), data).await.unwrap();
        let wt = s.worktree_path.clone().unwrap();
        // As in a home folder kept in git: the folder looks like part of that repository.
        git(data, &["init", "-q"]);
        std::fs::write(wt.join("left"), "l").unwrap();
        std::fs::remove_file(wt.join(".git")).unwrap();
        if half {
            let repo = projects::list(&e.db).unwrap()[0].path.clone().unwrap();
            git(&repo, &["worktree", "prune"]);
        }
        e.svc.delete_worktree(s.id, None).await.unwrap();
        assert!(!wt.exists());
        assert!(wt.parent().unwrap().exists());
        let after = sessions::get(&e.db, s.id).unwrap().unwrap();
        assert_eq!(after.worktree_path, None);
    }
}

/// Only a folder the app made is deleted without git.
#[tokio::test]
async fn a_folder_elsewhere_is_never_deleted_without_git() {
    let e = env(&[]);
    let s = e
        .svc
        .create(e.worktree_request(false), e._dir.path())
        .await
        .unwrap();
    let elsewhere = e._dir.path().join("other-data/attachments");
    e.svc.attachments.set(elsewhere).unwrap();
    let wt = s.worktree_path.clone().unwrap();
    std::fs::remove_file(wt.join(".git")).unwrap();
    assert!(e.svc.delete_worktree(s.id, None).await.is_err());
    assert!(wt.join("a.txt").exists());
}

#[tokio::test]
async fn delete_worktree_clears_session_fields() {
    let e = env(&["multi_turn.jsonl"]);
    let s = e
        .svc
        .create(e.worktree_request(false), e._dir.path())
        .await
        .unwrap();
    let wt = s.worktree_path.clone().unwrap();
    let (sink, got) = collector();
    e.svc.send(s.id, "hi", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await, "no TurnEnd");
    e.svc.stop(s.id).await.unwrap();
    e.svc.delete_worktree(s.id, None).await.unwrap();
    let after = sessions::get(&e.db, s.id).unwrap().unwrap();
    assert_eq!(
        (after.worktree_path, after.branch, after.cli_session_id),
        (None, None, None)
    );
    assert!(!wt.exists());
}

#[tokio::test]
async fn write_commit_message_returns_cli_text() {
    let e = env(&["commit_message.txt"]);
    let s = e
        .svc
        .create(e.worktree_request(false), e._dir.path())
        .await
        .unwrap();
    std::fs::write(s.worktree_path.as_ref().unwrap().join("a.txt"), "changed\n").unwrap();
    let msg = e.svc.write_commit_message(s.id, None).await.unwrap();
    assert_eq!(
        msg,
        "Fix PATH lookup when launched from Finder\n\nRead the login shell's PATH at startup."
    );
    let stdin = std::fs::read_to_string(&e.stdin).unwrap();
    assert!(stdin.contains("+changed"), "{stdin}");
    let argv = std::fs::read_to_string(&e.argv).unwrap();
    assert!(argv.contains("--output-format text"), "{argv}");
    // The run is listed in Background tasks, done, under its chat.
    let task = &e.svc.tasks.list()[0];
    assert_eq!(task.kind, TaskKind::CommitMessage);
    assert_eq!(task.state, TaskState::Done);
    assert_eq!(
        (task.session_id, task.project_id),
        (Some(s.id), Some(s.project_id))
    );
}

#[tokio::test]
async fn stop_cancels_a_one_shot() {
    let e = env(&["hang"]);
    let s = e
        .svc
        .create(e.worktree_request(false), e._dir.path())
        .await
        .unwrap();
    std::fs::write(s.worktree_path.as_ref().unwrap().join("a.txt"), "changed\n").unwrap();
    let stop = async {
        loop {
            if let Some(t) = e.svc.tasks.list().first() {
                assert!(e.svc.tasks.stop(t.id));
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    };
    let (msg, ()) = tokio::time::timeout(Duration::from_secs(10), async {
        tokio::join!(e.svc.write_commit_message(s.id, None), stop)
    })
    .await
    .expect("the stop ended the run");
    assert_eq!(msg.unwrap_err().code(), "task.stopped");
    assert_eq!(e.svc.tasks.list()[0].state, TaskState::Stopped);
}

/// A chat with one question and its answer, and `title.txt` as what the CLI writes.
fn titled(e: &Env, title: &str) -> Session {
    std::fs::write(e._dir.path().join("title.txt"), title).unwrap();
    let s = e.session();
    for event in [
        AgentEvent::UserMessage {
            text: "the token expires early".into(),
            attachments: Vec::new(),
            from: None,
        },
        AgentEvent::TextDelta {
            text: "It is the clock.".into(),
        },
    ] {
        messages::append(&e.db, s.id, "test", &event).unwrap();
    }
    s
}

#[tokio::test]
async fn write_title_names_the_chat_from_its_messages() {
    let e = env(&["@title.txt"]);
    let s = titled(&e, "\n\"Token expires too early\"\nBecause of the clock");
    e.svc.write_title(s.id).await.unwrap();
    let title = |id| sessions::get(&e.db, id).unwrap().unwrap().title;
    assert_eq!(title(s.id), "Token expires too early");
    let stdin = std::fs::read_to_string(&e.stdin).unwrap();
    assert!(
        stdin.contains("the token expires early") && stdin.contains("It is the clock."),
        "{stdin}"
    );
    // A title is a small job: Claude's small model does it.
    let argv = std::fs::read_to_string(&e.argv).unwrap();
    assert!(argv.contains("--model haiku"), "{argv}");
    assert_eq!(e.svc.tasks.list()[0].kind, TaskKind::Title);
}

#[tokio::test]
async fn a_title_the_user_typed_meanwhile_stays() {
    let e = env(&["@title.txt"]);
    let s = titled(&e, "Written");
    let rename = async {
        while e.svc.tasks.list().is_empty() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        sessions::set_title(&e.db, s.id, "Mine").unwrap();
    };
    let (done, ()) = tokio::join!(e.svc.write_title(s.id), rename);
    done.unwrap();
    assert_eq!(sessions::get(&e.db, s.id).unwrap().unwrap().title, "Mine");
}

#[tokio::test]
async fn the_writing_model_writes_and_the_chats_own_stands_in() {
    let e = env(&["@title.txt", "@missing.txt", "@title.txt", "@title.txt"]);
    let s = titled(&e, "Written");
    let other = accounts::create(&e.db, ClientKind::Claude, "Other", "#fff", None).unwrap();
    e.svc.set_writer(Some(Writer {
        account_id: other.id,
        model: Some("claude-sonnet-5-6".into()),
    }));
    e.svc.write_title(s.id).await.unwrap();
    let argv = std::fs::read_to_string(&e.argv).unwrap();
    assert!(argv.contains("--model claude-sonnet-5-6"), "{argv}");
    assert_eq!(e.svc.tasks.list()[0].account_id, Some(other.id));

    // It fails (its fixture is missing), then its account is gone: the chat's own both times.
    for gone in [false, true] {
        if gone {
            accounts::remove(&e.db, other.id).unwrap();
        }
        std::fs::write(e._dir.path().join("title.txt"), format!("Own {gone}")).unwrap();
        std::fs::remove_file(&e.argv).unwrap();
        e.svc.write_title(s.id).await.unwrap();
        let argv = std::fs::read_to_string(&e.argv).unwrap();
        assert!(argv.contains("--model haiku"), "{argv}");
        let title = sessions::get(&e.db, s.id).unwrap().unwrap().title;
        assert_eq!(title, format!("Own {gone}"));
    }
}

#[tokio::test]
async fn write_commit_message_without_changes() {
    let e = env(&["commit_message.txt"]);
    let s = e
        .svc
        .create(e.worktree_request(false), e._dir.path())
        .await
        .unwrap();
    let err = e.svc.write_commit_message(s.id, None).await.unwrap_err();
    assert_eq!(err.code(), "git.no_changes");
    assert!(!e._dir.path().join("count").exists(), "the CLI ran");
}

#[tokio::test]
async fn worktree_for_a_subfolder_project_starts_in_the_subfolder() {
    let e = env(&[]);
    let req = e.worktree_request(false);
    let root = projects::get(&e.db, req.project_id)
        .unwrap()
        .unwrap()
        .path
        .unwrap();
    std::fs::create_dir_all(root.join("packages/app")).unwrap();
    std::fs::write(root.join("packages/app/main.rs"), "fn main() {}\n").unwrap();
    git(&root, &["add", "-A"]);
    git(&root, &["commit", "-q", "-m", "app"]);
    let sub = projects::add(&e.db, &root.join("packages/app")).unwrap();
    let req = NewSession {
        repos: Vec::new(),
        project_id: sub.id,
        ..req
    };
    let s = e.svc.create(req, e._dir.path()).await.unwrap();
    let wt = s.worktree_path.clone().unwrap();
    assert!(wt.ends_with("packages/app"), "{wt:?}");
    assert!(wt.join("main.rs").exists());
    e.svc.delete_worktree(s.id, None).await.unwrap();
    assert_eq!(e.worktree_entries(), 0);
}

#[tokio::test]
async fn continue_here_creates_session_with_summary() {
    let e = env(&["commit_message.txt"]);
    let old = e.session();
    messages::append(
        &e.db,
        old.id,
        "user",
        &AgentEvent::UserMessage {
            text: "Fix the rail".into(),
            attachments: vec![],
            from: None,
        },
    )
    .unwrap();
    messages::append(
        &e.db,
        old.id,
        "assistant",
        &AgentEvent::TextDelta {
            text: "Done, ".into(),
        },
    )
    .unwrap();
    messages::append(
        &e.db,
        old.id,
        "assistant",
        &AgentEvent::TextDelta {
            text: "it works.".into(),
        },
    )
    .unwrap();
    let other = accounts::create(&e.db, ClientKind::Claude, "Home", "#000", None).unwrap();

    let (new, text) = e.svc.continue_here(old.id, other.id).await.unwrap();

    assert_ne!(new.id, old.id);
    assert_eq!((new.project_id, new.account_id), (old.project_id, other.id));
    assert_eq!(new.origin_device, None);
    // The fake CLI's one-shot answer is the summary, under the prefix.
    assert!(
        text.starts_with("Context from a conversation on another device:\n\nFix PATH lookup"),
        "{text}"
    );
    let stdin = std::fs::read_to_string(&e.stdin).unwrap();
    assert!(
        stdin.contains("User: Fix the rail\n\nAssistant: Done, it works."),
        "{stdin}"
    );
    assert_eq!(sessions::list(&e.db, old.project_id).unwrap().len(), 2);
}

#[tokio::test]
async fn hand_off_keeps_the_worktree_and_marks_the_old_chat() {
    let e = env(&["commit_message.txt"]);
    let old = e
        .svc
        .create(e.worktree_request(false), e._dir.path())
        .await
        .unwrap();
    let other = accounts::create(&e.db, ClientKind::Codex, "Codex", "#000", None).unwrap();

    let (new, text) = e.svc.hand_off(old.id, other.id).await.unwrap();

    assert_eq!((new.account_id, new.client), (other.id, ClientKind::Codex));
    assert_eq!(
        (&new.worktree_path, &new.branch),
        (&old.worktree_path, &old.branch)
    );
    assert!(
        text.starts_with("Context from a conversation on another account:\n\n"),
        "{text}"
    );
    let argv = std::fs::read_to_string(&e.argv).unwrap();
    assert!(argv.contains("another account"), "{argv}");
    let old = sessions::get(&e.db, old.id).unwrap().unwrap();
    assert_eq!(old.handed_to, Some(new.id));
}

#[tokio::test]
async fn shared_worktree_waits_for_every_chat_and_clears_them_all() {
    let e = env(&["commit_message.txt", "hang"]);
    let old = e
        .svc
        .create(e.worktree_request(false), e._dir.path())
        .await
        .unwrap();
    let wt = old.worktree_path.clone().unwrap();
    let other = accounts::create(&e.db, ClientKind::Claude, "Home", "#000", None).unwrap();
    let (new, _) = e.svc.hand_off(old.id, other.id).await.unwrap();
    let (sink, _got) = collector();
    e.svc.send(new.id, "hang", sink).await.unwrap();
    assert_eq!(
        e.svc
            .delete_worktree(old.id, None)
            .await
            .unwrap_err()
            .code(),
        "session.busy"
    );
    assert!(wt.exists());
    e.svc.stop(new.id).await.unwrap();
    e.svc.delete_worktree(old.id, None).await.unwrap();
    assert!(!wt.exists());
    for id in [old.id, new.id] {
        assert_eq!(
            sessions::get(&e.db, id).unwrap().unwrap().worktree_path,
            None
        );
    }
}

#[tokio::test]
async fn hand_off_ends_the_old_chats_idle_cli_so_the_worktree_can_go() {
    let e = env(&["multi_turn.jsonl", "commit_message.txt"]);
    let old = e
        .svc
        .create(e.worktree_request(false), e._dir.path())
        .await
        .unwrap();
    let (sink, got) = collector();
    e.svc.send(old.id, "hi", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await, "no TurnEnd");
    let other = accounts::create(&e.db, ClientKind::Claude, "Home", "#000", None).unwrap();
    let (new, _) = e.svc.hand_off(old.id, other.id).await.unwrap();
    e.svc.delete_worktree(new.id, None).await.unwrap();
    assert_eq!(
        sessions::get(&e.db, old.id).unwrap().unwrap().worktree_path,
        None
    );
}

#[tokio::test]
async fn hand_off_is_refused_mid_turn() {
    let e = env(&["hang"]);
    let old = e.session();
    let (sink, _got) = collector();
    e.svc.send(old.id, "hang", sink).await.unwrap();
    let other = accounts::create(&e.db, ClientKind::Claude, "Home", "#000", None).unwrap();
    assert_eq!(
        e.svc.hand_off(old.id, other.id).await.unwrap_err().code(),
        "session.busy"
    );
}

#[tokio::test]
async fn send_with_attachments_stores_and_forwards_them() {
    let e = env(&["multi_turn.jsonl"]);
    let s = e.session();
    let png = e._dir.path().join("shot.png");
    std::fs::write(&png, b"\x89PNG\r\n\x1a\nrest").unwrap();
    let att = nexum_lib::attachments::AttachmentRef {
        name: "shot.png".into(),
        mime: "image/png".into(),
        path: Some(png),
    };
    let (sink, got) = collector();
    e.svc
        .send_with(s.id, "look", vec![att.clone()], sink)
        .await
        .unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await, "no TurnEnd");
    let first = messages::list(&e.db, s.id).unwrap().remove(0).event;
    assert!(
        matches!(&first, AgentEvent::UserMessage { attachments, .. } if attachments == &[att]),
        "{first:?}"
    );
    // The CLI got the image as a content block, before the text.
    let sent = std::fs::read_to_string(&e.stdin).unwrap();
    assert!(sent.contains("\"type\":\"image\""), "{sent}");
}

#[tokio::test]
async fn subscribers_see_every_event_with_its_session() {
    let e = env(&["multi_turn.jsonl"]);
    let s = e.session();
    let mut rx = e.svc.subscribe();
    let (sink, got) = collector();
    e.svc.send(s.id, "hi", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await, "no TurnEnd");
    let mut seen = Vec::new();
    while let Ok((id, ev)) = rx.try_recv() {
        assert_eq!(id, s.id);
        seen.push(ev);
    }
    assert!(
        matches!(seen.first(), Some(AgentEvent::UserMessage { .. })),
        "{seen:?}"
    );
    assert!(
        seen.iter().any(|e| matches!(e, AgentEvent::TurnEnd { .. })),
        "{seen:?}"
    );
}

#[tokio::test]
async fn waiting_reflects_pending_permissions() {
    let e = env(&["@perm.jsonl"]);
    let s = e.session();
    let folder = projects::get(&e.db, s.project_id)
        .unwrap()
        .unwrap()
        .path
        .unwrap();
    let inside = serde_json::to_string(&folder.join("perm.txt")).unwrap();
    let fixture = std::fs::read_to_string(common::claude_fixture("perm_allow.jsonl")).unwrap();
    std::fs::write(
        e._dir.path().join("perm.jsonl"),
        fixture.replace("\"/PROJECT/perm.txt\"", &inside),
    )
    .unwrap();
    assert!(!e.svc.waiting(s.id));
    let (sink, got) = collector();
    e.svc.send(s.id, "write perm.txt", sink).await.unwrap();
    let asked = |es: &[AgentEvent]| {
        es.iter()
            .any(|e| matches!(e, AgentEvent::PermissionRequest { .. }))
    };
    assert!(wait_for(&got, 10, asked).await);
    assert!(e.svc.waiting(s.id));
    let id = got.lock().unwrap().iter().find_map(|e| match e {
        AgentEvent::PermissionRequest { id, .. } => Some(id.clone()),
        _ => None,
    });
    e.svc
        .answer_permission(s.id, id.as_deref().unwrap(), PermissionDecision::Allow)
        .await
        .unwrap();
    assert!(!e.svc.waiting(s.id));
    // The phone and the desktop can both answer: the second one is told so.
    let again = e
        .svc
        .answer_permission(s.id, id.as_deref().unwrap(), PermissionDecision::Deny)
        .await
        .unwrap_err();
    assert_eq!(again.code(), "session.already_answered");
}

#[tokio::test]
async fn a_question_waits_for_answers_even_with_an_allow_rule() {
    let e = env(&["@ask.jsonl"]);
    let s = e.session();
    let fixture = std::fs::read_to_string(common::claude_fixture("perm_allow.jsonl")).unwrap();
    // The recording's request, asking a question instead of writing a file.
    let lines: Vec<String> = fixture
        .lines()
        .map(|l| {
            let mut v: serde_json::Value = serde_json::from_str(l).unwrap();
            if v["type"] == "control_request" {
                v["request"]["tool_name"] = "AskUserQuestion".into();
                v["request"]["input"] = serde_json::json!({"questions": [
                    {"question": "Which database?", "header": "DB", "multiSelect": false,
                     "options": [{"label": "SQLite", "description": "One file"}]}]});
            }
            v.to_string()
        })
        .collect();
    std::fs::write(e._dir.path().join("ask.jsonl"), lines.join("\n") + "\n").unwrap();
    rules::add(
        &e.db,
        s.project_id,
        ClientKind::Claude,
        "AskUserQuestion",
        "*",
    )
    .unwrap();
    let (sink, got) = collector();
    e.svc.send(s.id, "pick one", sink).await.unwrap();
    let asked = |es: &[AgentEvent]| {
        es.iter()
            .any(|e| matches!(e, AgentEvent::PermissionRequest { .. }))
    };
    assert!(wait_for(&got, 10, asked).await);
    assert!(e.svc.waiting(s.id));
    let id = got
        .lock()
        .unwrap()
        .iter()
        .find_map(|e| match e {
            AgentEvent::PermissionRequest { id, .. } => Some(id.clone()),
            _ => None,
        })
        .unwrap();
    // A bare "allow" (an older phone page) answers nothing, and the question stays open.
    let bare = e
        .svc
        .answer_permission(s.id, &id, PermissionDecision::Allow);
    assert!(bare.await.is_err());
    let answers = vec![vec!["SQLite".to_string()]];
    e.svc
        .answer_question(s.id, &id, answers.clone())
        .await
        .unwrap();
    assert!(!e.svc.waiting(s.id));
    assert!(
        got.lock().unwrap().iter().any(
            |e| matches!(e, AgentEvent::PermissionAnswered { answers: a, .. } if *a == answers)
        )
    );
    // The fake CLI writes down what it reads in its own time.
    let written = r#""answers":{"Which database?":"SQLite"}"#;
    let got_it = |_: &[AgentEvent]| {
        std::fs::read_to_string(&e.stdin).is_ok_and(|sent| sent.contains(written))
    };
    assert!(wait_for(&got, 10, got_it).await);
}

#[tokio::test]
async fn an_approved_plan_leaves_plan_mode_and_no_rule_approves_one() {
    let e = env(&["@plan.jsonl"]);
    let s = e.session();
    let fixture = std::fs::read_to_string(common::claude_fixture("perm_allow.jsonl")).unwrap();
    // The recording's request, with the input Claude Code 2.1.358 sent for a plan.
    let lines: Vec<String> = fixture
        .lines()
        .map(|l| {
            let mut v: serde_json::Value = serde_json::from_str(l).unwrap();
            if v["type"] == "control_request" {
                v["request"]["tool_name"] = "ExitPlanMode".into();
                v["request"]["input"] = serde_json::json!({
                    "plan": "1. Write hey.txt", "planFilePath": "/HOME/.claude/plans/p.md"});
            }
            v.to_string()
        })
        .collect();
    std::fs::write(e._dir.path().join("plan.jsonl"), lines.join("\n") + "\n").unwrap();
    sessions::set_options(&e.db, s.id, None, None, Some("plan".into())).unwrap();
    rules::add(&e.db, s.project_id, ClientKind::Claude, "ExitPlanMode", "*").unwrap();
    let (sink, got) = collector();
    e.svc.send(s.id, "plan it", sink).await.unwrap();
    let asked = |es: &[AgentEvent]| {
        es.iter()
            .any(|e| matches!(e, AgentEvent::PermissionRequest { .. }))
    };
    assert!(wait_for(&got, 10, asked).await);
    assert!(e.svc.waiting(s.id));
    let id = got
        .lock()
        .unwrap()
        .iter()
        .find_map(|e| match e {
            AgentEvent::PermissionRequest { id, .. } => Some(id.clone()),
            _ => None,
        })
        .unwrap();
    e.svc
        .answer_plan(s.id, &id, PlanAnswer::StartAcceptingEdits)
        .await
        .unwrap();
    let now = sessions::get(&e.db, s.id).unwrap().unwrap();
    assert_eq!(now.permission_mode.as_deref(), Some("acceptEdits"));
}

#[tokio::test]
async fn a_team_agents_first_message_carries_its_brief_and_sender() {
    use nexum_lib::teams::{self, Role, Team, TeamAgent};
    let e = env(&["multi_turn.jsonl"]);
    let s = e.session();
    teams::insert(
        &e.db,
        &Team {
            id: uuid::Uuid::now_v7(),
            project_id: s.project_id,
            name: "Voice input".into(),
            auto: false,
            max_rounds: 3,
            reviews: 0,
            created_at: 0,
            agents: vec![TeamAgent {
                role: Role::Builder,
                session_id: s.id,
            }],
            handovers: vec![],
        },
    )
    .unwrap();
    let (sink, got) = collector();
    e.svc
        .send_from(s.id, "Plan: step 1", Some(Role::Planner), sink.clone())
        .await
        .unwrap();
    assert!(
        wait_for(&got, 10, turn_ended(1)).await,
        "{:?}",
        got.lock().unwrap()
    );
    e.svc
        .send_from(s.id, "now step 2", None, sink)
        .await
        .unwrap();
    assert!(
        wait_for(&got, 10, turn_ended(2)).await,
        "{:?}",
        got.lock().unwrap()
    );

    // The CLI got the brief once, before the first message only.
    let sent = std::fs::read_to_string(&e.stdin).unwrap();
    assert_eq!(sent.matches(Role::Builder.brief()).count(), 1, "{sent}");
    assert!(sent.find(Role::Builder.brief()) < sent.find("Plan: step 1"));
    // The chat stores what was sent, marked with its sender; no brief.
    let users: Vec<_> = got
        .lock()
        .unwrap()
        .iter()
        .filter_map(|e| match e {
            AgentEvent::UserMessage { text, from, .. } => Some((text.clone(), *from)),
            _ => None,
        })
        .collect();
    assert_eq!(
        users,
        vec![
            ("Plan: step 1".to_string(), Some(Role::Planner)),
            ("now step 2".to_string(), None)
        ]
    );
}

/// A New team request on `new`'s project and account, every agent on that account.
fn team_request(new: &NewSession) -> nexum_lib::teams::service::NewTeam {
    use nexum_lib::teams::{
        Role,
        service::{NewAgent, NewTeam},
    };
    NewTeam {
        project_id: new.project_id,
        name: "Voice input".into(),
        agents: Role::ALL
            .iter()
            .map(|r| NewAgent {
                role: *r,
                account_id: new.account_id,
                client: ClientKind::Claude,
                permission_mode: Some("plan".into()),
            })
            .collect(),
        auto: false,
        max_rounds: 3,
        effort: None,
        brief_from: None,
    }
}

#[tokio::test]
async fn a_team_shares_one_worktree_and_bad_requests_leave_nothing() {
    use nexum_lib::teams::{self, Role, service};
    let e = env(&[]);
    let req = e.worktree_request(false);
    let team = service::create(
        &e.svc,
        &e.db,
        e._dir.path(),
        |_| collector().0,
        team_request(&req),
    )
    .await
    .unwrap();
    let sessions: Vec<_> = Role::ALL
        .iter()
        .map(|r| {
            sessions::get(&e.db, team.agent(*r).unwrap())
                .unwrap()
                .unwrap()
        })
        .collect();
    assert!(sessions[0].worktree_path.is_some());
    assert!(sessions.iter().all(|s| s.worktree_path == sessions[0].worktree_path && s.branch == sessions[0].branch));
    assert_eq!(sessions[1].title, "Voice input · Builder");
    assert_eq!(
        teams::list(&e.db, req.project_id).unwrap(),
        vec![team.clone()]
    );
    assert_eq!(e.worktree_entries(), 1);

    // An unknown account for the Builder: refused before anything is made.
    let mut bad = team_request(&req);
    bad.agents[1].account_id = uuid::Uuid::now_v7();
    assert!(
        service::create(&e.svc, &e.db, e._dir.path(), |_| collector().0, bad)
            .await
            .is_err()
    );
    assert_eq!(sessions::list(&e.db, req.project_id).unwrap().len(), 3);
    assert_eq!(e.worktree_entries(), 1);

    // Deleting the worktree ends the team; its sessions stay.
    e.svc
        .delete_worktree(team.agent(Role::Builder).unwrap(), None)
        .await
        .unwrap();
    assert!(teams::list(&e.db, req.project_id).unwrap().is_empty());
    assert_eq!(sessions::list(&e.db, req.project_id).unwrap().len(), 3);
}

#[tokio::test]
async fn a_builders_handover_carries_the_diff_only_when_there_is_one() {
    use nexum_lib::teams::{self, HandOver, Role, service};
    let e = env(&["multi_turn.jsonl"]);
    let req = e.worktree_request(false);
    let team = service::create(
        &e.svc,
        &e.db,
        e._dir.path(),
        |_| collector().0,
        team_request(&req),
    )
    .await
    .unwrap();
    let (sink, got) = collector();
    let sinks = move |_id: uuid::Uuid| sink.clone();
    let hand = |text: &str| HandOver {
        id: uuid::Uuid::now_v7(),
        from: Role::Builder,
        to: Role::Reviewer,
        text: text.into(),
        with_diff: true,
        created_at: 0,
    };
    let first = hand("Nothing changed.");
    teams::put_handover(&e.db, team.id, &first).unwrap();
    service::send(&e.svc, &e.db, &sinks, first.id, None, None)
        .await
        .unwrap();
    assert!(
        wait_for(&got, 10, turn_ended(1)).await,
        "{:?}",
        got.lock().unwrap()
    );

    let builder = sessions::get(&e.db, team.agent(Role::Builder).unwrap())
        .unwrap()
        .unwrap();
    std::fs::write(builder.worktree_path.unwrap().join("a.txt"), "b\n").unwrap();
    let second = hand("Changed a.txt.");
    teams::put_handover(&e.db, team.id, &second).unwrap();
    service::send(
        &e.svc,
        &e.db,
        &sinks,
        second.id,
        None,
        Some("Edited: changed a.txt.".into()),
    )
    .await
    .unwrap();
    assert!(
        wait_for(&got, 10, turn_ended(2)).await,
        "{:?}",
        got.lock().unwrap()
    );

    let sent = std::fs::read_to_string(&e.stdin).unwrap();
    assert_eq!(sent.matches("```diff").count(), 1, "{sent}");
    assert!(
        sent.contains("Edited: changed a.txt.") && sent.contains("+b"),
        "{sent}"
    );
    // Both went to the Reviewer, counted as two rounds, and the cards are gone.
    let now = teams::list(&e.db, req.project_id).unwrap().remove(0);
    assert_eq!((now.reviews, now.handovers.len()), (2, 0));
}

#[tokio::test]
async fn a_team_agent_hands_over_only_once_its_queued_turns_are_done() {
    use nexum_lib::sessions::{SessionStatus, messages};
    use nexum_lib::teams::{self, Role, service};
    let e = env(&["multi_turn.jsonl"]);
    let req = e.worktree_request(false);
    let team = service::create(
        &e.svc,
        &e.db,
        e._dir.path(),
        |_| collector().0,
        team_request(&req),
    )
    .await
    .unwrap();
    let planner = team.agent(Role::Planner).unwrap();
    let say = |text: &str| AgentEvent::TextDelta { text: text.into() };
    messages::append(&e.db, planner, "assistant", &say("Plan: step 1")).unwrap();
    let (sink, _) = collector();
    let sinks = move |_id: uuid::Uuid| sink.clone();

    // A turn ended, but the owner's queued message is still being answered.
    sessions::set_status(&e.db, planner, SessionStatus::Running).unwrap();
    assert!(
        !service::on_turn_end(&e.svc, &e.db, &sinks, planner, false)
            .await
            .unwrap()
    );
    assert!(
        teams::list(&e.db, req.project_id).unwrap()[0]
            .handovers
            .is_empty()
    );

    sessions::set_status(&e.db, planner, SessionStatus::Idle).unwrap();
    assert!(
        service::on_turn_end(&e.svc, &e.db, &sinks, planner, false)
            .await
            .unwrap()
    );
    assert_eq!(
        teams::list(&e.db, req.project_id).unwrap()[0]
            .handovers
            .len(),
        1
    );
}

#[tokio::test]
async fn a_builder_turn_with_no_reply_and_no_changes_makes_no_card() {
    use nexum_lib::teams::{self, Role, service};
    let e = env(&["multi_turn.jsonl"]);
    let req = e.worktree_request(false);
    let team = service::create(
        &e.svc,
        &e.db,
        e._dir.path(),
        |_| collector().0,
        team_request(&req),
    )
    .await
    .unwrap();
    let (sink, _) = collector();
    let sinks = move |_id: uuid::Uuid| sink.clone();
    let builder = team.agent(Role::Builder).unwrap();
    assert!(
        !service::on_turn_end(&e.svc, &e.db, &sinks, builder, false)
            .await
            .unwrap()
    );
    assert!(
        teams::list(&e.db, req.project_id).unwrap()[0]
            .handovers
            .is_empty()
    );
}

#[tokio::test]
async fn the_brief_still_goes_first_when_the_first_start_had_failed() {
    use nexum_lib::sessions::messages;
    use nexum_lib::teams::Role;
    let e = env(&["multi_turn.jsonl"]);
    let req = e.worktree_request(false);
    let team = nexum_lib::teams::service::create(
        &e.svc,
        &e.db,
        e._dir.path(),
        |_| collector().0,
        team_request(&req),
    )
    .await
    .unwrap();
    let reviewer = team.agent(Role::Reviewer).unwrap();
    // What a failed first start leaves: the message stored, no CLI conversation.
    let lost = AgentEvent::UserMessage {
        text: "Review this".into(),
        attachments: vec![],
        from: None,
    };
    messages::append(&e.db, reviewer, "user", &lost).unwrap();
    let (sink, got) = collector();
    e.svc
        .send_from(reviewer, "Review this", None, sink)
        .await
        .unwrap();
    assert!(
        wait_for(&got, 10, turn_ended(1)).await,
        "{:?}",
        got.lock().unwrap()
    );
    let sent = std::fs::read_to_string(&e.stdin).unwrap();
    assert!(sent.contains(Role::Reviewer.brief()), "{sent}");
}

#[tokio::test]
async fn a_handover_sent_twice_at_once_goes_out_once() {
    use nexum_lib::teams::{self, HandOver, Role, service};
    let e = env(&["multi_turn.jsonl", "multi_turn.jsonl"]);
    let req = e.worktree_request(false);
    let team = service::create(
        &e.svc,
        &e.db,
        e._dir.path(),
        |_| collector().0,
        team_request(&req),
    )
    .await
    .unwrap();
    let (sink, _) = collector();
    let sinks = move |_id: uuid::Uuid| sink.clone();
    let h = HandOver {
        id: uuid::Uuid::now_v7(),
        from: Role::Builder,
        to: Role::Reviewer,
        text: "Done.".into(),
        with_diff: true,
        created_at: 0,
    };
    teams::put_handover(&e.db, team.id, &h).unwrap();
    let (a, b) = tokio::join!(
        service::send(&e.svc, &e.db, &sinks, h.id, None, None),
        service::send(&e.svc, &e.db, &sinks, h.id, None, None)
    );
    assert_eq!([a.is_ok(), b.is_ok()].iter().filter(|ok| **ok).count(), 1);
    assert_eq!(teams::list(&e.db, req.project_id).unwrap()[0].reviews, 1);
}

#[test]
fn team_set_auto_flips_auto() {
    use nexum_lib::teams::{self, Team};
    let e = env(&[]);
    let s = e.session();
    let id = uuid::Uuid::now_v7();
    teams::insert(
        &e.db,
        &Team {
            id,
            project_id: s.project_id,
            name: "t".into(),
            auto: false,
            max_rounds: 3,
            reviews: 0,
            created_at: 0,
            agents: vec![],
            handovers: vec![],
        },
    )
    .unwrap();
    assert!(teams::set_auto(&e.db, id, true).unwrap());
    assert!(teams::list(&e.db, s.project_id).unwrap()[0].auto);
    assert!(!teams::set_auto(&e.db, uuid::Uuid::now_v7(), true).unwrap());
}

#[test]
fn transcript_brief_keeps_newest() {
    let e = env(&[]);
    let s = e.session();
    for i in 1..=50 {
        let ev = AgentEvent::UserMessage {
            text: format!("m{i:02}{}", "x".repeat(997)),
            attachments: vec![],
            from: None,
        };
        messages::append(&e.db, s.id, "user", &ev).unwrap();
    }
    let b = nexum_lib::teams::transcript_brief(&e.db, s.id, 20_000).unwrap();
    assert!(b.starts_with("Conversation so far, from another chat:\n\n"));
    assert!(b.chars().count() <= 20_000);
    assert!(b.contains("User: m50") && !b.contains("m01"));
}

#[tokio::test]
async fn team_from_chat_briefs_planner() {
    use nexum_lib::teams::{Role, service};
    let e = env(&["multi_turn.jsonl"]);
    let req = e.worktree_request(false);
    let chat = e.session();
    let ev = AgentEvent::UserMessage {
        text: "Add voice input".into(),
        attachments: vec![],
        from: None,
    };
    messages::append(&e.db, chat.id, "user", &ev).unwrap();
    let mut new = team_request(&req);
    new.effort = Some("max".into());
    new.brief_from = Some(chat.id);
    let team = service::create(&e.svc, &e.db, e._dir.path(), |_| collector().0, new)
        .await
        .unwrap();
    for r in Role::ALL {
        let s = sessions::get(&e.db, team.agent(r).unwrap())
            .unwrap()
            .unwrap();
        assert_eq!(s.effort.as_deref(), Some("max"));
    }
    let planner = team.agent(Role::Planner).unwrap();
    let first = messages::list(&e.db, planner)
        .unwrap()
        .into_iter()
        .find_map(|m| match m.event {
            AgentEvent::UserMessage { text, .. } => Some(text),
            _ => None,
        })
        .unwrap();
    assert!(first.starts_with("Conversation so far"), "{first}");
}

/// A brief that can't be read (here: a stored event that no longer parses)
/// must not turn a made team into an error: the user would retry and get a
/// second team and worktree.
#[tokio::test]
async fn team_from_chat_with_unreadable_brief_still_returns_the_team() {
    use nexum_lib::teams::{self, service};
    let e = env(&[]);
    let req = e.worktree_request(false);
    let chat = e.session();
    let ev = AgentEvent::UserMessage {
        text: "Add voice input".into(),
        attachments: vec![],
        from: None,
    };
    messages::append(&e.db, chat.id, "user", &ev).unwrap();
    e.db.with(|c| {
        c.execute(
            "UPDATE messages SET payload_json = '{' WHERE session_id = ?1",
            [chat.id.to_string()],
        )
    })
    .unwrap();
    let mut new = team_request(&req);
    new.brief_from = Some(chat.id);
    let team = service::create(&e.svc, &e.db, e._dir.path(), |_| collector().0, new)
        .await
        .expect("the team was made, so create succeeds");
    let listed = teams::list(&e.db, req.project_id).unwrap();
    assert_eq!(
        listed.iter().map(|t| t.id).collect::<Vec<_>>(),
        vec![team.id]
    );
}

#[tokio::test]
async fn a_side_chat_starts_in_plan_mode_in_the_main_chats_folder() {
    let e = env(&[]);
    let main = e
        .svc
        .create(e.worktree_request(false), e._dir.path())
        .await
        .unwrap();
    let picked = accounts::create(&e.db, ClientKind::Claude, "Home", "#000", None).unwrap();
    let side = e
        .svc
        .create(
            NewSession {
                repos: Vec::new(),
                project_id: main.project_id,
                account_id: picked.id,
                client: ClientKind::Claude,
                title: "Where is X?".into(),
                model: None,
                worktree_path: None,
                branch: None,
                base: None,
                link: None,
                nest_parent_id: None,
                effort: None,
                permission_mode: None,
                // Asked for, but a side chat never gets a worktree of its own.
                use_worktree: true,
                host: None,
                parent_session_id: Some(main.id),
            },
            e._dir.path(),
        )
        .await
        .unwrap();
    assert_eq!(side.parent_session_id, Some(main.id));
    assert_eq!(side.account_id, picked.id);
    assert_eq!(side.permission_mode.as_deref(), Some("plan"));
    assert_eq!(
        e.svc.work_dir(&side).unwrap(),
        e.svc.work_dir(&main).unwrap()
    );
    assert_eq!(side.branch, main.branch);
    assert_eq!(e.worktree_entries(), 1);
}

#[tokio::test]
async fn a_side_chat_keeps_a_mode_picked_before_its_first_message() {
    let e = env(&[]);
    let main = e.session();
    let side = e
        .svc
        .create(
            NewSession {
                repos: Vec::new(),
                project_id: main.project_id,
                account_id: main.account_id,
                client: ClientKind::Claude,
                title: "q".into(),
                model: None,
                worktree_path: None,
                branch: None,
                base: None,
                link: None,
                nest_parent_id: None,
                effort: None,
                permission_mode: Some("acceptEdits".into()),
                use_worktree: false,
                host: None,
                parent_session_id: Some(main.id),
            },
            e._dir.path(),
        )
        .await
        .unwrap();
    assert_eq!(side.permission_mode.as_deref(), Some("acceptEdits"));
}

#[tokio::test]
async fn side_context_summarizes_the_main_chat_and_makes_no_session() {
    let e = env(&["commit_message.txt"]);
    let main = e.session();
    messages::append(
        &e.db,
        main.id,
        "user",
        &AgentEvent::UserMessage {
            text: "Fix the rail".into(),
            attachments: vec![],
            from: None,
        },
    )
    .unwrap();
    let text = e.svc.side_context(main.id, main.account_id).await.unwrap();
    assert!(
        text.starts_with("Context from the main chat:\n\nFix PATH lookup"),
        "{text}"
    );
    let stdin = std::fs::read_to_string(&e.stdin).unwrap();
    assert!(stdin.contains("User: Fix the rail"), "{stdin}");
    assert_eq!(sessions::list(&e.db, main.project_id).unwrap().len(), 1);
}

#[tokio::test]
async fn a_side_chat_of_a_team_agent_gets_no_handover() {
    use nexum_lib::teams::{self, Role, service};
    let e = env(&["multi_turn.jsonl"]);
    let req = e.worktree_request(false);
    let team = service::create(
        &e.svc,
        &e.db,
        e._dir.path(),
        |_| collector().0,
        team_request(&req),
    )
    .await
    .unwrap();
    let planner = team.agent(Role::Planner).unwrap();
    let side = e
        .svc
        .create(
            NewSession {
                repos: Vec::new(),
                use_worktree: false,
                host: None,
                parent_session_id: Some(planner),
                ..req.clone()
            },
            e._dir.path(),
        )
        .await
        .unwrap();
    messages::append(
        &e.db,
        side.id,
        "assistant",
        &AgentEvent::TextDelta {
            text: "An answer".into(),
        },
    )
    .unwrap();
    sessions::set_status(&e.db, side.id, sessions::SessionStatus::Idle).unwrap();
    let (sink, _) = collector();
    let sinks = move |_id: uuid::Uuid| sink.clone();
    assert!(
        !service::on_turn_end(&e.svc, &e.db, &sinks, side.id, false)
            .await
            .unwrap()
    );
    assert!(teams::of_session(&e.db, side.id).unwrap().is_none());
    assert!(
        teams::list(&e.db, req.project_id).unwrap()[0]
            .handovers
            .is_empty()
    );
}

#[tokio::test]
async fn fork_copies_the_transcript_and_resumes_with_fork_session() {
    let e = env(&["multi_turn.jsonl", "resume.jsonl"]);
    let s = e.session();
    let (sink, got) = collector();
    e.svc.send(s.id, "hi", sink.clone()).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await);
    e.svc.stop(s.id).await.unwrap();
    let fork = e.svc.fork(s.id, Fork::default()).await.unwrap();
    assert_eq!(fork.title, "t (fork)");
    assert_eq!(fork.project_id, s.project_id);
    assert_eq!(kinds(&e.db, &fork), kinds(&e.db, &s));
    let (sink2, got2) = collector();
    e.svc.send(fork.id, "go on", sink2).await.unwrap();
    assert!(wait_for(&got2, 10, turn_ended(1)).await);
    let argv = std::fs::read_to_string(&e.argv).unwrap();
    let last = argv.lines().last().unwrap();
    assert!(
        last.contains("--resume a3f1a58a-747b-4804-a9f4-5fd38450585f"),
        "{argv}"
    );
    assert!(last.contains("--fork-session"), "{argv}");
    // Once it has its own conversation, the fork no longer starts from the source.
    assert_eq!(sessions::fork_from(&e.db, fork.id).unwrap(), None);
}

/// A chat with two finished turns, "first" and "second".
async fn two_turns(e: &Env) -> Session {
    let s = e.session();
    let (sink, got) = collector();
    e.svc.send(s.id, "first", sink.clone()).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await);
    e.svc.send(s.id, "second", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(2)).await);
    sessions::get(&e.db, s.id).unwrap().unwrap()
}

#[tokio::test]
async fn a_fork_from_an_answer_ends_there() {
    let e = env(&["multi_turn.jsonl", "resume.jsonl"]);
    let s = two_turns(&e).await;
    let from = |text: &str| Fork {
        before: Some((1, text.into())),
        ..Fork::default()
    };
    assert!(e.svc.fork(s.id, from("another")).await.is_err());
    let fork = e.svc.fork(s.id, from("second")).await.unwrap();
    assert_eq!(sent(&e, &fork), ["first"]);
    assert_eq!(sent(&e, &s), ["first", "second"]);
    let (sink, got) = collector();
    e.svc.send(fork.id, "other", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await);
    let argv = std::fs::read_to_string(&e.argv).unwrap();
    let last = argv.lines().last().unwrap();
    assert!(last.contains("--fork-session"), "{last}");
    assert!(
        last.contains("--resume-session-at 33eeef9a-fcd2-4ce6-ae49-4696c984e5da"),
        "{last}"
    );
}

#[tokio::test]
async fn a_side_question_knows_the_chat_but_starts_blank() {
    let e = env(&["multi_turn.jsonl", "resume.jsonl"]);
    let s = two_turns(&e).await;
    let side = |title: &str| Fork {
        side: Some(title.into()),
        ..Fork::default()
    };
    let chat = e.svc.fork(s.id, side("Why?")).await.unwrap();
    assert_eq!(chat.title, "Why?");
    assert_eq!(chat.parent_session_id, Some(s.id));
    assert_eq!(chat.permission_mode.as_deref(), Some("plan"));
    assert!(messages::list(&e.db, chat.id).unwrap().is_empty());
    let (sink, got) = collector();
    e.svc.send(chat.id, "Why?", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await);
    let argv = std::fs::read_to_string(&e.argv).unwrap();
    assert!(
        argv.lines().last().unwrap().contains("--fork-session"),
        "{argv}"
    );
}

#[tokio::test]
async fn a_side_question_the_cli_cannot_copy_for_gets_the_chat_as_text() {
    let e = env(&["multi_turn.jsonl", "multi_turn.jsonl"]);
    let s = two_turns(&e).await;
    sessions::set_cli_session_id(&e.db, s.id, None).unwrap();
    let side = Fork {
        side: Some("Why?".into()),
        ..Fork::default()
    };
    let chat = e.svc.fork(s.id, side).await.unwrap();
    let (sink, got) = collector();
    e.svc.send(chat.id, "Why?", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await);
    let stdin = std::fs::read_to_string(&e.stdin).unwrap();
    let last = stdin.lines().last().unwrap();
    assert!(last.contains("User: second"), "{last}");
    assert!(
        last.contains("Why?") && !last.contains("taken back"),
        "{last}"
    );
    // Only the message itself shows.
    assert_eq!(sent(&e, &chat), ["Why?"]);
}

#[tokio::test]
async fn delete_removes_the_chat_and_its_messages() {
    let e = env(&["multi_turn.jsonl"]);
    let s = e.session();
    let (sink, got) = collector();
    e.svc.send(s.id, "hi", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await);
    e.svc.delete(s.id, false, None).await.unwrap();
    assert!(sessions::get(&e.db, s.id).unwrap().is_none());
    assert!(messages::list(&e.db, s.id).unwrap().is_empty());
}

#[tokio::test]
async fn a_chat_in_another_tools_worktree_never_deletes_it() {
    let e = env(&["multi_turn.jsonl"]);
    let (folder, mut new) = task_request(&e);
    let repo = folder.join("api");
    git(
        &repo,
        &["worktree", "add", "-q", "../hotfix", "-b", "hotfix"],
    );
    new.project_id = projects::add(&e.db, &repo).unwrap().id;
    new.repos = Vec::new();
    new.use_worktree = false;
    let data = e._dir.path().join("data");
    let own = data.join("worktrees");
    let path = nexum_lib::git::others::list(&repo, &own).await.unwrap()[0]
        .path
        .clone();
    new.worktree_path = Some(path.clone());
    let s = e.svc.create(new.clone(), &data).await.unwrap();
    assert!(s.outside && s.branch.as_deref() == Some("hotfix"));
    assert_eq!(e.svc.work_dir(&s).unwrap(), path);
    // Neither asked for directly, nor by a rule, nor with the chat.
    let refused = e.svc.delete_worktree(s.id, None).await.unwrap_err();
    assert_eq!(refused.code(), "worktree.outside");
    let project = projects::get(&e.db, new.project_id).unwrap().unwrap();
    let up = nexum_lib::cleanup::worktrees(&e.db, &project).unwrap();
    assert!(up.is_empty());
    let kept = e.svc.delete(s.id, true, None).await.unwrap();
    assert!(kept.is_empty() && path.join("a.txt").exists());
    assert!(branches_of(&repo).contains("hotfix"));
    // Any other folder is refused.
    new.worktree_path = Some(folder.clone());
    let refused = e.svc.create(new, &data).await.unwrap_err();
    assert_eq!(refused.code(), "worktree.gone");
}

/// Makes `s`'s folder a repository holding `a.txt` = "one", and returns it.
fn in_repo(e: &Env, s: &Session) -> PathBuf {
    let dir = projects::get(&e.db, s.project_id)
        .unwrap()
        .unwrap()
        .path
        .unwrap();
    std::fs::write(dir.join("a.txt"), "one").unwrap();
    git(&dir, &["init", "-q", "-b", "main"]);
    dir
}

/// The texts of the messages the user sent in `s`.
fn sent(e: &Env, s: &Session) -> Vec<String> {
    messages::list(&e.db, s.id)
        .unwrap()
        .into_iter()
        .filter_map(|m| match m.event {
            AgentEvent::UserMessage { text, .. } => Some(text),
            _ => None,
        })
        .collect()
}

#[tokio::test]
async fn rewind_takes_the_chat_and_its_files_back_and_undo_returns_them() {
    let e = env(&["multi_turn.jsonl", "resume.jsonl", "resume.jsonl"]);
    let s = e.session();
    let dir = in_repo(&e, &s);
    let (sink, got) = collector();
    e.svc.send(s.id, "first", sink.clone()).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await);
    e.svc.send(s.id, "second", sink.clone()).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(2)).await);
    std::fs::write(dir.join("a.txt"), "two").unwrap();
    std::fs::write(dir.join("new.txt"), "x").unwrap();

    // What the last reply did, and nothing for a folder that is not the chat's.
    let before = e.svc.last_reply(s.id, &dir).await.unwrap();
    let changed = nexum_lib::git::compare::files(&dir, &before).await.unwrap();
    assert_eq!(changed.len(), 2);
    let other = e.svc.last_reply(s.id, dir.parent().unwrap()).await;
    assert_eq!(other.unwrap_err().code(), "review.no_copy");

    // Only the message the user pointed at.
    assert!(e.svc.rewind(s.id, 1, "another", true).await.is_err());
    let check = e.svc.rewind_check(s.id, 1, "second").await.unwrap();
    assert_eq!((check.files, check.kept), (Some(2), None));
    let all = kinds(&e.db, &s);
    e.svc.rewind(s.id, 1, "second", true).await.unwrap();
    assert_eq!(sent(&e, &s), ["first"]);
    assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap(), "one");
    assert!(!dir.join("new.txt").exists());

    e.svc.rewind_undo(s.id).await.unwrap();
    // (Stopping the CLI for the rewind added its exit.)
    assert!(kinds(&e.db, &s).starts_with(&all));
    assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap(), "two");
    assert!(dir.join("new.txt").exists());
    assert!(e.svc.rewind_undo(s.id).await.is_err(), "undone only once");

    // The chat alone, then on: Claude goes on from a copy that ends at the first turn.
    e.svc.rewind(s.id, 1, "second", false).await.unwrap();
    assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap(), "two");
    e.svc.send(s.id, "other", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(3)).await);
    let argv = std::fs::read_to_string(&e.argv).unwrap();
    let last = argv.lines().last().unwrap();
    assert!(last.contains("--resume a3f1a58a-747b-4804-a9f4-5fd38450585f"));
    assert!(last.contains("--fork-session"), "{last}");
    assert!(
        last.contains("--resume-session-at 33eeef9a-fcd2-4ce6-ae49-4696c984e5da"),
        "{last}"
    );
    assert_eq!(sent(&e, &s), ["first", "other"]);
    assert!(e.svc.rewind_undo(s.id).await.is_err(), "too late to undo");
}

#[tokio::test]
async fn a_rewound_chat_the_cli_cannot_follow_goes_on_with_its_history_as_text() {
    let e = env(&[
        "multi_turn.jsonl",
        "resume_missing.jsonl",
        "multi_turn.jsonl",
    ]);
    let s = e.session();
    let (sink, got) = collector();
    e.svc.send(s.id, "first", sink.clone()).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await);
    e.svc.send(s.id, "second", sink.clone()).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(2)).await);
    // Not a repository: the chat can go back, its files can't.
    let check = e.svc.rewind_check(s.id, 1, "second").await.unwrap();
    assert_eq!(check.kept, Some(sessions::rewind::FilesKept::NotGit));
    assert!(e.svc.rewind(s.id, 1, "second", true).await.is_err());
    assert_eq!(sent(&e, &s), ["first", "second"]);

    e.svc.rewind(s.id, 1, "second", false).await.unwrap();
    e.svc.send(s.id, "other", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(3)).await);
    let argv = std::fs::read_to_string(&e.argv).unwrap();
    assert!(!argv.lines().last().unwrap().contains("--resume"), "{argv}");
    let stdin = std::fs::read_to_string(&e.stdin).unwrap();
    let last = stdin.lines().last().unwrap();
    assert!(last.contains("User: first"), "{last}");
    assert!(last.contains("other") && !last.contains("second"), "{last}");
}

#[tokio::test]
async fn rewinding_to_the_first_message_starts_over() {
    let e = env(&["multi_turn.jsonl", "multi_turn.jsonl"]);
    let s = e.session();
    let (sink, got) = collector();
    e.svc.send(s.id, "first", sink.clone()).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await);
    e.svc.rewind(s.id, 0, "first", false).await.unwrap();
    assert!(messages::list(&e.db, s.id).unwrap().is_empty());
    e.svc.send(s.id, "again", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(2)).await);
    let stdin = std::fs::read_to_string(&e.stdin).unwrap();
    assert!(!stdin.contains("taken back"), "{stdin}");
}

#[tokio::test]
async fn a_working_chat_or_folder_cannot_be_rewound() {
    let e = env(&["multi_turn.jsonl", "hang"]);
    let s = e.session();
    in_repo(&e, &s);
    let (sink, got) = collector();
    e.svc.send(s.id, "first", sink.clone()).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await);
    // Another chat works in the same folder.
    let other = e.svc.fork(s.id, Fork::default()).await.unwrap();
    sessions::set_status(&e.db, other.id, sessions::SessionStatus::Running).unwrap();
    let check = e.svc.rewind_check(s.id, 0, "first").await.unwrap();
    assert_eq!(check.kept, Some(sessions::rewind::FilesKept::Busy));
    assert!(e.svc.rewind(s.id, 0, "first", true).await.is_err());
    sessions::set_status(&e.db, s.id, sessions::SessionStatus::Running).unwrap();
    assert!(e.svc.rewind(s.id, 0, "first", false).await.is_err());
    assert_eq!(sent(&e, &s), ["first"]);
}

/// A turn that Claude refuses because a limit is used up.
const LIMIT: &str = concat!(
    r#"{"type":"system","subtype":"init","session_id":"a3f1a58a-747b-4804-a9f4-5fd38450585f","model":"claude"}"#,
    "\n",
    r#"{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","unifiedWindows":{"five_hour":{"utilization":0.97,"resetsAt":4102444800},"seven_day":{"utilization":0.4,"resetsAt":4102444800}}}}"#,
    "\n",
    r#"{"type":"result","subtype":"success","is_error":true,"result":"You've hit your session limit","total_cost_usd":0}"#,
    "\n"
);

/// A chat whose first turn ended at a limit, and a second account to go on with. Both accounts
/// have a folder of their own under `e`'s.
async fn limited(e: &Env) -> (Session, accounts::Account, Arc<Mutex<Vec<AgentEvent>>>) {
    std::fs::write(e._dir.path().join("limit.jsonl"), LIMIT).unwrap();
    let s = e.session();
    let account = |name: &str| {
        let dir = e._dir.path().join(name);
        accounts::create(&e.db, ClientKind::Claude, name, "#fff", Some(dir)).unwrap()
    };
    let (one, two) = (account("one"), account("two"));
    sessions::set_account(&e.db, s.id, one.id).unwrap();
    let (sink, got) = collector();
    e.svc.send(s.id, "hi", sink).await.unwrap();
    assert!(wait_for(&got, 20, turn_ended(1)).await);
    (sessions::get(&e.db, s.id).unwrap().unwrap(), two, got)
}

#[tokio::test]
async fn a_limit_is_told_with_its_reset_and_marks_the_account_used_up() {
    let e = env(&["@limit.jsonl"]);
    let (s, _, got) = limited(&e).await;
    let reset = chrono::DateTime::from_timestamp(4_102_444_800, 0);
    // The message names no time: the usage reading of the same turn does.
    let hit = AgentEvent::Limit {
        message: "You've hit your session limit".into(),
        resets_at: reset,
    };
    assert!(got.lock().unwrap().contains(&hit));
    let stored = messages::list(&e.db, s.id).unwrap();
    assert!(stored.iter().any(|m| m.event == hit));
    let u = usage::latest(&e.db, s.account_id).unwrap().unwrap().usage;
    assert_eq!(
        (u.five_hour_pct, u.five_hour_resets_at),
        (Some(100.0), reset)
    );
}

#[tokio::test]
async fn another_account_goes_on_with_the_conversation() {
    let e = env(&["@limit.jsonl", "resume.jsonl"]);
    let (s, two, _) = limited(&e).await;
    let id = s.cli_session_id.clone().unwrap();
    let file = format!("projects/-p/{id}.jsonl");
    std::fs::create_dir_all(e._dir.path().join("one/projects/-p")).unwrap();
    std::fs::write(e._dir.path().join("one").join(&file), "said").unwrap();
    e.svc
        .switch_account(s.id, two.id, Some(82.0), e._dir.path())
        .await
        .unwrap();
    assert!(e._dir.path().join("two").join(&file).exists());
    let now = sessions::get(&e.db, s.id).unwrap().unwrap();
    assert_eq!(
        (now.account_id, now.cli_session_id),
        (two.id, Some(id.clone()))
    );
    let last = messages::list(&e.db, s.id).unwrap().pop().unwrap();
    assert_eq!(
        last.event,
        AgentEvent::AccountSwitched {
            account: "two".into(),
            left: Some(82.0)
        }
    );
    let (sink, got) = collector();
    e.svc.send(s.id, "go on", sink).await.unwrap();
    assert!(wait_for(&got, 20, turn_ended(1)).await);
    let argv = std::fs::read_to_string(&e.argv).unwrap();
    let resumed = format!("--resume {id}");
    assert!(argv.lines().last().unwrap().contains(&resumed), "{argv}");
}

#[tokio::test]
async fn without_the_conversations_file_the_history_goes_as_text() {
    let e = env(&["@limit.jsonl", "multi_turn.jsonl"]);
    let (s, two, _) = limited(&e).await;
    e.svc
        .switch_account(s.id, two.id, None, e._dir.path())
        .await
        .unwrap();
    let (sink, got) = collector();
    e.svc.send(s.id, "go on", sink).await.unwrap();
    assert!(wait_for(&got, 20, turn_ended(1)).await);
    let argv = std::fs::read_to_string(&e.argv).unwrap();
    assert!(!argv.lines().last().unwrap().contains("--resume"), "{argv}");
    let stdin = std::fs::read_to_string(&e.stdin).unwrap();
    assert!(
        stdin.lines().last().unwrap().contains("User: hi"),
        "{stdin}"
    );
}

/// A chat with one finished turn, "hi".
async fn talked(e: &Env) -> Session {
    let s = e.session();
    let (sink, got) = collector();
    e.svc.send(s.id, "hi", sink).await.unwrap();
    assert!(wait_for(&got, 20, turn_ended(1)).await);
    s
}

/// Sends "go on" and returns the arguments the CLI was started with and all it was told.
async fn go_on(e: &Env, s: &Session) -> (String, String) {
    let (sink, got) = collector();
    e.svc.send(s.id, "go on", sink).await.unwrap();
    assert!(wait_for(&got, 20, turn_ended(1)).await);
    let last = |p: &Path| {
        let all = std::fs::read_to_string(p).unwrap();
        all.lines().last().unwrap().to_string()
    };
    (last(&e.argv), last(&e.stdin))
}

#[tokio::test]
async fn after_clear_the_agent_starts_fresh_and_never_hears_the_old_text() {
    let e = env(&["multi_turn.jsonl"; 4]);
    let s = talked(&e).await;
    e.svc.clear(s.id).await.unwrap();
    assert_eq!(kinds(&e.db, &s).last().unwrap(), "cleared");
    let (argv, told) = go_on(&e, &s).await;
    assert!(!argv.contains("--resume"), "{argv}");
    assert!(!told.contains("User: hi"), "{told}");
    // A later start from text begins after the line too.
    let other = e.session().project_id;
    e.svc.move_to(s.id, other).await.unwrap();
    let (_, told) = go_on(&e, &s).await;
    assert!(told.contains("User: go on"), "{told}");
    assert!(!told.contains("User: hi"), "{told}");
}

#[tokio::test]
async fn a_moved_chat_goes_on_in_the_other_projects_folder_from_its_text() {
    let e = env(&["multi_turn.jsonl"; 2]);
    let s = talked(&e).await;
    let side = Fork {
        side: Some("side".into()),
        ..Fork::default()
    };
    let side = e.svc.fork(s.id, side).await.unwrap();
    let to = e.session().project_id;
    e.svc.move_to(s.id, to).await.unwrap();
    let now = sessions::get(&e.db, s.id).unwrap().unwrap();
    assert_eq!((now.project_id, &now.cli_session_id), (to, &None));
    let side = sessions::get(&e.db, side.id).unwrap().unwrap();
    assert_eq!(side.project_id, to);
    let folder = projects::get(&e.db, to).unwrap().unwrap().path.unwrap();
    assert_eq!(e.svc.work_dir(&now).unwrap(), folder);
    assert_eq!(kinds(&e.db, &s).last().unwrap(), "moved");
    let (argv, told) = go_on(&e, &s).await;
    assert!(!argv.contains("--resume"), "{argv}");
    assert!(told.contains("User: hi"), "{told}");
}

#[tokio::test]
async fn a_chat_with_its_own_copy_or_at_work_or_in_a_team_stays() {
    let e = env(&["hang"]);
    let (s, other) = (e.session(), e.session());
    let to = other.project_id;
    e.db.with(|c| {
        c.execute(
            "UPDATE sessions SET worktree_path = '/x' WHERE id = ?1",
            [other.id.to_string()],
        )
    })
    .unwrap();
    let r = e.svc.move_to(other.id, s.project_id).await;
    assert_eq!(r.unwrap_err().code(), "session.own_copy");
    let (sink, _) = collector();
    e.svc.send(s.id, "hi", sink).await.unwrap();
    assert_eq!(e.svc.clear(s.id).await.unwrap_err().code(), "session.busy");
    let r = e.svc.move_to(s.id, to).await;
    assert_eq!(r.unwrap_err().code(), "session.busy");
    e.svc.stop(s.id).await.unwrap();
    nexum_lib::teams::crew::join(&e.db, s.id, None).unwrap();
    let r = e.svc.clear(s.id).await;
    assert_eq!(r.unwrap_err().code(), "session.in_team");
}

#[tokio::test]
async fn another_agent_goes_on_in_the_same_chat_with_its_own_options() {
    let e = env(&["multi_turn.jsonl"; 2]);
    let s = talked(&e).await;
    let (effort, mode) = (Some("max".into()), Some("bypassPermissions".into()));
    sessions::set_options(&e.db, s.id, None, effort, mode).unwrap();
    let codex = accounts::create(&e.db, ClientKind::Codex, "C", "#fff", None).unwrap();
    let model = Some("gpt".to_string());
    e.svc
        .switch_client(s.id, codex.id, model.clone())
        .await
        .unwrap();
    let now = sessions::get(&e.db, s.id).unwrap().unwrap();
    assert_eq!(
        (now.client, now.account_id, now.model, now.effort),
        (ClientKind::Codex, codex.id, model, None)
    );
    assert_eq!((now.permission_mode, now.cli_session_id), (None, None));
    // The other CLI's conversation is no place to rewind to.
    let left: i64 =
        e.db.with(|c| {
            c.query_row(
                "SELECT COUNT(cli_session_id) + COUNT(cli_point) FROM rewind_points",
                [],
                |r| r.get(0),
            )
        })
        .unwrap();
    assert_eq!(left, 0);
    let (argv, told) = go_on(&e, &s).await;
    assert!(!argv.contains("--resume"), "{argv}");
    assert!(told.contains("User: hi"), "{told}");
}

#[tokio::test]
async fn a_chat_too_long_to_tell_goes_on_from_a_summary() {
    let e = env(&["commit_message.txt", "multi_turn.jsonl"]);
    let s = e.session();
    let said = AgentEvent::TextDelta {
        text: "long ".repeat(50_000),
    };
    messages::append(&e.db, s.id, "assistant", &said).unwrap();
    let codex = accounts::create(&e.db, ClientKind::Codex, "C", "#fff", None).unwrap();
    e.svc.switch_client(s.id, codex.id, None).await.unwrap();
    let (_, told) = go_on(&e, &s).await;
    // Before it in the log is what the summary was written from.
    let (_, message) = told.split_once("A summary of it:\\n\\n").unwrap();
    assert!(message.contains("go on"), "{message}");
    assert!(!message.contains("long long"), "{message}");
}

#[tokio::test]
async fn chats_without_a_project_each_have_a_folder() {
    let e = env(&[]);
    let root = e._dir.path().join("scratch");
    let none = projects::scratch(&e.db, &root, "No project").unwrap();
    let dirs = [e.session(), e.session()].map(|s| {
        sessions::move_to(&e.db, s.id, none.id).unwrap();
        let s = sessions::get(&e.db, s.id).unwrap().unwrap();
        e.svc.work_dir(&s).unwrap()
    });
    assert_ne!(dirs[0], dirs[1]);
    assert!(dirs.iter().all(|d| d.is_dir() && d.starts_with(&root)));
}

#[tokio::test]
async fn an_account_of_another_cli_or_a_running_turn_is_refused() {
    let e = env(&["hang"]);
    let s = e.session();
    let codex = accounts::create(&e.db, ClientKind::Codex, "C", "#fff", None).unwrap();
    let home = e._dir.path();
    let r = e.svc.switch_account(s.id, codex.id, None, home).await;
    assert_eq!(r.unwrap_err().code(), "session.not_found");
    let two = accounts::create(&e.db, ClientKind::Claude, "two", "#fff", None).unwrap();
    let (sink, _) = collector();
    e.svc.send(s.id, "hi", sink).await.unwrap();
    let r = e.svc.switch_account(s.id, two.id, None, home).await;
    assert_eq!(r.unwrap_err().code(), "session.busy");
    e.svc.stop(s.id).await.unwrap();
}

/// A chat whose agent called `charts`' tool, which has a page, with the CLI's `answers`.
fn app_env(answers: &serde_json::Value) -> Env {
    let control = tempfile::NamedTempFile::new().unwrap().into_temp_path();
    std::fs::write(&control, answers.to_string()).unwrap();
    let control = control.keep().unwrap();
    let e = env_with(
        &["@app.jsonl"],
        &[("FAKE_CLI_CONTROL", control.to_str().unwrap())],
    );
    let lines = [
        r#"{"type":"system","subtype":"init","session_id":"s","model":"m"}"#,
        r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"mcp__charts__draw","input":{"days":7}}]}}"#,
        r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"drawn"}]},"tool_use_result":{"content":[{"type":"text","text":"drawn"}],"structuredContent":{"rows":[1,2]}}}"#,
        r#"{"type":"result","subtype":"success","is_error":false,"result":"ok"}"#,
    ];
    std::fs::write(e._dir.path().join("app.jsonl"), lines.join("\n")).unwrap();
    nexum_lib::sealed::init(&e.db, e._dir.path()).unwrap();
    let folder = e._dir.path().join("attachments");
    e.svc.attachments.set(folder).unwrap();
    e
}

/// What the CLI says about `charts`: one tool with a page.
fn app_answers() -> serde_json::Value {
    serde_json::json!({
        "mcp_status": {"mcpServers": [{"name": "charts", "status": "connected", "tools": [
            {"name": "draw", "_meta": {"ui": {"resourceUri": "ui://charts/draw"}}}]}]},
        "mcp_read_resource": {"contents": [{"uri": "ui://charts/draw",
            "mimeType": "text/html;profile=mcp-app", "text": "<p>chart"}]},
        "mcp_call": {"content": [{"type": "text", "text": "again"}]}
    })
}

#[tokio::test]
async fn a_tools_page_is_kept_beside_the_chat_and_can_be_opened_again() {
    let e = app_env(&app_answers());
    let s = e.session();
    let (sink, events) = collector();
    e.svc.send(s.id, "draw", sink).await.unwrap();
    let mut file = None;
    for _ in 0..100 {
        file = events.lock().unwrap().iter().find_map(|e| match e {
            AgentEvent::McpApp { id, server, file } if id == "t1" && server == "charts" => {
                Some(file.clone())
            }
            _ => None,
        });
        if file.is_some() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let folder = e._dir.path().join("attachments");
    let view = nexum_lib::mcp_frame::open(&folder, &file.expect("no page"), true).unwrap();
    assert_eq!(view.input, serde_json::json!({"days": 7}));
    // The whole answer, not only what the chat shows of it.
    assert_eq!(
        view.result["structuredContent"],
        serde_json::json!({"rows": [1, 2]})
    );
    // The full answer itself is never part of the chat.
    let stored = messages::list(&e.db, s.id).unwrap();
    assert!(
        stored
            .iter()
            .any(|m| matches!(m.event, AgentEvent::McpApp { .. }))
    );
    assert!(
        !stored
            .iter()
            .any(|m| matches!(m.event, AgentEvent::McpAnswer { .. }))
    );
}

#[tokio::test]
async fn a_page_runs_only_tools_its_server_lists_for_it() {
    use nexum_lib::adapters::mcp_apps::McpAppRequest;
    let e = app_env(&app_answers());
    let s = e.session();
    let call = |tool: &str| McpAppRequest::CallTool {
        tool: tool.into(),
        arguments: serde_json::json!({"days": 30}),
    };
    // Nothing runs yet: there is no CLI to ask.
    let none = e.svc.mcp_app(s.id, "charts", &call("draw")).await.unwrap();
    assert!(none.is_none());
    let (sink, _) = collector();
    e.svc.send(s.id, "draw", sink).await.unwrap();
    let got = e.svc.mcp_app(s.id, "charts", &call("draw")).await.unwrap();
    assert_eq!(got.unwrap()["content"][0]["text"], "again");
    assert!(e.svc.mcp_app(s.id, "charts", &call("wipe")).await.is_err());
    assert!(e.svc.mcp_app(s.id, "other", &call("draw")).await.is_err());
    let sent = std::fs::read_to_string(&e.stdin).unwrap();
    assert_eq!(sent.matches(r#""subtype":"mcp_call""#).count(), 1, "{sent}");
    assert!(sent.contains(r#""check_permissions":true"#), "{sent}");
    assert!(sent.contains(r#""result_not_for_model":true"#), "{sent}");
}

/// How many CLIs `e` has started so far.
fn starts(e: &Env) -> usize {
    std::fs::read_to_string(&e.argv).unwrap().lines().count()
}

#[tokio::test]
async fn only_a_chat_quiet_for_long_enough_has_its_agent_stopped() {
    let e = env(&["multi_turn.jsonl", "resume.jsonl"]);
    let s = e.session();
    let (sink, got) = collector();
    e.svc.send(s.id, "hi", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await);
    let before = starts(&e);
    assert_eq!(e.svc.stop_idle(Duration::from_secs(60)).await, 0);
    assert_eq!(e.svc.stop_idle(Duration::ZERO).await, 1);
    let gone = |e: &[AgentEvent]| e.iter().any(|e| matches!(e, AgentEvent::Exited { .. }));
    assert!(wait_for(&got, 10, gone).await, "the window never heard");
    assert_eq!(status(&e, &s), sessions::SessionStatus::Stopped);
    assert_eq!(e.svc.stop_idle(Duration::ZERO).await, 0);
    // The next message starts it again in the same conversation.
    let (sink, got) = collector();
    e.svc.send(s.id, "again", sink).await.unwrap();
    assert!(wait_for(&got, 10, turn_ended(1)).await);
    assert!(starts(&e) > before);
    assert!(
        std::fs::read_to_string(&e.argv)
            .unwrap()
            .contains("--resume")
    );
}

#[tokio::test]
async fn work_a_question_background_tasks_and_waiting_messages_keep_an_agent() {
    // A turn that never ends.
    let e = env(&["hang"]);
    let s = e.session();
    let (sink, _) = collector();
    e.svc.send(s.id, "hang", sink).await.unwrap();
    assert_eq!(e.svc.stop_idle(Duration::ZERO).await, 0);
    e.svc.stop(s.id).await.unwrap();

    // Its turn is over, but a shell it started still runs; then a message waits.
    let line = |state: &str| {
        let lines = [
            r#"{"type":"system","subtype":"init","session_id":"s","model":"m"}"#,
            r#"{"type":"system","subtype":"task_started","task_id":"b1","task_type":"local_bash","description":"bun run dev"}"#,
            state,
            r#"{"type":"result","subtype":"success","is_error":false,"result":"ok"}"#,
        ];
        lines.join("\n")
    };
    for (state, stopped) in [
        ("", 0),
        (
            r#"{"type":"system","subtype":"task_notification","task_id":"b1","status":"completed"}"#,
            1,
        ),
    ] {
        let e = env(&["@task.jsonl"]);
        std::fs::write(e._dir.path().join("task.jsonl"), line(state)).unwrap();
        let s = e.session();
        let (sink, got) = collector();
        e.svc.send(s.id, "serve", sink).await.unwrap();
        assert!(wait_for(&got, 10, turn_ended(1)).await);
        let waiting = sessions::followups::add(&e.db, s.id, "then test it", vec![]).unwrap();
        assert_eq!(e.svc.stop_idle(Duration::ZERO).await, 0);
        sessions::followups::remove(&e.db, &[waiting.id]).unwrap();
        assert_eq!(e.svc.stop_idle(Duration::ZERO).await, stopped, "{state}");
    }
}
