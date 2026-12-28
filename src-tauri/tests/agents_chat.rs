//! Chats with the agents behind the shared ACP adapter, Codex's app-server and
//! Pi's RPC, run against the `fake_cli` example. Codex's handshake and failed
//! turn are recorded from Codex 0.174.0 (signed out, empty folder); its full
//! turn follows that version's generated schema. Pi's are recordings from Orca
//! (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

mod common;

use common::fake_cli;
use nexum_lib::adapters::acp_agent::AcpAdapter;
use nexum_lib::adapters::agents::{AGENTS, Chat};
use nexum_lib::adapters::codex::CodexAdapter;
use nexum_lib::adapters::pi::PiAdapter;
use nexum_lib::adapters::{AccountRef, AgentAdapter, ClientKind, SpawnOptions, Spawned, Steer};
use nexum_lib::attachments::AttachmentRef;
use nexum_lib::events::{AgentEvent, Goal, GoalStatus, GoalStep, PermissionDecision};
use nexum_lib::sessions::fork::Fork;
use nexum_lib::sessions::service::{EventSink, SessionService};
use nexum_lib::sessions::{self, NewSession, SessionStatus};
use nexum_lib::storage::Db;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

/// An account of `client` in `dir`.
fn account(client: ClientKind, dir: &Path) -> AccountRef {
    AccountRef {
        id: uuid::Uuid::now_v7(),
        client,
        config_dir: Some(dir.to_path_buf()),
    }
}

/// The fake CLI's environment: replay `fixture`, log stdin and argv in `dir`.
fn env(fixture: &str, dir: &Path) -> Vec<(OsString, OsString)> {
    let fixture = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures")
        .join(fixture);
    vec![
        ("FAKE_CLI_MODE".into(), "acp".into()),
        ("FAKE_CLI_FIXTURE".into(), fixture.into_os_string()),
        ("FAKE_CLI_STDIN_LOG".into(), dir.join("stdin.log").into()),
        ("FAKE_CLI_ARGV_LOG".into(), dir.join("argv.log").into()),
    ]
}

/// Collects events until `stop` matches one (included), failing after 10 s.
async fn until(s: &mut Spawned, stop: impl Fn(&AgentEvent) -> bool) -> Vec<AgentEvent> {
    let mut seen = Vec::new();
    loop {
        let e = tokio::time::timeout(Duration::from_secs(10), s.events.recv())
            .await
            .unwrap_or_else(|_| panic!("timed out; saw {seen:?}"))
            .unwrap_or_else(|| panic!("stream ended; saw {seen:?}"));
        let done = stop(&e);
        seen.push(e);
        if done {
            return seen;
        }
    }
}

/// True for the end of a turn.
fn turn_end(e: &AgentEvent) -> bool {
    matches!(e, AgentEvent::TurnEnd { .. })
}

/// The streamed text in `events`.
fn text(events: &[AgentEvent]) -> String {
    events
        .iter()
        .filter_map(|e| match e {
            AgentEvent::TextDelta { text } => Some(text.as_str()),
            _ => None,
        })
        .collect()
}

/// Waits (up to 5 s) for a stdin line containing `needle`.
async fn logged(dir: &Path, needle: &str) -> bool {
    for _ in 0..100 {
        let log = std::fs::read_to_string(dir.join("stdin.log")).unwrap_or_default();
        if log.contains(needle) {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    false
}

/// A Codex chat replaying `fixture`.
async fn codex(fixture: &str, options: SpawnOptions) -> (Spawned, tempfile::TempDir) {
    let d = tempfile::tempdir().unwrap();
    let adapter = CodexAdapter {
        cli_override: Some(fake_cli()),
        extra_env: env(fixture, d.path()),
    };
    let s = adapter
        .spawn(&account(ClientKind::Codex, d.path()), d.path(), options)
        .await
        .expect("spawn");
    (s, d)
}

/// A Pi chat replaying `fixture`.
async fn pi(fixture: &str) -> (Spawned, tempfile::TempDir) {
    let d = tempfile::tempdir().unwrap();
    let adapter = PiAdapter {
        cli_override: Some(fake_cli()),
        extra_env: env(fixture, d.path()),
    };
    let s = adapter
        .spawn(
            &account(ClientKind::Pi, d.path()),
            d.path(),
            SpawnOptions::default(),
        )
        .await
        .expect("spawn");
    (s, d)
}

#[tokio::test]
async fn every_acp_agent_starts_with_its_own_arguments_and_folder() {
    for spec in AGENTS {
        let Chat::Acp(args) = spec.chat else { continue };
        let d = tempfile::tempdir().unwrap();
        let mut extra = env("opencode/acp_turn.jsonl", d.path());
        let vars: Vec<&str> = spec.env.iter().chain(spec.home).map(|(k, _)| *k).collect();
        extra.push(("FAKE_CLI_LOG_ENV".into(), vars.join(",").into()));
        let adapter = AcpAdapter {
            client: spec.client,
            cli_override: Some(fake_cli()),
            extra_env: extra,
        };
        let mut s = adapter
            .spawn(
                &account(spec.client, d.path()),
                d.path(),
                SpawnOptions::default(),
            )
            .await
            .unwrap_or_else(|e| panic!("{:?}: {e}", spec.client));
        s.session.send_message("hi", &[]).await.unwrap();
        let events = until(&mut s, turn_end).await;
        assert!(text(&events).contains("one"), "{:?}", spec.client);
        let argv = std::fs::read_to_string(d.path().join("argv.log")).unwrap();
        assert!(
            argv.starts_with(&args.join(" ")),
            "{:?}: {argv}",
            spec.client
        );
        for (k, v) in spec.env {
            assert!(
                argv.contains(&format!("{k}={v}")),
                "{:?}: {argv}",
                spec.client
            );
        }
        for (k, _) in spec.home {
            let dir = format!("{k}={}", d.path().display());
            assert!(argv.contains(&dir), "{:?}: {argv}", spec.client);
        }
    }
}

#[tokio::test]
async fn acp_modes_and_models_in_the_older_shape_are_offered_and_set() {
    let d = tempfile::tempdir().unwrap();
    let fixture = d.path().join("legacy.jsonl");
    std::fs::write(
        &fixture,
        concat!(
            r#"{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentCapabilities":{}}}"#, "\n",
            r#"{"jsonrpc":"2.0","id":2,"result":{"sessionId":"s1","modes":{"currentModeId":"default","availableModes":[{"id":"default","name":"Default"},{"id":"plan","name":"Plan"}]},"models":{"currentModelId":"m1","availableModels":[{"modelId":"m1","name":"M1"},{"modelId":"m2","name":"M2"}]}}}"#, "\n",
            r#"{"jsonrpc":"2.0","id":3,"result":{}}"#, "\n",
            r#"{"jsonrpc":"2.0","id":4,"result":{}}"#, "\n",
        ),
    )
    .unwrap();
    let mut extra = env("", d.path());
    extra[1].1 = fixture.into_os_string();
    let mut s = AcpAdapter {
        client: ClientKind::Gemini,
        cli_override: Some(fake_cli()),
        extra_env: extra,
    }
    .spawn(
        &account(ClientKind::Gemini, d.path()),
        d.path(),
        SpawnOptions {
            model: Some("m2".into()),
            permission_mode: Some("plan".into()),
            ..Default::default()
        },
    )
    .await
    .expect("spawn");
    let seen = until(&mut s, |e| matches!(e, AgentEvent::SessionStarted { .. })).await;
    let Some(AgentEvent::SessionStarted {
        model,
        models,
        modes,
        ..
    }) = seen.last()
    else {
        unreachable!()
    };
    assert_eq!(model.as_deref(), Some("m2"));
    assert_eq!(models, &["m1", "m2"]);
    assert_eq!(modes, &["default", "plan"]);
    assert!(
        logged(
            d.path(),
            r#""method":"session/set_model","params":{"sessionId":"s1","modelId":"m2"}"#
        )
        .await
    );
    assert!(logged(d.path(), r#""method":"session/set_mode""#).await);
}

#[tokio::test]
async fn codex_starts_a_thread_and_lists_its_visible_models() {
    let (mut s, d) = codex(
        "codex/app_turn.jsonl",
        SpawnOptions {
            model: Some("gpt-6.2-astra".into()),
            permission_mode: Some("read-only".into()),
            effort: Some("high".into()),
            ..Default::default()
        },
    )
    .await;
    let seen = until(&mut s, |e| matches!(e, AgentEvent::SessionStarted { .. })).await;
    let Some(AgentEvent::SessionStarted { models, modes, .. }) = seen.last() else {
        unreachable!()
    };
    assert_eq!(models, &["gpt-6.2-sol", "gpt-6.2-astra"]);
    assert_eq!(modes, &["read-only", "auto"]);
    assert!(logged(d.path(), r#""sandbox":"read-only""#).await);
    assert!(logged(d.path(), r#""model":"gpt-6.2-astra""#).await);
    assert!(logged(d.path(), r#""model_reasoning_effort":"high""#).await);
    let argv = std::fs::read_to_string(d.path().join("argv.log")).unwrap();
    assert!(argv.starts_with("app-server"), "{argv}");
}

/// The recorded turn with a question in place of its approval.
fn codex_question(d: &std::path::Path, secret: bool) -> String {
    codex_asks(
        d,
        serde_json::json!({"method": "item/tool/requestUserInput", "id": 0, "params": {
            "threadId": "id-1", "turnId": "id-2", "itemId": "ask_1", "isBlocking": true,
            "questions": [{"id": "db", "header": "DB", "question": "Which database?",
                "isOther": true, "isSecret": secret,
                "options": [{"label": "SQLite", "description": "One file"}]}]}}),
    )
}

/// The recorded turn with `request` in place of its approval.
fn codex_asks(d: &std::path::Path, request: serde_json::Value) -> String {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/codex/app_turn.jsonl");
    let lines: Vec<String> = std::fs::read_to_string(path)
        .unwrap()
        .lines()
        .map(|l| match l.contains("requestApproval") {
            true => request.to_string(),
            false => l.to_string(),
        })
        .collect();
    let file = d.join("ask.jsonl");
    std::fs::write(&file, lines.join("\n") + "\n").unwrap();
    file.to_str().unwrap().to_string()
}

#[tokio::test]
async fn a_codex_question_is_asked_and_answered_by_its_id() {
    let dir = tempfile::tempdir().unwrap();
    let (mut s, d) = codex(&codex_question(dir.path(), false), SpawnOptions::default()).await;
    s.session.send_message("go", &[]).await.unwrap();
    let ev = until(&mut s, turn_end).await;
    assert!(ev.iter().any(
        |e| matches!(e, AgentEvent::PermissionRequest { id, tool, input }
        if id == "ask_1" && tool == "AskUserQuestion"
            && input["questions"][0]["options"][0]["label"] == "SQLite")
    ));
    s.session
        .answer_question("ask_1", &[vec!["SQLite".into()]])
        .await
        .unwrap();
    assert!(
        logged(
            d.path(),
            r#"{"id":0,"result":{"answers":{"db":{"answers":["SQLite"]}}}}"#
        )
        .await
    );
}

#[tokio::test]
async fn what_a_codex_connector_asks_is_shown_and_answered() {
    let dir = tempfile::tempdir().unwrap();
    let ask = |schema: serde_json::Value| {
        codex_asks(
            dir.path(),
            serde_json::json!({"method": "mcpServer/elicitation/request", "id": 0, "params": {
                "threadId": "id-1", "turnId": null, "serverName": "tracker", "mode": "form",
                "_meta": null, "message": "Close it?", "requestedSchema": schema}}),
        )
    };
    let plain = ask(serde_json::json!({"type": "object", "properties": {}}));
    for (decision, action) in [
        (PermissionDecision::Allow, r#""action":"accept""#),
        (PermissionDecision::Deny, r#""action":"decline""#),
    ] {
        let (mut s, d) = codex(&plain, SpawnOptions::default()).await;
        s.session.send_message("go", &[]).await.unwrap();
        let ev = until(&mut s, turn_end).await;
        assert!(ev.iter().any(
            |e| matches!(e, AgentEvent::PermissionRequest { id, tool, .. }
            if id == "elicitation-0" && tool == "MCP: tracker")
        ));
        s.session
            .answer_permission("elicitation-0", decision)
            .await
            .unwrap();
        assert!(logged(d.path(), action).await);
    }
    // One that can't be shown is not the user's refusal.
    let number =
        ask(serde_json::json!({"type": "object", "properties": {"n": {"type": "number"}}}));
    let (mut s, d) = codex(&number, SpawnOptions::default()).await;
    s.session.send_message("go", &[]).await.unwrap();
    let ev = until(&mut s, turn_end).await;
    assert!(
        !ev.iter()
            .any(|e| matches!(e, AgentEvent::PermissionRequest { .. }))
    );
    assert!(logged(d.path(), r#""action":"cancel""#).await);
}

#[tokio::test]
async fn a_codex_question_for_a_secret_is_never_shown() {
    let dir = tempfile::tempdir().unwrap();
    let (mut s, d) = codex(&codex_question(dir.path(), true), SpawnOptions::default()).await;
    s.session.send_message("go", &[]).await.unwrap();
    let ev = until(&mut s, turn_end).await;
    assert!(
        !ev.iter()
            .any(|e| matches!(e, AgentEvent::PermissionRequest { .. }))
    );
    assert!(logged(d.path(), r#"{"id":0,"result":{"answers":{}}}"#).await);
}

#[tokio::test]
async fn codex_turn_maps_tools_diffs_text_and_limits() {
    let (mut s, d) = codex("codex/app_turn.jsonl", SpawnOptions::default()).await;
    s.session.send_message("go", &[]).await.unwrap();
    let ev = until(&mut s, turn_end).await;
    // Another thread's words (a subagent) never mix into this chat.
    assert_eq!(text(&ev), "Done");
    assert!(
        ev.iter()
            .any(|e| matches!(e, AgentEvent::ToolCall { id, name, input }
        if id == "call_1" && name == "Bash" && input["command"] == "ls")),
        "{ev:?}"
    );
    assert!(ev.iter().any(
        |e| matches!(e, AgentEvent::ToolResult { id, output, is_error: false }
        if id == "call_1" && output == "a.txt\n")
    ));
    let diffs: Vec<_> = ev
        .iter()
        .filter_map(|e| match e {
            AgentEvent::Diff { path, unified } => Some((path.clone(), unified.clone())),
            _ => None,
        })
        .collect();
    assert_eq!(diffs.len(), 2);
    assert_eq!(diffs[0].1, "@@ -1 +1 @@\n-old\n+new\n");
    assert_eq!(diffs[1].1, "@@ -0,0 +1,2 @@\n+one\n+two\n");
    assert!(
        ev.iter()
            .any(|e| matches!(e, AgentEvent::ToolCall { name, input, .. }
        if name == "update_plan" && input["plan"][0]["step"] == "List files"))
    );
    let usage = s.session.usage().expect("limits");
    assert_eq!(usage.five_hour_pct, Some(42.0));
    assert_eq!(usage.seven_day_pct, Some(7.0));
    let Some(AgentEvent::TurnEnd {
        is_error,
        duration_ms,
        context_tokens,
        context_window,
        ..
    }) = ev.last()
    else {
        unreachable!()
    };
    assert_eq!((*is_error, *duration_ms), (false, Some(1234)));
    assert_eq!(
        (*context_tokens, *context_window),
        (Some(450), Some(272_000))
    );
    // The approval card answers with Codex's own words, on the CLI's request id.
    s.session
        .answer_permission("call_1", PermissionDecision::AlwaysAllow)
        .await
        .unwrap();
    assert!(
        logged(
            d.path(),
            r#"{"id":0,"result":{"decision":"acceptForSession"}}"#
        )
        .await
    );
}

#[tokio::test]
async fn codex_failed_turn_reports_the_error_once() {
    let (mut s, _d) = codex("codex/app_signed_out.jsonl", SpawnOptions::default()).await;
    s.session.send_message("hi", &[]).await.unwrap();
    let ev = until(&mut s, turn_end).await;
    let errors: Vec<_> = ev
        .iter()
        .filter(|e| matches!(e, AgentEvent::Error { .. }))
        .collect();
    // Codex's five "Reconnecting…" notices are not errors of the turn.
    assert_eq!(errors.len(), 1, "{errors:?}");
    assert!(matches!(
        ev.last(),
        Some(AgentEvent::TurnEnd { is_error: true, .. })
    ));
}

#[tokio::test]
async fn pi_turn_maps_tools_and_text() {
    let (mut s, d) = pi("pi/rpc_turn.jsonl").await;
    let seen = until(&mut s, |e| matches!(e, AgentEvent::SessionStarted { .. })).await;
    let Some(AgentEvent::SessionStarted { model, models, .. }) = seen.last() else {
        unreachable!()
    };
    assert!(
        model.as_deref().is_some_and(|m| m.contains('/')),
        "{model:?}"
    );
    assert_eq!(models.len(), 3);
    s.session.send_message("go", &[]).await.unwrap();
    let ev = until(&mut s, turn_end).await;
    assert!(
        ev.iter()
            .any(|e| matches!(e, AgentEvent::ToolCall { name, input, .. }
        if name == "bash" && input["command"].is_string()))
    );
    assert!(ev.iter().any(|e| matches!(
        e,
        AgentEvent::ToolResult {
            is_error: false,
            ..
        }
    )));
    assert!(text(&ev).contains("STEER_CONSUMED"), "{}", text(&ev));
    assert!(matches!(
        ev.last(),
        Some(AgentEvent::TurnEnd {
            is_error: false,
            ..
        })
    ));
    let argv = std::fs::read_to_string(d.path().join("argv.log")).unwrap();
    assert!(argv.starts_with("--mode rpc"), "{argv}");
}

#[tokio::test]
async fn pi_refused_prompt_ends_the_turn_with_its_reason() {
    let (mut s, _d) = pi("pi/rpc_signed_out.jsonl").await;
    s.session.send_message("go", &[]).await.unwrap();
    let ev = until(&mut s, turn_end).await;
    assert!(
        ev.iter()
            .any(|e| matches!(e, AgentEvent::Error { message } if message.contains("/login")))
    );
    assert!(matches!(
        ev.last(),
        Some(AgentEvent::TurnEnd { is_error: true, .. })
    ));
}

#[tokio::test]
async fn pi_extension_questions_become_cards_or_are_cancelled() {
    let (mut s, d) = pi("pi/rpc_dialogs.jsonl").await;
    s.session.send_message("/qa-dialogs", &[]).await.unwrap();
    let ev = until(&mut s, |e| {
        matches!(e, AgentEvent::PermissionRequest { .. })
    })
    .await;
    let Some(AgentEvent::PermissionRequest { id, .. }) = ev.last() else {
        unreachable!()
    };
    s.session
        .answer_permission(id, PermissionDecision::Allow)
        .await
        .unwrap();
    assert!(logged(d.path(), r#""confirmed":true"#).await);
    // A list or a text box has no card yet: Pi is told nobody answered.
    assert!(logged(d.path(), r#""cancelled":true"#).await);
}

#[tokio::test]
async fn a_missing_cli_is_reported_as_missing() {
    let d = tempfile::tempdir().unwrap();
    let err = CodexAdapter {
        cli_override: Some(d.path().join("nope")),
        extra_env: vec![],
    }
    .spawn(
        &account(ClientKind::Codex, d.path()),
        d.path(),
        SpawnOptions::default(),
    )
    .await
    .err()
    .expect("no CLI");
    assert!(err.to_string().contains("not found"), "{err}");
}

/// A Codex or ACP chat with a CLI conversation, on a service driving `fixture`.
fn service(
    client: ClientKind,
    fixture: &str,
) -> (SessionService, Arc<Db>, Uuid, tempfile::TempDir) {
    let d = tempfile::tempdir().unwrap();
    let db = Arc::new(Db::open(&d.path().join("n.db"), &[7; 32]).unwrap());
    let extra_env = env(fixture, d.path());
    let factory = Arc::new(move |client: ClientKind| {
        let (cli_override, extra_env) = (Some(fake_cli()), extra_env.clone());
        Ok(match client {
            ClientKind::Codex => Box::new(CodexAdapter {
                cli_override,
                extra_env,
            }) as Box<dyn AgentAdapter>,
            _ => Box::new(AcpAdapter {
                client,
                cli_override,
                extra_env,
            }),
        })
    });
    let folder = d.path().join("project");
    std::fs::create_dir_all(&folder).unwrap();
    let project = nexum_lib::projects::add(&db, &folder).unwrap();
    let account = nexum_lib::accounts::create(&db, client, "Work", "#fff", None).unwrap();
    let new = NewSession {
        repos: Vec::new(),
        project_id: project.id,
        account_id: account.id,
        client,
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
    };
    let session = sessions::create(&db, new).unwrap();
    sessions::set_cli_session_id(&db, session.id, Some("old")).unwrap();
    (SessionService::new(db.clone(), factory), db, session.id, d)
}

/// A fork that must be the CLI's own copy.
fn exact() -> Fork {
    Fork {
        exact: true,
        ..Fork::default()
    }
}

#[tokio::test]
async fn a_codex_fork_is_a_copy_the_cli_made() {
    let (svc, _db, id, d) = service(ClientKind::Codex, "codex/app_turn.jsonl");
    let fork = svc.fork(id, exact()).await.unwrap();
    assert!(fork.cli_session_id.is_some_and(|c| c != "old"));
    assert!(logged(d.path(), r#""method":"thread/fork""#).await);
    // The copy opens in the terminal under its own id; the original keeps its own.
    let launch = svc.open_cli(fork.id, None).await.unwrap();
    assert_eq!(launch.spec.args[0], "resume");
    assert_ne!(launch.spec.args[1], "old");
}

#[tokio::test]
async fn an_agent_that_cannot_copy_is_not_forked_exactly() {
    let d = tempfile::tempdir().unwrap();
    let fixture = d.path().join("nofork.jsonl");
    std::fs::write(
        &fixture,
        concat!(
            r#"{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentCapabilities":{}}}"#,
            "\n",
            r#"{"jsonrpc":"2.0","id":2,"error":{"code":-32601,"message":"no"}}"#,
            "\n",
        ),
    )
    .unwrap();
    let (svc, db, id, _d) = service(ClientKind::Gemini, fixture.to_str().unwrap());
    let project = sessions::get(&db, id).unwrap().unwrap().project_id;
    assert_eq!(
        svc.fork(id, exact()).await.unwrap_err().code(),
        "session.no_copy"
    );
    assert_eq!(sessions::list(&db, project).unwrap().len(), 1);
    // A plain fork still works: the UI briefs it with a summary.
    assert_eq!(
        svc.fork(id, Fork::default()).await.unwrap().cli_session_id,
        None
    );
}

#[tokio::test]
async fn a_first_terminal_only_names_the_conversation_for_claude() {
    let (svc, db, id, _d) = service(ClientKind::Codex, "codex/app_turn.jsonl");
    sessions::set_cli_session_id(&db, id, None).unwrap();
    svc.open_cli(id, None).await.unwrap();
    assert_eq!(
        sessions::get(&db, id).unwrap().unwrap().cli_session_id,
        None
    );
}

/// Writes a fixture made of `blocks`, one per request, and returns its path.
fn blocks(dir: &Path, blocks: &[String]) -> String {
    let path = dir.join("fixture.jsonl");
    std::fs::write(&path, blocks.join("\n---\n")).unwrap();
    path.display().to_string()
}

/// The first `n` blocks of a recorded fixture.
fn recorded(name: &str, n: usize) -> Vec<String> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures")
        .join(name);
    let all = std::fs::read_to_string(path).unwrap();
    all.split("\n---\n").take(n).map(String::from).collect()
}

#[tokio::test]
async fn codex_takes_a_message_into_the_running_turn() {
    let d = tempfile::tempdir().unwrap();
    let mut all = recorded("codex/app_turn.jsonl", 3);
    let turn = |s: &str| {
        format!(r#"{{"turn":{{"id":"t1","status":"{s}","items":[]}},"threadId":"id-1"}}"#)
    };
    all.push(format!(
        "{{\"id\":1,\"result\":{}}}\n{{\"method\":\"turn/started\",\"params\":{}}}",
        turn("inProgress"),
        turn("inProgress")
    ));
    all.push(format!(
        "{{\"id\":1,\"result\":{{\"turnId\":\"t1\"}}}}\n{{\"method\":\"turn/completed\",\"params\":{}}}",
        turn("completed")
    ));
    let fixture = blocks(d.path(), &all);
    let (mut s, dir) = codex(&fixture, SpawnOptions::default()).await;
    s.session.send_message("go", &[]).await.unwrap();
    assert_eq!(
        s.session.steer("also this", &[]).await.unwrap(),
        Steer::Joined
    );
    assert!(logged(dir.path(), r#""method":"turn/steer""#).await);
    assert!(logged(dir.path(), r#""expectedTurnId":"t1""#).await);
    // Where the conversation stands then, for "Rewind to here".
    let events = until(&mut s, turn_end).await;
    assert!(events.contains(&AgentEvent::Point { id: "t1".into() }));
}

#[tokio::test]
async fn a_rewound_codex_copy_ends_at_a_turn() {
    let options = SpawnOptions {
        resume: Some("old".into()),
        fork: true,
        at: Some("t1".into()),
        ..Default::default()
    };
    let (_s, dir) = codex("codex/app_turn.jsonl", options).await;
    let log = std::fs::read_to_string(dir.path().join("stdin.log")).unwrap();
    assert!(log.contains(r#""method":"thread/fork""#), "{log}");
    assert!(log.contains(r#""lastTurnId":"t1""#), "{log}");
}

/// A Codex chat that starts working on "go" and is then given a goal, which `status` tells of.
fn codex_goal(d: &std::path::Path, more: &str) -> String {
    let mut all = recorded("codex/app_turn.jsonl", 3);
    all.push(
        r#"{"id":1,"result":{"turn":{"id":"t1","status":"inProgress","items":[]}}}
{"method":"turn/started","params":{"threadId":"id-1","turn":{"id":"t1"}}}"#
            .into(),
    );
    all.push(format!(
        r#"{{"id":1,"result":{{}}}}
{{"method":"thread/goal/updated","params":{{"threadId":"id-1","turnId":null,"goal":{{"threadId":"id-1","objective":"all green","status":"active","tokenBudget":null,"tokensUsed":84000,"timeUsedSeconds":720,"createdAt":1,"updatedAt":2}}}}}}{more}"#
    ));
    blocks(d, &all)
}

#[tokio::test]
async fn codex_takes_a_goal_and_tells_how_it_goes() {
    let d = tempfile::tempdir().unwrap();
    let cleared = r#"
{"method":"thread/goal/cleared","params":{"threadId":"id-1"}}"#;
    let fixture = codex_goal(d.path(), cleared);
    let (mut s, dir) = codex(&fixture, SpawnOptions::default()).await;
    s.session.send_message("go", &[]).await.unwrap();
    s.session
        .goal(GoalStep::Set("all green".into()))
        .await
        .unwrap();
    assert!(logged(dir.path(), r#""method":"thread/goal/set""#).await);
    assert!(logged(dir.path(), r#""origin":"user""#).await);
    let events = until(&mut s, |e| *e == AgentEvent::Goal { goal: None }).await;
    let goal = Goal {
        objective: "all green".into(),
        status: GoalStatus::Active,
        tokens_used: 84_000,
        time_used_seconds: 720,
    };
    assert!(events.contains(&AgentEvent::Goal { goal: Some(goal) }));
}

/// Codex goes on by itself after the turn it was asked for: the chat is at work again, and Stop
/// pauses the goal first.
#[tokio::test]
async fn a_goal_keeps_the_chat_at_work_until_stopped() {
    let d = tempfile::tempdir().unwrap();
    let more = r#"
{"method":"turn/completed","params":{"threadId":"id-1","turn":{"id":"t1","status":"completed"}}}
{"method":"turn/started","params":{"threadId":"id-1","turn":{"id":"t2"}}}"#;
    let fixture = codex_goal(d.path(), more);
    let (svc, db, id, dir) = service(ClientKind::Codex, &fixture);
    let mut feed = svc.subscribe();
    svc.send(id, "/goal all green", std::sync::Arc::new(|_| {}))
        .await
        .unwrap();
    let wait = async { while feed.recv().await.unwrap().1 != AgentEvent::TurnStarted {} };
    tokio::time::timeout(std::time::Duration::from_secs(10), wait)
        .await
        .expect("the second turn is told");
    assert!(svc.pursues(id));
    let status = || sessions::get(&db, id).unwrap().unwrap().status;
    assert_eq!(status(), SessionStatus::Running);
    svc.stop(id).await.unwrap();
    assert!(!svc.pursues(id));
    assert!(logged(dir.path(), r#""status":"paused""#).await);
    assert_eq!(status(), SessionStatus::Stopped);
    // Neither is part of the history.
    let kept = nexum_lib::sessions::messages::list(&db, id).unwrap();
    assert!(
        !kept
            .iter()
            .any(|m| matches!(m.event, AgentEvent::TurnStarted | AgentEvent::Goal { .. }))
    );
}

#[tokio::test]
async fn codex_starts_a_turn_when_the_running_one_takes_no_message() {
    let d = tempfile::tempdir().unwrap();
    let mut all = recorded("codex/app_turn.jsonl", 3);
    let started = r#"{"id":1,"result":{"turn":{"id":"t1","status":"inProgress","items":[]}}}"#;
    all.push(started.into());
    all.push(r#"{"id":1,"error":{"code":-32600,"message":"no active turn to steer"}}"#.into());
    all.push(started.replace("t1", "t2"));
    let fixture = blocks(d.path(), &all);
    let (mut s, dir) = codex(&fixture, SpawnOptions::default()).await;
    s.session.send_message("go", &[]).await.unwrap();
    assert_eq!(s.session.steer("next", &[]).await.unwrap(), Steer::OwnTurn);
    let log = std::fs::read_to_string(dir.path().join("stdin.log")).unwrap();
    assert_eq!(log.matches("turn/start\"").count(), 2, "{log}");
}

#[tokio::test]
async fn pi_takes_a_message_into_the_running_turn() {
    let d = tempfile::tempdir().unwrap();
    let mut all = recorded("pi/rpc_turn.jsonl", 2);
    let reply = r#"{"id":"q","type":"response","command":"prompt","success":true,"data":{"disposition":"started"}}"#;
    all.push(format!("{reply}\n{{\"type\":\"agent_start\"}}"));
    all.push(format!("{reply}\n{{\"type\":\"agent_end\"}}"));
    let fixture = blocks(d.path(), &all);
    let (mut s, dir) = pi(&fixture).await;
    s.session.send_message("go", &[]).await.unwrap();
    assert!(logged(dir.path(), "go").await);
    assert_eq!(
        s.session.steer("also this", &[]).await.unwrap(),
        Steer::Joined
    );
    assert!(logged(dir.path(), r#""streamingBehavior":"steer""#).await);
    until(&mut s, turn_end).await;
}

#[tokio::test]
async fn a_message_the_running_cli_refuses_leaves_no_turn_open() {
    let d = tempfile::tempdir().unwrap();
    let mut all = recorded("codex/app_turn.jsonl", 3);
    let turn = |s: &str| {
        format!(r#"{{"turn":{{"id":"t1","status":"{s}","items":[]}},"threadId":"id-1"}}"#)
    };
    all.push(format!(
        "{{\"id\":1,\"result\":{}}}\n{{\"method\":\"turn/started\",\"params\":{}}}",
        turn("inProgress"),
        turn("inProgress")
    ));
    all.push(format!(
        "{{\"id\":1,\"result\":{{\"turnId\":\"t1\"}}}}\n{{\"method\":\"turn/completed\",\"params\":{}}}",
        turn("completed")
    ));
    // Two turns: the first ends by itself, the second with the message sent into it.
    all.insert(
        3,
        format!(
            "{{\"id\":1,\"result\":{}}}\n{{\"method\":\"turn/completed\",\"params\":{}}}",
            turn("inProgress"),
            turn("completed")
        ),
    );
    let (svc, db, id, dir) = service(ClientKind::Codex, &blocks(d.path(), &all));
    let status = || sessions::get(&db, id).unwrap().unwrap().status;
    let ended = async || {
        for _ in 0..250 {
            if status() != SessionStatus::Running {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        status()
    };
    // Codex reads no PDF.
    let path = dir.path().join("a.pdf");
    std::fs::write(&path, "%PDF").unwrap();
    let pdf = AttachmentRef {
        name: "a.pdf".into(),
        mime: "application/pdf".into(),
        path: Some(path),
    };
    let nowhere = || -> EventSink { Arc::new(|_| {}) };
    svc.send(id, "hi", nowhere()).await.unwrap();
    assert_eq!(ended().await, SessionStatus::Idle);
    // Nothing runs: as when a CLI doesn't start.
    let refused = svc.send_with(id, "read", vec![pdf.clone()], nowhere());
    assert!(refused.await.is_err());
    assert_eq!(status(), SessionStatus::Error);
    svc.send(id, "go", nowhere()).await.unwrap();
    let refused = svc.send_with(id, "read", vec![pdf], nowhere());
    assert!(refused.await.is_err());
    // The turn it was sent into goes on, and its end is the end of all.
    assert_eq!(status(), SessionStatus::Running);
    svc.send(id, "also this", nowhere()).await.unwrap();
    assert_eq!(ended().await, SessionStatus::Idle);
    svc.shutdown_all().await;
}

#[tokio::test]
async fn codex_tells_of_a_question_it_took_back() {
    let d = tempfile::tempdir().unwrap();
    let mut all = recorded("codex/app_turn.jsonl", 3);
    let lines = [
        r#"{"id":1,"result":{"turn":{"id":"t1","status":"inProgress","items":[]}}}"#,
        r#"{"id":7,"method":"item/commandExecution/requestApproval","params":{"threadId":"id-1","itemId":"i1","command":"ls"}}"#,
        r#"{"method":"serverRequest/resolved","params":{"threadId":"id-1","requestId":7}}"#,
    ];
    all.push(lines.join("\n"));
    let (mut s, _dir) = codex(&blocks(d.path(), &all), SpawnOptions::default()).await;
    s.session.send_message("go", &[]).await.unwrap();
    let told = |e: &AgentEvent| matches!(e, AgentEvent::PermissionAnswered { .. });
    let events = until(&mut s, told).await;
    assert!(matches!(
        events.last(),
        Some(AgentEvent::PermissionAnswered { id, decision: PermissionDecision::Deny, .. }) if id == "i1"
    ));
}
