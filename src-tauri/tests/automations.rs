//! Automations against the fake CLI: the check, the worktree and its setup script, the end of
//! a run, and runs with the app closed.

mod common;

use nexum_lib::adapters::claude::ClaudeAdapter;
use nexum_lib::adapters::{AgentAdapter, ClientKind};
use nexum_lib::automations::runner::{Runner, note};
use nexum_lib::automations::{self, Automation, AutomationSetup, Run, RunStatus, closed};
use nexum_lib::commands::Ready;
use nexum_lib::events::AgentEvent;
use nexum_lib::projects::hooks::{self, HookSettings};
use nexum_lib::sessions::{self, SessionStatus, rules};
use nexum_lib::storage::Db;
use nexum_lib::{accounts, projects};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

/// A project (a git repository) with an account whose CLI plays `fixture`.
struct Env {
    dir: tempfile::TempDir,
    ready: Arc<Ready>,
    setup: AutomationSetup,
}

fn env(fixture: &str) -> Env {
    let dir = tempfile::tempdir().unwrap();
    let db = Arc::new(Db::open(&dir.path().join("n.db"), &[7; 32]).unwrap());
    let file = match fixture {
        "hang" => "hang".into(),
        // `@name`: a fixture the test writes into its own temp folder.
        own if own.starts_with('@') => dir.path().join(&own[1..]).display().to_string(),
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
    let project = projects::add(&db, &folder).unwrap();
    let account = accounts::create(&db, ClientKind::Claude, "Work", "#fff", None).unwrap();
    let ready = Arc::new(Ready::over(db, dir.path(), adapters));
    let setup = AutomationSetup {
        name: "Audit".into(),
        prompt: "Look around".into(),
        project_id: project.id,
        account_id: Some(account.id),
        permission_mode: None,
        worktree: false,
        precheck: None,
        schedule: "FREQ=HOURLY;BYMINUTE=0".into(),
        enabled: true,
        while_closed: true,
        grace_minutes: 30,
    };
    Env { dir, ready, setup }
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
    /// Starts one run by hand and returns it as it stands once its prompt is sent.
    async fn run(&self) -> Run {
        let a = self.save();
        let (a, run) = automations::start_now(&self.ready.db, a.id, now_ms())
            .unwrap()
            .unwrap();
        let runner = Runner {
            svc: &self.ready.sessions,
            db: &self.ready.db,
            data_dir: &self.ready.data_dir,
            sink: &|_| Arc::new(|_: &AgentEvent| {}),
            changed: &|| {},
        };
        runner.run(a, run).await;
        self.last()
    }

    fn save(&self) -> Automation {
        let setup = self.setup.clone();
        automations::save(&self.ready.db, None, setup, 0)
            .unwrap()
            .unwrap()
    }

    fn last(&self) -> Run {
        let all = automations::list(&self.ready.db).unwrap();
        all[0].last_run.clone().unwrap()
    }

    /// The folder the last run's chat works in.
    fn worktree(&self) -> PathBuf {
        let chat = self.last().session_id.unwrap();
        let chat = sessions::get(&self.ready.db, chat).unwrap().unwrap();
        chat.worktree_path.unwrap()
    }

    /// What is due runs as with the app closed; ends within `secs`.
    async fn closed(&self, app_opened: impl Fn() -> bool, secs: u64) {
        let due = closed::run_due(&self.ready, app_opened);
        tokio::time::timeout(Duration::from_secs(secs), due)
            .await
            .unwrap();
    }

    /// Makes the only automation due since a minute ago.
    fn due_now(&self) {
        // Saved as if an hour and a bit ago, so its next time has just passed.
        let setup = AutomationSetup {
            grace_minutes: 120,
            ..self.setup.clone()
        };
        let ago = now_ms() - 61 * 60_000;
        automations::save(&self.ready.db, None, setup, ago)
            .unwrap()
            .unwrap();
    }
}

#[tokio::test]
async fn a_run_is_a_chat_that_got_the_prompt_and_ends_with_its_turn() {
    let e = env("multi_turn.jsonl");
    let mut feed = e.ready.sessions.subscribe();
    let run = e.run().await;
    let chat = run.session_id.unwrap();
    let session = sessions::get(&e.ready.db, chat).unwrap().unwrap();
    assert_eq!(
        (session.title.as_str(), session.worktree_path),
        ("Audit", None)
    );
    let ended = async {
        loop {
            let (id, event) = feed.recv().await.unwrap();
            if note(&e.ready.db, id, &event).unwrap() {
                return;
            }
        }
    };
    tokio::time::timeout(Duration::from_secs(20), ended)
        .await
        .unwrap();
    assert_eq!(e.last().status, RunStatus::Done);
    let sent = std::fs::read_to_string(e.dir.path().join("stdin")).unwrap();
    assert!(sent.contains("Look around"));
    e.ready.sessions.shutdown_all().await;
}

#[tokio::test]
async fn a_check_that_ends_badly_skips_the_run_and_keeps_its_words() {
    let mut e = env("multi_turn.jsonl");
    e.setup.precheck = Some("echo nothing new\nexit 3".into());
    let run = e.run().await;
    assert_eq!(
        (run.status, run.reason.as_deref()),
        (RunStatus::Skipped, Some("check"))
    );
    assert!(run.output.unwrap().contains("nothing new"));
    assert_eq!(run.session_id, None);
}

#[tokio::test]
async fn a_check_runs_in_the_projects_folder() {
    let mut e = env("hang");
    let read = if cfg!(windows) {
        "type a.txt"
    } else {
        "cat a.txt"
    };
    e.setup.precheck = Some(read.into());
    assert_eq!(e.run().await.status, RunStatus::Running);
    e.ready.sessions.shutdown_all().await;
}

#[tokio::test]
async fn a_worktree_is_set_up_only_by_a_script_the_user_trusts() {
    let mut e = env("hang");
    e.setup.worktree = true;
    let file = e.dir.path().join("project/nexum.yaml");
    std::fs::write(&file, "scripts:\n  setup: echo hi > from-repo.txt\n").unwrap();
    git(file.parent().unwrap(), &["add", "."]);
    git(file.parent().unwrap(), &["commit", "-qm", "b"]);
    e.run().await;
    assert!(e.worktree().join("a.txt").exists());
    assert!(!e.worktree().join("from-repo.txt").exists());
    let settings = HookSettings {
        always_trust: true,
        ..Default::default()
    };
    hooks::save_settings(&e.ready.db, e.setup.project_id, &settings).unwrap();
    // The newest run is the second automation's; both are the same but for the name.
    automations::remove(&e.ready.db, automations::list(&e.ready.db).unwrap()[0].id).unwrap();
    e.run().await;
    assert!(e.worktree().join("from-repo.txt").exists());
    e.ready.sessions.shutdown_all().await;
}

#[tokio::test]
async fn without_an_account_or_a_repository_the_run_says_why() {
    let mut e = env("hang");
    e.setup.account_id = None;
    let run = e.run().await;
    assert_eq!(
        (run.status, run.reason.as_deref()),
        (RunStatus::Failed, Some("no_account"))
    );
}

#[tokio::test]
async fn with_the_app_closed_a_due_run_goes_to_its_end() {
    let e = env("multi_turn.jsonl");
    e.due_now();
    e.closed(|| false, 30).await;
    assert_eq!(e.last().status, RunStatus::Done);
}

#[tokio::test]
async fn with_the_app_closed_a_question_waits_for_the_app() {
    let e = env("perm_allow.jsonl");
    e.due_now();
    e.closed(|| false, 30).await;
    let run = e.last();
    assert_eq!(run.status, RunStatus::Waiting);
    // The app goes on with it when it opens.
    let cut = sessions::take_cut_off(&e.ready.db).unwrap();
    assert_eq!(cut, [run.session_id.unwrap()]);
}

#[tokio::test]
async fn with_the_app_closed_what_a_rule_allows_does_not_stop_the_run() {
    let e = env("@perm.jsonl");
    // The recording writes /PROJECT/perm.txt: point it inside this project.
    let project = projects::get(&e.ready.db, e.setup.project_id).unwrap();
    let folder = project.unwrap().path.unwrap();
    let inside = serde_json::to_string(&folder.join("perm.txt")).unwrap();
    let recorded = std::fs::read_to_string(common::claude_fixture("perm_allow.jsonl")).unwrap();
    std::fs::write(
        e.dir.path().join("perm.jsonl"),
        recorded.replace("\"/PROJECT/perm.txt\"", &inside),
    )
    .unwrap();
    rules::add(
        &e.ready.db,
        e.setup.project_id,
        ClientKind::Claude,
        "Write",
        "*",
    )
    .unwrap();
    e.due_now();
    e.closed(|| false, 30).await;
    assert_eq!(e.last().status, RunStatus::Done);
}

#[tokio::test]
async fn a_run_gives_way_to_the_opening_app() {
    let e = env("hang");
    e.due_now();
    let start = std::time::Instant::now();
    e.closed(|| start.elapsed() > Duration::from_secs(3), 20)
        .await;
    let chat = e.last().session_id.unwrap();
    let chat = sessions::get(&e.ready.db, chat).unwrap().unwrap();
    assert_eq!(chat.status, SessionStatus::Running);
}

/// Now, in Unix ms.
fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}
