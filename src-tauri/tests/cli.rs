//! What the `nexum` command does, against the fake CLI: worktrees, chats, and whose project.

mod common;

use nexum_lib::adapters::claude::ClaudeAdapter;
use nexum_lib::adapters::{AgentAdapter, ClientKind};
use nexum_lib::cli::args::parse;
use nexum_lib::cli::run::{Answer, Caller, Desk};
use nexum_lib::commands::Ready;
use nexum_lib::events::AgentEvent;
use nexum_lib::storage::Db;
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
    assert!(e.told().contains("Fix the login"));

    e.run("chat send fix-login 'Run the tests again'")
        .await
        .unwrap();
    assert!(e.told().contains("Run the tests again"));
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
