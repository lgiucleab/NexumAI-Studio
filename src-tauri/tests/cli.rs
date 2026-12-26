//! What the `nexum` command does, against the fake CLI: worktrees, chats, and whose project.

mod common;

use nexum_lib::adapters::claude::ClaudeAdapter;
use nexum_lib::adapters::{AgentAdapter, ClientKind};
use nexum_lib::cli::args::parse;
use nexum_lib::cli::run::{Answer, Caller, Desk};
use nexum_lib::commands::Ready;
use nexum_lib::events::AgentEvent;
use nexum_lib::sessions::messages;
use nexum_lib::storage::Db;
use nexum_lib::teams::crew::{self, WorkerState};
use nexum_lib::{accounts, projects, sessions};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use uuid::Uuid;

/// A project (a git repository) with an account whose CLI plays `fixture`.
struct Env {
    dir: tempfile::TempDir,
    ready: Ready,
}

fn env(fixture: &str) -> Env {
    let dir = tempfile::tempdir().unwrap();
    let db = Arc::new(Db::open(&dir.path().join("n.db"), &[7; 32]).unwrap());
    let file = match fixture {
        "hang" => "hang".into(),
        name => common::claude_fixture(name).display().to_string(),
    };
    let extra: Vec<(OsString, OsString)> = vec![
        ("FAKE_CLI_FIXTURE".into(), file.into()),
        ("FAKE_CLI_COUNTER".into(), dir.path().join("count").into()),
        ("FAKE_CLI_STDIN_LOG".into(), dir.path().join("stdin").into()),
    ];
    let adapters = Arc::new(move |_: ClientKind| {
        Ok(Box::new(ClaudeAdapter {
            cli_override: Some(common::fake_cli()),
            extra_env: extra.clone(),
        }) as Box<dyn AgentAdapter>)
    });
    let folder = dir.path().join("project");
    std::fs::create_dir(&folder).unwrap();
    git(&folder, &["init", "-q"]);
    std::fs::write(folder.join("a.txt"), "a").unwrap();
    git(&folder, &["add", "."]);
    git(&folder, &["commit", "-qm", "a"]);
    projects::add(&db, &folder).unwrap();
    accounts::create(&db, ClientKind::Claude, "Work", "#fff", None).unwrap();
    let ready = Ready::over(db, dir.path(), adapters);
    Env { dir, ready }
}

/// Runs git in `folder` as a test user.
fn git(folder: &Path, args: &[&str]) {
    let ok = std::process::Command::new("git")
        .current_dir(folder)
        .args(["-c", "user.name=T", "-c", "user.email=t@example.com"])
        .args(args)
        .status()
        .unwrap();
    assert!(ok.success());
}

impl Env {
    /// Runs a command line in `cwd`, from `chat`.
    async fn from(&self, chat: Option<Uuid>, cwd: PathBuf, line: &str) -> Result<Answer, String> {
        let desk = Desk {
            svc: &self.ready.sessions,
            db: &self.ready.db,
            data_dir: &self.ready.data_dir,
            sink: &|_| Arc::new(|_: &AgentEvent| {}),
            changed: &|_| {},
        };
        let command = parse(&shell_words::split(line).unwrap()).unwrap().0;
        desk.run(&Caller { chat, cwd }, command).await
    }

    /// Runs a command line in the project's folder.
    async fn run(&self, line: &str) -> Result<Answer, String> {
        self.from(None, self.dir.path().join("project"), line).await
    }

    /// Waits until the CLI was told `text`: it writes that down only after the send is done.
    async fn hears(&self, text: &str) {
        for _ in 0..100 {
            if self.told().contains(text) {
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        panic!("not told {text}: {}", self.told());
    }

    /// Everything the CLI was told.
    fn told(&self) -> String {
        std::fs::read_to_string(self.dir.path().join("stdin")).unwrap_or_default()
    }
}

/// The id a command answered.
fn id(a: &Answer) -> Uuid {
    a.json["id"].as_str().unwrap().parse().unwrap()
}

#[tokio::test]
async fn a_worktree_is_made_its_agent_started_and_waited_for() {
    let e = env("multi_turn.jsonl");
    let made = e
        .run("worktree create --name fix-login --agent claude 'Fix the login'")
        .await
        .unwrap();
    let chat = sessions::get(&e.ready.db, id(&made)).unwrap().unwrap();
    assert!(chat.worktree_path.as_ref().unwrap().is_dir());
    // Asks before edits, like any new chat.
    assert_eq!(chat.permission_mode, None);
    let read = e.run("chat wait fix-login --timeout 20").await.unwrap();
    assert_eq!(read.json["state"], "done");
    assert!(!read.json["reply"].as_str().unwrap().is_empty());
    e.hears("Fix the login").await;

    e.run("chat send fix-login 'Run the tests again'")
        .await
        .unwrap();
    e.hears("Run the tests again").await;
    let listed = e.run("worktree list").await.unwrap();
    assert!(listed.text.starts_with("fix-login  claude"));
    e.ready.sessions.shutdown_all().await;
}

#[tokio::test]
async fn a_worktree_asked_for_by_a_chat_is_nested_under_it() {
    let e = env("multi_turn.jsonl");
    let first = id(&e.run("worktree create --name first").await.unwrap());
    // From outside every project: the chat tells which one.
    let away = e.dir.path().to_path_buf();
    let second = e
        .from(Some(first), away.clone(), "worktree create --name second")
        .await
        .unwrap();
    let second = sessions::get(&e.ready.db, id(&second)).unwrap().unwrap();
    assert_eq!(second.nest_parent_id, Some(first));
    // Inside a worktree, which is outside the project's folder.
    let inside = second.worktree_path.unwrap();
    let all = e.from(None, inside, "chat list").await.unwrap();
    assert_eq!(all.json.as_array().unwrap().len(), 2);
    let why = e.from(None, away, "chat list").await.unwrap_err();
    assert!(why.contains("--project"), "{why}");
    let why = e
        .from(Some(first), e.dir.path().into(), "chat send first hi")
        .await
        .unwrap_err();
    assert!(why.contains("you are in"), "{why}");
}

#[tokio::test]
async fn a_name_two_chats_have_is_not_guessed_and_a_busy_one_is_not_waited_for_forever() {
    let e = env("hang");
    let one = id(&e.run("worktree create --name twin go").await.unwrap());
    e.run("worktree create --name twin").await.unwrap();
    let why = e.run("chat read twin").await.unwrap_err();
    assert!(why.contains(&one.to_string()), "{why}");
    let why = e
        .run(&format!("chat wait {one} --timeout 0"))
        .await
        .unwrap_err();
    assert!(why.contains("still working"), "{why}");
    let why = e.run("chat read nobody").await.unwrap_err();
    assert!(why.contains("no chat called"), "{why}");
    let why = e
        .run("worktree create --name x --agent codex")
        .await
        .unwrap_err();
    assert!(why.contains("no account"), "{why}");
    e.ready.sessions.shutdown_all().await;
}

/// A coordinator with its goal sent, and the chat it is.
async fn coordinator(e: &Env) -> Uuid {
    let account = accounts::list(&e.ready.db).unwrap()[0].clone();
    let new = crew::NewCoordinator {
        project_id: projects::list(&e.ready.db).unwrap()[0].id,
        account_id: account.id,
        name: "Release".into(),
        goal: "Get the release ready".into(),
        permission_mode: None,
    };
    let sink = |_| Arc::new(|_: &AgentEvent| {}) as nexum_lib::sessions::service::EventSink;
    let r = &e.ready;
    crew::create(&r.sessions, &r.db, &r.data_dir, &sink, new)
        .await
        .unwrap()
        .id
}

/// Stores the end of one more turn of `chat`.
fn turn_ends(db: &Db, chat: Uuid) {
    let end = serde_json::json!({"type": "turn_end", "cost_usd": null, "is_error": false});
    let end: AgentEvent = serde_json::from_value(end).unwrap();
    messages::append(db, chat, "assistant", &end).unwrap();
}

/// Waits until `chat` works no more.
async fn settled(e: &Env, chat: Uuid) {
    let line = format!("chat wait {chat} --timeout 20");
    e.run(&line).await.unwrap();
}

#[tokio::test]
async fn a_coordinator_starts_workers_from_its_branch_and_hears_their_reports() {
    let e = env("multi_turn.jsonl");
    let boss = coordinator(&e).await;
    // Its agent is told how to work with workers; the chat shows only the goal.
    settled(&e, boss).await;
    let told = e.told();
    assert!(told.contains("nexum worker start") && told.contains("Get the release ready"));
    let work = sessions::get(&e.ready.db, boss).unwrap().unwrap();
    let folder = work.worktree_path.clone().unwrap();
    std::fs::write(folder.join("b.txt"), "b").unwrap();
    git(&folder, &["add", "."]);
    git(&folder, &["commit", "-qm", "b"]);

    let made = e
        .from(
            Some(boss),
            folder.clone(),
            "worker start --name changelog 'Write it'",
        )
        .await
        .unwrap();
    let worker = id(&made);
    let chat = sessions::get(&e.ready.db, worker).unwrap().unwrap();
    assert_eq!(chat.nest_parent_id, Some(boss));
    // It starts from what the coordinator has committed.
    assert!(chat.worktree_path.as_ref().unwrap().join("b.txt").is_file());
    settled(&e, worker).await;
    e.hears("QUESTION:").await;
    let all = crew::list(&e.ready.sessions, &e.ready.db, boss).unwrap();
    assert_eq!(all.len(), 1);
    assert_eq!(
        (all[0].session_id, all[0].state),
        (worker, WorkerState::Done)
    );

    let sink = |_| Arc::new(|_: &AgentEvent| {}) as nexum_lib::sessions::service::EventSink;
    let r = &e.ready;
    assert!(
        crew::report(&r.sessions, &r.db, &sink, worker)
            .await
            .unwrap()
    );
    let heard = messages::list(&r.db, boss).unwrap();
    assert!(heard.iter().any(|m| matches!(
        &m.event,
        AgentEvent::UserMessage { text, .. } if text.contains("\"changelog\" is done")
    )));
    // The same turn is told once: a CLI that ends later is no news, and neither is one the
    // user stops.
    assert!(
        !crew::report(&r.sessions, &r.db, &sink, worker)
            .await
            .unwrap()
    );
    r.sessions.stop(worker).await.unwrap();
    turn_ends(&r.db, worker);
    assert!(
        !crew::report(&r.sessions, &r.db, &sink, worker)
            .await
            .unwrap()
    );
    // Neither a coordinator nor a plain chat has anyone to report to.
    assert!(!crew::report(&r.sessions, &r.db, &sink, boss).await.unwrap());
    // A worker has no workers.
    let why = e
        .from(Some(worker), folder, "worker start --name more 'x'")
        .await
        .unwrap_err();
    assert!(why.contains("worker"), "{why}");
    let why = e.run("worker start --name more 'x'").await.unwrap_err();
    assert!(why.contains("inside a chat"), "{why}");
    e.ready.sessions.shutdown_all().await;
}

#[tokio::test]
async fn a_workers_question_reaches_the_coordinator_and_reports_have_an_end() {
    let e = env("multi_turn.jsonl");
    let boss = coordinator(&e).await;
    settled(&e, boss).await;
    let folder = e.dir.path().to_path_buf();
    let made = e
        .from(Some(boss), folder, "worker start --name docs 'Update'")
        .await
        .unwrap();
    let worker = id(&made);
    settled(&e, worker).await;
    let r = &e.ready;
    let said = AgentEvent::TextDelta {
        text: "\nTwo pages are left.\nQUESTION: keep the old page?\n".into(),
    };
    messages::append(&r.db, worker, "assistant", &said).unwrap();
    let all = crew::list(&r.sessions, &r.db, boss).unwrap();
    assert_eq!(all[0].state, WorkerState::Asks);
    assert_eq!(all[0].question.as_deref(), Some("keep the old page?"));
    let sink = |_| Arc::new(|_: &AgentEvent| {}) as nexum_lib::sessions::service::EventSink;
    assert!(
        crew::report(&r.sessions, &r.db, &sink, worker)
            .await
            .unwrap()
    );
    r.sessions.stop(boss).await.unwrap();
    // A turn that ended badly is not called done, whatever was said before.
    let bad: AgentEvent =
        serde_json::from_value(serde_json::json!({"type": "limit", "message": "used up"})).unwrap();
    messages::append(&r.db, worker, "assistant", &bad).unwrap();
    let all = crew::list(&r.sessions, &r.db, boss).unwrap();
    assert_eq!(all[0].state, WorkerState::Failed);
    assert!(
        crew::report(&r.sessions, &r.db, &sink, worker)
            .await
            .unwrap()
    );
    r.sessions.stop(boss).await.unwrap();
    let heard = messages::list(&r.db, boss).unwrap();
    assert!(heard.iter().any(|m| matches!(
        &m.event,
        AgentEvent::UserMessage { text, .. } if text.contains("usage limit")
    )));
    let mut sent = 2;
    turn_ends(&r.db, worker);
    while crew::report(&r.sessions, &r.db, &sink, worker)
        .await
        .unwrap()
    {
        sent += 1;
        assert!(sent <= crew::MAX_REPORTS);
        // The recording has only so many turns; a new process starts it over.
        r.sessions.stop(boss).await.unwrap();
        turn_ends(&r.db, worker);
    }
    assert_eq!(sent, crew::MAX_REPORTS);
    let heard = messages::list(&r.db, boss).unwrap();
    assert!(heard.iter().any(|m| matches!(
        &m.event,
        AgentEvent::UserMessage { text, .. } if text.contains("asks: keep the old page?")
    )));
    r.sessions.shutdown_all().await;
}

#[tokio::test]
async fn a_report_waits_while_the_coordinator_is_open_in_the_terminal() {
    let e = env("multi_turn.jsonl");
    let boss = coordinator(&e).await;
    settled(&e, boss).await;
    let folder = e.dir.path().to_path_buf();
    let made = e
        .from(Some(boss), folder, "worker start --name docs 'Update'")
        .await
        .unwrap();
    let worker = id(&made);
    settled(&e, worker).await;
    let r = &e.ready;
    let sink = |_| Arc::new(|_: &AgentEvent| {}) as nexum_lib::sessions::service::EventSink;
    let heard = || {
        let all = messages::list(&r.db, boss).unwrap();
        all.iter()
            .filter(|m| {
                matches!(&m.event, AgentEvent::UserMessage { text, .. }
                    if text.contains("\"docs\" is done"))
            })
            .count()
    };
    r.sessions.open_cli(boss, None).await.unwrap();
    assert!(
        crew::report(&r.sessions, &r.db, &sink, worker)
            .await
            .unwrap()
    );
    crew::deliver_waiting(&r.sessions, &r.db, &sink, None).await;
    assert_eq!(heard(), 0);
    r.sessions
        .close_cli(boss, None, e.dir.path())
        .await
        .unwrap();
    // Both at once, as when two workers end together: it arrives once.
    tokio::join!(
        crew::deliver_waiting(&r.sessions, &r.db, &sink, None),
        crew::deliver_waiting(&r.sessions, &r.db, &sink, None),
    );
    assert_eq!(heard(), 1);
    e.ready.sessions.shutdown_all().await;
}
