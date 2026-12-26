//! Chats whose agent goes on while the app is closed (Phase 5 row 1), with the real helper
//! program and small scripts in the place of the CLIs: one "app" starts them and goes, the next
//! one finds them.
#![cfg(unix)]

use nexum_lib::adapters::acp_agent::AcpAdapter;
use nexum_lib::adapters::claude::ClaudeAdapter;
use nexum_lib::adapters::codex::CodexAdapter;
use nexum_lib::adapters::pi::PiAdapter;
use nexum_lib::adapters::{AgentAdapter, ClientKind};
use nexum_lib::background::Background;
use nexum_lib::events::{AgentEvent, PermissionDecision};
use nexum_lib::sessions::service::kept::{BackChat, Meanwhile};
use nexum_lib::sessions::service::{EventSink, SessionService};
use nexum_lib::sessions::{self, NewSession, Session, SessionStatus, messages};
use nexum_lib::storage::Db;
use nexum_lib::{accounts, projects};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

/// The computer: the app's data, and a CLI that is `script`.
struct Computer {
    dir: tempfile::TempDir,
    db: Arc<Db>,
    client: ClientKind,
}

/// A run of the app.
struct App {
    svc: SessionService,
    background: Arc<Background>,
}

/// What every script begins with: `go` waits until the test wants it to go on.
const SHELL: &str = r#"#!/bin/sh
cd "$(dirname "$0")"
say() { printf '%s\n' "$1"; }
go() { while [ ! -e "$1" ]; do sleep 0.02; done; }
"#;

impl Computer {
    fn new(client: ClientKind, script: &str) -> Self {
        // A short folder: the path of a socket may not be long.
        let dir = tempfile::tempdir_in("/tmp").unwrap();
        let cli = dir.path().join("cli");
        std::fs::write(&cli, format!("{SHELL}{script}")).unwrap();
        std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o755)).unwrap();
        let db = Arc::new(Db::open(&dir.path().join("n.db"), &[7; 32]).unwrap());
        Self { dir, db, client }
    }

    /// The app starts.
    async fn app(&self) -> App {
        let helper = concat!(env!("CARGO_MANIFEST_DIR"), "/target/debug/nexum-helper");
        assert!(Path::new(helper).is_file(), "cargo build -p nexum-helper");
        let background = Arc::new(Background::default());
        background
            .start_from(helper.into(), self.dir.path(), true)
            .await;
        assert!(background.helper().is_some());
        let cli: PathBuf = self.dir.path().join("cli");
        let factory = Arc::new(move |client: ClientKind| {
            let (cli_override, extra_env) = (Some(cli.clone()), vec![]);
            Ok(match client {
                ClientKind::Claude => Box::new(ClaudeAdapter {
                    cli_override,
                    extra_env,
                }) as Box<dyn AgentAdapter>,
                ClientKind::Codex => Box::new(CodexAdapter {
                    cli_override,
                    extra_env,
                }),
                ClientKind::Pi => Box::new(PiAdapter {
                    cli_override,
                    extra_env,
                }),
                client => Box::new(AcpAdapter {
                    client,
                    cli_override,
                    extra_env,
                }),
            })
        });
        let svc = SessionService::new(self.db.clone(), factory);
        let its = background.clone();
        let _ = svc.background.set(Box::new(move || its.helper()));
        App { svc, background }
    }

    /// A chat in a new project.
    fn chat(&self) -> Session {
        let folder = self.dir.path().join(Uuid::now_v7().to_string());
        std::fs::create_dir_all(&folder).unwrap();
        let project = projects::add(&self.db, &folder).unwrap();
        let account = accounts::create(&self.db, self.client, "Work", "#fff", None).unwrap();
        let new = NewSession {
            repos: Vec::new(),
            project_id: project.id,
            account_id: account.id,
            client: self.client,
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
        sessions::create(&self.db, new).unwrap()
    }

    /// Lets the scripts go on past `go name`.
    fn allow(&self, name: &str) {
        std::fs::write(self.dir.path().join(name), "").unwrap();
    }

    /// Waits until a script wrote `want` into its file `name`.
    async fn wrote(&self, name: &str, want: &str) -> String {
        let file = self.dir.path().join(name);
        for _ in 0..500 {
            let text = std::fs::read_to_string(&file).unwrap_or_default();
            if text.contains(want) {
                return text;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        panic!("{want:?} is not in {:?}", std::fs::read_to_string(&file));
    }

    /// Waits until the chat's stored history says `done`.
    async fn until(&self, chat: &Session, done: impl Fn(&[AgentEvent]) -> bool) {
        for _ in 0..500 {
            if done(&self.history(chat)) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        panic!("{:?}", self.history(chat));
    }

    fn history(&self, chat: &Session) -> Vec<AgentEvent> {
        let all = messages::list(&self.db, chat.id).unwrap();
        all.into_iter().map(|m| m.event).collect()
    }

    /// All the agent said, in one text.
    fn said(&self, chat: &Session) -> String {
        let text = |e| match e {
            AgentEvent::TextDelta { text } => Some(text),
            _ => None,
        };
        self.history(chat).into_iter().filter_map(text).collect()
    }

    fn status(&self, chat: &Session) -> SessionStatus {
        sessions::get(&self.db, chat.id).unwrap().unwrap().status
    }
}

/// Nobody looks.
fn nowhere() -> EventSink {
    Arc::new(|_| {})
}

impl App {
    /// The user quits.
    async fn quit(self) {
        self.svc.shutdown_all().await;
        self.background.leave().await;
    }

    async fn send(&self, chat: &Session, text: &str) {
        let sent = self.svc.send(chat.id, text, nowhere()).await;
        sent.unwrap();
    }

    /// The chats that went on.
    async fn back(&self) -> Vec<BackChat> {
        let helper = self.background.helper();
        let back = self.svc.take_up(None, helper.as_ref(), |_| nowhere()).await;
        back.unwrap().back
    }

    /// Ends the background program.
    async fn end(self) {
        self.background.helper().unwrap().quit().await.unwrap();
    }
}

/// How many turns ended.
fn turns(all: &[AgentEvent]) -> usize {
    let ended = |e: &&AgentEvent| matches!(e, AgentEvent::TurnEnd { .. });
    all.iter().filter(ended).count()
}

/// Whether it asks for something.
fn asks(all: &[AgentEvent]) -> bool {
    all.iter()
        .any(|e| matches!(e, AgentEvent::PermissionRequest { .. }))
}

/// `chat` came back `state`.
fn as_it_is(chat: &Session, state: Meanwhile) -> Vec<BackChat> {
    vec![BackChat { id: chat.id, state }]
}

/// Claude, which says one word before `go one` and one after it, then waits for more.
const CLAUDE: &str = r#"
word() { say "{\"type\":\"stream_event\",\"event\":{\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"$1\"}},\"parent_tool_use_id\":null}"; }
over() { say '{"type":"result","subtype":"success","is_error":false,"result":"x"}'; }
echo start >> starts
read -r l
say '{"type":"system","subtype":"init","session_id":"c1","model":"m"}'
word 'one '
go one
word 'two '
over
while read -r l; do echo "$l" >> heard; word 'more '; over; done
echo ended >> starts
"#;

#[tokio::test(flavor = "multi_thread")]
async fn an_agent_goes_on_without_the_app() {
    let pc = Computer::new(ClientKind::Claude, CLAUDE);
    let app = pc.app().await;
    let chat = pc.chat();
    app.send(&chat, "go").await;
    pc.until(&chat, |_| pc.said(&chat) == "one ").await;
    app.quit().await;
    assert_eq!(pc.status(&chat), SessionStatus::Running);

    // It is not one that was cut off, and is still at work.
    let app = pc.app().await;
    assert!(sessions::take_cut_off(&pc.db).unwrap().is_empty());
    assert_eq!(app.back().await, as_it_is(&chat, Meanwhile::Working));
    assert!(app.back().await.is_empty(), "this run has it already");
    app.quit().await;

    pc.allow("one");
    tokio::time::sleep(Duration::from_millis(200)).await;
    let app = pc.app().await;
    assert_eq!(app.back().await, as_it_is(&chat, Meanwhile::Done));
    assert_eq!(pc.said(&chat), "one two ", "each word once");
    assert_eq!(turns(&pc.history(&chat)), 1);
    assert_eq!(pc.status(&chat), SessionStatus::Idle);

    // The same one hears the next message.
    app.send(&chat, "and now").await;
    pc.until(&chat, |all| turns(all) == 2).await;
    pc.wrote("heard", "and now").await;
    assert_eq!(pc.wrote("starts", "start").await, "start\n");

    // It has nothing to do now, so it ends with the app.
    app.quit().await;
    pc.wrote("starts", "ended").await;
    let app = pc.app().await;
    assert!(app.back().await.is_empty());
    assert_eq!(pc.status(&chat), SessionStatus::Stopped);
    app.end().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_question_waits_for_the_app() {
    let pc = Computer::new(
        ClientKind::Claude,
        r#"
read -r l
say '{"type":"system","subtype":"init","session_id":"c1","model":"m"}'
go ask
say '{"type":"control_request","request_id":"r1","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"ls"}}}'
read -r l; echo "$l" >> heard
say '{"type":"control_request","request_id":"r2","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"pwd"}}}'
read -r l; echo "$l" >> heard
say '{"type":"result","subtype":"success","is_error":false,"result":"x"}'
read -r l
"#,
    );
    let app = pc.app().await;
    let chat = pc.chat();
    app.send(&chat, "go").await;
    app.quit().await;
    // Asked while the app is closed.
    pc.allow("ask");
    tokio::time::sleep(Duration::from_millis(200)).await;
    let app = pc.app().await;
    assert_eq!(app.back().await, as_it_is(&chat, Meanwhile::Waits));
    let allow = |app: &App, id: &'static str| {
        let answer = app
            .svc
            .answer_permission(chat.id, id, PermissionDecision::Allow);
        futures_util::FutureExt::now_or_never(answer)
    };
    allow(&app, "r1").unwrap().unwrap();
    let heard = pc.wrote("heard", "r1").await;
    assert!(heard.contains(r#""command":"ls""#), "{heard}");
    let second = |all: &[AgentEvent]| {
        all.iter()
            .any(|e| matches!(e, AgentEvent::PermissionRequest { id, .. } if id == "r2"))
    };
    pc.until(&chat, second).await;
    // Asked before the app closed.
    app.quit().await;
    let app = pc.app().await;
    assert_eq!(app.back().await, as_it_is(&chat, Meanwhile::Waits));
    allow(&app, "r2").unwrap().unwrap();
    assert!(pc.wrote("heard", "r2").await.contains("pwd"));
    pc.until(&chat, |all| turns(all) == 1).await;
    app.end().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn an_agent_no_chat_knows_ends_and_a_lost_one_counts_as_cut_off() {
    let pc = Computer::new(ClientKind::Claude, CLAUDE);
    let app = pc.app().await;
    let (deleted, lost) = (pc.chat(), pc.chat());
    app.send(&deleted, "go").await;
    app.quit().await;
    sessions::delete(&pc.db, deleted.id).unwrap();
    let app = pc.app().await;
    assert!(app.back().await.is_empty());
    let helper = app.background.helper().unwrap();
    for _ in 0..200 {
        if helper.list().await.unwrap().is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(helper.list().await.unwrap().is_empty());
    app.send(&lost, "go").await;
    app.quit().await;
    let app = pc.app().await;
    // The computer restarted.
    app.end().await;
    let app = pc.app().await;
    let helper = app.background.helper();
    let taken = app.svc.take_up(None, helper.as_ref(), |_| nowhere()).await;
    let taken = taken.unwrap();
    assert_eq!((taken.back, taken.cut_off), (vec![], vec![lost.id]));
    assert_eq!(pc.status(&lost), SessionStatus::Error);
    app.end().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn codex_goes_on_with_its_thread() {
    let pc = Computer::new(
        ClientKind::Codex,
        r#"
while read -r l; do
  echo "$l" >> heard
  id=$(printf '%s' "$l" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')
  case "$l" in
    *'"initialize"'*) say "{\"id\":$id,\"result\":{}}" ;;
    *'"model/list"'*) say "{\"id\":$id,\"result\":{\"data\":[]}}" ;;
    *'"thread/start"'*) say "{\"id\":$id,\"result\":{\"thread\":{\"id\":\"t1\"}}}" ;;
    *'"turn/start"'*)
      say "{\"id\":$id,\"result\":{\"turn\":{\"id\":\"u1\",\"status\":\"inProgress\"}}}"
      say '{"method":"turn/started","params":{"threadId":"t1","turn":{"id":"u1"}}}'
      say '{"id":7,"method":"item/commandExecution/requestApproval","params":{"threadId":"t1","itemId":"i1","command":"ls"}}' ;;
    *'"id":7'*)
      say '{"method":"turn/completed","params":{"threadId":"t1","turn":{"id":"u1","status":"completed"}}}' ;;
  esac
done
"#,
    );
    let app = pc.app().await;
    let chat = pc.chat();
    app.send(&chat, "go").await;
    pc.until(&chat, asks).await;
    app.quit().await;
    let app = pc.app().await;
    assert_eq!(app.back().await, as_it_is(&chat, Meanwhile::Waits));
    let answered = app
        .svc
        .answer_permission(chat.id, "i1", PermissionDecision::Allow);
    answered.await.unwrap();
    pc.until(&chat, |all| turns(all) == 1).await;
    app.send(&chat, "again").await;
    pc.wrote("heard", "again").await;
    app.end().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn an_acp_agent_ends_the_turn_the_last_run_started() {
    let pc = Computer::new(
        ClientKind::OpenCode,
        r#"
while read -r l; do
  echo "$l" >> heard
  id=$(printf '%s' "$l" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')
  case "$l" in
    *'"initialize"'*) say "{\"jsonrpc\":\"2.0\",\"id\":$id,\"result\":{\"protocolVersion\":1,\"agentCapabilities\":{}}}" ;;
    *'"session/new"'*) say "{\"jsonrpc\":\"2.0\",\"id\":$id,\"result\":{\"sessionId\":\"s1\"}}" ;;
    *'"session/prompt"'*) turn=$id
      say '{"jsonrpc":"2.0","id":70,"method":"session/request_permission","params":{"sessionId":"s1","toolCall":{"toolCallId":"i1","title":"bash"},"options":[{"optionId":"once","name":"Yes","kind":"allow_once"}]}}' ;;
    *'"id":70'*) say "{\"jsonrpc\":\"2.0\",\"id\":$turn,\"result\":{\"stopReason\":\"end_turn\"}}" ;;
  esac
done
"#,
    );
    let app = pc.app().await;
    let chat = pc.chat();
    app.send(&chat, "go").await;
    pc.until(&chat, asks).await;
    app.quit().await;
    let app = pc.app().await;
    assert_eq!(app.back().await, as_it_is(&chat, Meanwhile::Waits));
    let answered = app
        .svc
        .answer_permission(chat.id, "i1", PermissionDecision::Allow);
    answered.await.unwrap();
    pc.until(&chat, |all| turns(all) == 1).await;
    assert!(pc.wrote("heard", r#""optionId":"once""#).await.len() > 1);
    app.send(&chat, "again").await;
    pc.wrote("heard", "again").await;
    app.end().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_message_past_an_acp_agents_question_withdraws_only_that_question() {
    let pc = Computer::new(
        ClientKind::OpenCode,
        r#"
n=0
while read -r l; do
  id=$(printf '%s' "$l" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')
  case "$l" in
    *'"initialize"'*) say "{\"jsonrpc\":\"2.0\",\"id\":$id,\"result\":{\"protocolVersion\":1,\"agentCapabilities\":{}}}" ;;
    *'"session/new"'*) say "{\"jsonrpc\":\"2.0\",\"id\":$id,\"result\":{\"sessionId\":\"s1\"}}" ;;
    *'"session/prompt"'*) turn=$id; n=$((n + 1))
      say "{\"jsonrpc\":\"2.0\",\"id\":7$n,\"method\":\"session/request_permission\",\"params\":{\"sessionId\":\"s1\",\"toolCall\":{\"toolCallId\":\"i$n\",\"title\":\"bash\"},\"options\":[{\"optionId\":\"once\",\"name\":\"Yes\",\"kind\":\"allow_once\"}]}}" ;;
    *'"id":7'*) say "{\"jsonrpc\":\"2.0\",\"id\":$turn,\"result\":{\"stopReason\":\"end_turn\"}}" ;;
  esac
done
"#,
    );
    let app = pc.app().await;
    let chat = pc.chat();
    app.send(&chat, "one").await;
    pc.until(&chat, asks).await;
    app.send(&chat, "two").await;
    let asked = |all: &[AgentEvent]| {
        let of_two =
            |e: &AgentEvent| matches!(e, AgentEvent::PermissionRequest { id, .. } if id == "i2");
        all.iter().any(of_two)
    };
    pc.until(&chat, asked).await;
    assert!(!app.svc.asks(chat.id, "i1"));
    assert!(app.svc.asks(chat.id, "i2"));
    let answered = app
        .svc
        .answer_permission(chat.id, "i2", PermissionDecision::Allow);
    answered.await.unwrap();
    pc.until(&chat, |all| turns(all) == 2).await;
    assert!(!app.svc.waiting(chat.id));
    app.end().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn pi_ends_the_turn_the_last_run_started() {
    let pc = Computer::new(
        ClientKind::Pi,
        r#"
while read -r l; do
  id=$(printf '%s' "$l" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')
  case "$l" in
    *'"get_state"'*) say "{\"type\":\"response\",\"id\":$id,\"success\":true,\"data\":{\"sessionFile\":\"/s\"}}" ;;
    *'"get_available_models"'*) say "{\"type\":\"response\",\"id\":$id,\"success\":true,\"data\":{\"models\":[]}}" ;;
    *'"prompt"'*) echo asked >> heard; go one
      say "{\"type\":\"response\",\"id\":$id,\"success\":true,\"data\":{\"disposition\":\"handled\"}}" ;;
  esac
done
"#,
    );
    let app = pc.app().await;
    let chat = pc.chat();
    app.send(&chat, "/slow").await;
    pc.wrote("heard", "asked").await;
    app.quit().await;
    pc.allow("one");
    tokio::time::sleep(Duration::from_millis(200)).await;
    let app = pc.app().await;
    assert_eq!(app.back().await, as_it_is(&chat, Meanwhile::Done));
    assert_eq!(turns(&pc.history(&chat)), 1);
    app.end().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_chat_open_as_a_terminal_is_still_one() {
    let pc = Computer::new(ClientKind::Claude, CLAUDE);
    let app = pc.app().await;
    let chat = pc.chat();
    let token = app.svc.cli_back(chat.id).unwrap();
    let mode = || sessions::get(&pc.db, chat.id).unwrap().unwrap().mode;
    assert_eq!(mode(), sessions::SessionMode::Cli);
    assert!(app.svc.send(chat.id, "go", nowhere()).await.is_err());
    app.svc
        .close_cli(chat.id, Some(token), Path::new("/nowhere"))
        .await
        .unwrap();
    assert_eq!(mode(), sessions::SessionMode::Chat);
    app.end().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn quitting_for_good_ends_a_working_agent_and_it_stays_ended() {
    let pc = Computer::new(ClientKind::Claude, CLAUDE);
    let app = pc.app().await;
    let (chat, other) = (pc.chat(), pc.chat());
    app.send(&chat, "go").await;
    app.send(&other, "go").await;
    pc.until(&other, |_| pc.said(&other) == "one ").await;
    assert_eq!(app.svc.at_work(), (2, 2, 0));
    // Stopping the background leaves the app and its chats as they are.
    assert_eq!(app.svc.stop_kept().await.unwrap().len(), 2);
    assert_eq!(app.svc.at_work(), (0, 0, 0));
    app.send(&chat, "go").await;
    app.svc
        .for_good
        .store(true, std::sync::atomic::Ordering::SeqCst);
    app.background.end();
    app.quit().await;
    assert_eq!(pc.status(&chat), SessionStatus::Stopped);
    assert!(sessions::take_cut_off(&pc.db).unwrap().is_empty());
    let app = pc.app().await;
    assert!(app.back().await.is_empty());
    let helper = app.background.helper().unwrap();
    assert!(helper.list().await.unwrap().is_empty());
    app.end().await;
}
