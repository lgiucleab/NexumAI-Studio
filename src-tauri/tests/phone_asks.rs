//! What a paired phone may ask of this computer (Phase 3), against the fake CLI and throwaway
//! repositories: a new chat, the queue, photos, the model and mode, changes and commits, and that
//! a question that arrives twice is done once.

mod common;

use base64::Engine;
use nexum_lib::adapters::claude::ClaudeAdapter;
use nexum_lib::adapters::models::ModelList;
use nexum_lib::adapters::{AgentAdapter, ClientKind};
use nexum_lib::commands::Ready;
use nexum_lib::events::AgentEvent;
use nexum_lib::relay::asks::{Asks, Kept};
use nexum_lib::sessions::{self, SessionStatus, followups, messages};
use nexum_lib::storage::Db;
use nexum_lib::{accounts, projects};
use serde_json::{Value, json};
use std::ffi::OsString;
use std::path::PathBuf;
use std::process::Command;
use std::sync::Arc;
use uuid::Uuid;

/// A project with a git repository, an account and what the phone's questions go through.
struct Env {
    _dir: tempfile::TempDir,
    folder: PathBuf,
    ready: Ready,
    kept: Kept,
    project: Uuid,
    account: Uuid,
}

/// Runs git in `dir`.
fn git(dir: &std::path::Path, args: &[&str]) -> String {
    let out = Command::new("git")
        .current_dir(dir)
        .args(args)
        .output()
        .unwrap();
    assert!(out.status.success(), "{args:?}: {out:?}");
    String::from_utf8(out.stdout).unwrap()
}

fn env() -> Env {
    let dir = tempfile::tempdir().unwrap();
    let db = Arc::new(Db::open(&dir.path().join("n.db"), &[7; 32]).unwrap());
    let extra: Vec<(OsString, OsString)> = vec![
        (
            "FAKE_CLI_FIXTURE".into(),
            common::claude_fixture("multi_turn.jsonl").into(),
        ),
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
    git(&folder, &["init", "-q", "-b", "main"]);
    for (k, v) in [
        ("user.name", "t"),
        ("user.email", "t@example.com"),
        ("core.autocrlf", "false"),
    ] {
        git(&folder, &["config", k, v]);
    }
    std::fs::write(folder.join("a.txt"), "one\ntwo\n").unwrap();
    git(&folder, &["add", "-A"]);
    git(&folder, &["commit", "-qm", "first"]);
    let project = projects::add(&db, &folder).unwrap().id;
    let account = accounts::create(&db, ClientKind::Claude, "Work", "#fff", None)
        .unwrap()
        .id;
    let kept = Kept::default();
    kept.know(
        account,
        ModelList {
            main: vec!["opus".into()],
            more: vec!["old".into()],
        },
    );
    let ready = Ready::over(db, dir.path(), adapters);
    Env {
        _dir: dir,
        folder,
        ready,
        kept,
        project,
        account,
    }
}

impl Env {
    /// Asks as the phone does, with `rid` as the question's id.
    async fn ask_as(&self, rid: Uuid, mut msg: Value) -> Value {
        msg["type"] = json!("ask");
        msg["rid"] = json!(rid);
        let asks = Asks {
            r: &self.ready,
            kept: &self.kept,
            sink: &|_| Arc::new(|_: &AgentEvent| {}),
            changed: &|_| {},
        };
        asks.answer(&msg).await
    }

    async fn ask(&self, msg: Value) -> Value {
        self.ask_as(Uuid::now_v7(), msg).await
    }

    /// The message that starts a chat saying `text`.
    fn create(&self, text: &str) -> Value {
        json!({"what": "create", "project": self.project, "account": self.account,
            "model": "opus", "worktree": false, "text": text})
    }

    /// A chat of the project that has said nothing.
    async fn chat(&self) -> Uuid {
        let new = serde_json::from_value(json!({"projectId": self.project,
            "accountId": self.account, "client": "claude", "title": "t", "model": null}));
        let dir = &self.ready.data_dir;
        self.ready
            .sessions
            .create(new.unwrap(), dir)
            .await
            .unwrap()
            .id
    }

    fn chats(&self) -> usize {
        sessions::list(&self.ready.db, self.project).unwrap().len()
    }

    /// The waiting messages: their text, and how many files each has.
    fn queue(&self) -> Vec<(String, usize)> {
        let all = followups::list(&self.ready.db).unwrap();
        all.into_iter()
            .map(|f| (f.text, f.attachments.len()))
            .collect()
    }
}

#[tokio::test]
async fn a_chat_is_started_once_however_often_it_is_asked() {
    let e = env();
    let options = e.ask(json!({"what": "options"})).await["value"].clone();
    assert_eq!(options["projects"][0]["id"], json!(e.project));
    assert_eq!(options["accounts"][0]["client"], "claude");
    let rid = Uuid::now_v7();
    let first = e.ask_as(rid, e.create("Fix the login\nplease")).await;
    let id: Uuid = serde_json::from_value(first["value"]["id"].clone()).unwrap();
    // The answer was lost, so the phone asks the same again.
    assert_eq!(
        e.ask_as(rid, e.create("Fix the login\nplease")).await,
        first
    );
    assert_eq!(e.chats(), 1);
    let chat = sessions::get(&e.ready.db, id).unwrap().unwrap();
    assert_eq!(
        (chat.title.as_str(), chat.model.as_deref()),
        ("Fix the login", Some("opus"))
    );
    let said = messages::list(&e.ready.db, id).unwrap();
    assert!(said.iter().any(|m| matches!(&m.event,
        AgentEvent::UserMessage { text, .. } if text == "Fix the login\nplease")));
}

#[tokio::test]
async fn a_chat_with_anything_unknown_is_refused_and_nothing_is_made() {
    let e = env();
    for (field, value, code) in [
        ("project", json!(Uuid::now_v7()), "phone.gone"),
        ("account", json!(Uuid::now_v7()), "phone.gone"),
        (
            "model",
            json!("--dangerously-skip-permissions"),
            "phone.model",
        ),
        ("text", json!("  "), "phone.empty"),
        ("worktree", json!("maybe"), "phone.old"),
    ] {
        let mut m = e.create("x");
        m[field] = value;
        assert_eq!(e.ask(m).await, json!({"error": code}), "{field}");
    }
    assert_eq!(
        e.ask(json!({"what": "format the disk"})).await,
        json!({"error": "phone.old"})
    );
    assert_eq!(e.chats(), 0);
}

#[tokio::test]
async fn a_message_to_a_busy_chat_waits_and_stop_holds_the_queue() {
    let e = env();
    let id = e.chat().await;
    sessions::set_status(&e.ready.db, id, SessionStatus::Running).unwrap();
    let sent = e
        .ask(json!({"what": "send", "id": id, "text": "then this", "photos": []}))
        .await;
    assert_eq!(sent, json!({"value": {"queued": true}}));
    assert_eq!(e.queue(), [("then this".into(), 0)]);
    assert_eq!(
        e.ask(json!({"what": "stop", "id": id})).await,
        json!({"value": null})
    );
    let chat = e.ask(json!({"what": "chat", "id": id})).await["value"].clone();
    assert_eq!(
        (&chat["paused"], &chat["queue"][0]["text"]),
        (&json!(true), &json!("then this"))
    );
    // Another chat's message is out of reach.
    let item = chat["queue"][0]["id"].clone();
    let other = e.chat().await;
    let wrong = json!({"what": "unqueue", "id": other, "item": item});
    assert_eq!(e.ask(wrong).await, json!({"error": "phone.gone"}));
    e.ask(json!({"what": "unqueue", "id": id, "item": item}))
        .await;
    assert!(e.queue().is_empty());
}

#[tokio::test]
async fn a_photo_arrives_in_pieces_and_a_missing_one_is_noticed() {
    let e = env();
    let id = e.chat().await;
    sessions::set_status(&e.ready.db, id, SessionStatus::Running).unwrap();
    nexum_lib::sealed::init(&e.ready.db, &e.ready.data_dir).unwrap();
    let b64 = |b: &[u8]| base64::engine::general_purpose::STANDARD.encode(b);
    let piece = |key: Uuid, n: usize, of: usize, data: &[u8]| json!({"what": "photo", "key": key, "n": n, "of": of, "data": b64(data)});
    let send = |keys: &[Uuid]| json!({"what": "send", "id": id, "text": "see", "photos": keys});
    let (whole, half) = (Uuid::now_v7(), Uuid::now_v7());
    // In any order.
    e.ask(piece(whole, 1, 2, b"rest")).await;
    e.ask(piece(whole, 0, 2, &[0xFF, 0xD8, 0xFF, 0xE0])).await;
    e.ask(piece(half, 0, 2, &[0xFF, 0xD8, 0xFF])).await;
    assert_eq!(
        e.ask(send(&[whole, half])).await,
        json!({"error": "phone.photo"})
    );
    assert!(e.queue().is_empty());
    e.ask(send(&[whole])).await;
    assert_eq!(e.queue(), [("see".into(), 1)]);
    // Not a picture, and more than a picture may be.
    let text = Uuid::now_v7();
    e.ask(piece(text, 0, 1, b"hello")).await;
    assert_eq!(
        e.ask(send(&[text])).await,
        json!({"error": "attachment.type"})
    );
    let big = Uuid::now_v7();
    let mb = vec![0; 3 * 1024 * 1024];
    assert_eq!(e.ask(piece(big, 0, 2, &mb)).await, json!({"value": null}));
    assert_eq!(
        e.ask(piece(big, 1, 2, &mb)).await,
        json!({"error": "attachment.too_big"})
    );
    assert_eq!(
        e.ask(piece(big, 3, 2, b"")).await,
        json!({"error": "phone.photo"})
    );
}

/// The phone may be somebody else's: it can make a chat ask more, never less.
#[tokio::test]
async fn the_phone_never_makes_a_chat_ask_less() {
    let e = env();
    let id = e.chat().await;
    let set =
        |model: Value, mode: Value| json!({"what": "set", "id": id, "model": model, "mode": mode});
    let modes = e.ask(json!({"what": "chat", "id": id})).await["value"]["modes"].clone();
    assert_eq!(modes, json!(["plan", null]));
    for mode in ["acceptEdits", "bypassPermissions", "auto"] {
        assert_eq!(
            e.ask(set(json!(null), json!(mode))).await,
            json!({"error": "phone.mode"})
        );
    }
    assert_eq!(
        e.ask(set(json!("nope"), json!(null))).await,
        json!({"error": "phone.model"})
    );
    assert_eq!(
        e.ask(set(json!("old"), json!("plan"))).await,
        json!({"value": null})
    );
    let chat = sessions::get(&e.ready.db, id).unwrap().unwrap();
    assert_eq!(
        (chat.model.as_deref(), chat.permission_mode.as_deref()),
        (Some("old"), Some("plan"))
    );
    // Now it plans first, and "ask" would be less.
    assert_eq!(
        e.ask(set(json!("old"), json!(null))).await,
        json!({"error": "phone.mode"})
    );
    // A change stops the agent, so not while it works.
    sessions::set_status(&e.ready.db, id, SessionStatus::Running).unwrap();
    assert_eq!(
        e.ask(set(json!("opus"), json!("plan"))).await,
        json!({"error": "session.busy"})
    );
}

#[tokio::test]
async fn changes_are_read_and_committed_only_as_they_were_shown() {
    let e = env();
    let id = e.chat().await;
    std::fs::write(e.folder.join("a.txt"), "one\n2\n").unwrap();
    std::fs::write(e.folder.join("new.txt"), "n\n").unwrap();
    let seen = e.ask(json!({"what": "changes", "id": id})).await["value"].clone();
    assert_eq!(seen["branch"], "main");
    let paths: Vec<&str> = seen["files"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| f["path"].as_str().unwrap())
        .collect();
    assert_eq!(paths, ["a.txt", "new.txt"]);
    assert_eq!(
        (&seen["files"][0]["added"], &seen["files"][0]["removed"]),
        (&json!(1), &json!(1))
    );

    let diff = |path: &str| json!({"what": "diff", "id": id, "path": path});
    let lines = e.ask(diff("a.txt")).await["value"]["lines"].clone();
    assert!(
        lines
            .as_array()
            .unwrap()
            .contains(&json!({"kind": "+", "old": null, "new": 2, "text": "2"}))
    );
    for outside in ["../n.db", "/etc/hosts", ".git/config"] {
        assert_eq!(
            e.ask(diff(outside)).await,
            json!({"error": "phone.file"}),
            "{outside}"
        );
    }

    let commit =
        |paths: &[&str]| json!({"what": "commit", "id": id, "message": "fix: it", "paths": paths});
    assert_eq!(
        e.ask(commit(&["a.txt"])).await,
        json!({"error": "phone.changed"})
    );
    assert_eq!(
        e.ask(commit(&["a.txt", "new.txt"])).await,
        json!({"value": null})
    );
    assert_eq!(
        git(&e.folder, &["log", "-1", "--format=%s"]).trim(),
        "fix: it"
    );
    assert_eq!(git(&e.folder, &["status", "--porcelain"]), "");
    assert_eq!(e.ask(commit(&[])).await, json!({"error": "git.no_changes"}));

    // To its remote, plainly.
    let remote = e.folder.with_file_name("remote.git");
    git(
        &e.folder,
        &["init", "-q", "--bare", remote.to_str().unwrap()],
    );
    git(
        &e.folder,
        &["remote", "add", "origin", remote.to_str().unwrap()],
    );
    assert_eq!(
        e.ask(json!({"what": "push", "id": id})).await,
        json!({"value": null})
    );
    assert_eq!(
        git(&remote, &["log", "-1", "--format=%s", "main"]).trim(),
        "fix: it"
    );
}

#[tokio::test]
async fn a_long_diff_is_cut_and_says_so() {
    let e = env();
    let id = e.chat().await;
    std::fs::write(
        e.folder.join("a.txt"),
        "a long line of text\n".repeat(20_000),
    )
    .unwrap();
    let got = e
        .ask(json!({"what": "diff", "id": id, "path": "a.txt"}))
        .await["value"]
        .clone();
    assert_eq!(got["cut"], true);
    assert!(serde_json::to_vec(&got).unwrap().len() <= 150 * 1024);
}

/// The app closed in the middle: whether it was done is not known, and it is not done again.
#[tokio::test]
async fn what_a_closed_app_left_half_done_is_not_repeated() {
    let e = env();
    let rid = Uuid::now_v7();
    nexum_lib::relay::asks::claim(&e.ready.db, rid).unwrap();
    nexum_lib::relay::asks::give_up(&e.ready.db).unwrap();
    assert_eq!(
        e.ask_as(rid, e.create("x")).await,
        json!({"error": "phone.unsure"})
    );
    assert_eq!(e.chats(), 0);
}
