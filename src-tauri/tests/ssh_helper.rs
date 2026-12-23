//! The helper on a host (Phase 4 §6.8.3), all the way: sent over SSH to a server inside the test
//! that really runs commands, started there, and taken up again after the line dropped.
#![cfg(unix)]

mod common;
#[path = "common/ssh_server.rs"]
mod ssh_server;

use nexum_helper::proto::{Start, VERSION};
use nexum_lib::accounts::login::auth_status;
use nexum_lib::adapters::claude::ClaudeAdapter;
use nexum_lib::adapters::pty::{PtyEvent, PtyService};
use nexum_lib::adapters::{AgentAdapter, ClientKind};
use nexum_lib::events::AgentEvent;
use nexum_lib::process::{RunError, output_within};
use nexum_lib::sessions::service::SessionService;
use nexum_lib::ssh::commands::agents_on;
use nexum_lib::ssh::helper::{Helper, Program};
use nexum_lib::ssh::hosts;
use nexum_lib::ssh::install;
use nexum_lib::ssh::link::{Link, Links};
use nexum_lib::ssh::place;
use nexum_lib::storage::Db;
use nexum_lib::{accounts, projects, sessions};
use ssh_server::Fixture;
use std::io::ErrorKind;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

/// A connected host that runs commands.
async fn host(seed: u8) -> (Fixture, Arc<Links>, Arc<Link>) {
    let f = Fixture::start_with(seed, true).await;
    let (links, id) = (Arc::new(Links::default()), Uuid::now_v7());
    let to = f.resolved("accept-new");
    links.connect(id, &to, false, None).await.unwrap();
    let link = links.get(id).unwrap();
    (f, links, link)
}

/// The helper as Cargo built it for this computer.
fn built() -> Vec<u8> {
    let file = concat!(env!("CARGO_MANIFEST_DIR"), "/target/debug/nexum-helper");
    std::fs::read(file).expect("cargo build -p nexum-helper")
}

/// Joins `helper` to the host; the line ends when the returned task is stopped.
async fn join(helper: &Arc<Helper>, link: &Link) -> tokio::task::JoinHandle<()> {
    let line = link.line(&install::connect_command()).await.unwrap();
    tokio::spawn(helper.join(line).await.unwrap())
}

/// `sh -c script` with pipes.
fn sh(script: &str) -> Start {
    Start {
        program: "sh".into(),
        args: vec!["-c".into(), script.into()],
        ..Start::default()
    }
}

/// Reads until `want` was printed.
async fn until(p: &mut Program, want: &str) -> String {
    let mut all = String::new();
    while !all.contains(want) {
        let next = tokio::time::timeout(Duration::from_secs(10), p.out.read()).await;
        let Some(bytes) = next.expect("in time") else {
            break;
        };
        all.push_str(&String::from_utf8_lossy(&bytes));
    }
    all
}

#[tokio::test]
async fn it_is_sent_used_and_removed() {
    let (f, _links, link) = host(40).await;
    assert_eq!(install::version(&link).await.unwrap(), None);
    let system = install::system(&link).await.unwrap();
    assert!(system.ends_with(std::env::consts::ARCH), "{system}");

    install::send(&link, &built()).await.unwrap();
    assert_eq!(install::version(&link).await.unwrap(), Some(VERSION));

    let helper = Arc::new(Helper::default());
    let _line = join(&helper, &link).await;
    assert_eq!(helper.home(), f.dir.path().to_str().unwrap());
    let mut p = helper
        .start(sh("read x; echo got $x; pwd; exit 5"))
        .await
        .unwrap();
    p.control.write(b"it\n");
    assert!(until(&mut p, "\n/").await.starts_with("got it\n"));
    assert_eq!(p.control.wait().await, Some(5));
    let none = Start {
        program: "no-such-program".into(),
        ..Start::default()
    };
    assert!(helper.start(none).await.is_err());

    // Sent again over a helper at work: the old one ends, and the new one answers.
    install::send(&link, &built()).await.unwrap();
    assert_eq!(install::version(&link).await.unwrap(), Some(VERSION));
    install::remove(&link).await.unwrap();
    assert!(!f.dir.path().join(".nexum-helper").exists());
}

#[tokio::test]
async fn a_program_goes_on_while_the_line_is_down() {
    let (_f, _links, link) = host(41).await;
    install::send(&link, &built()).await.unwrap();
    let helper = Arc::new(Helper::default());
    let line = join(&helper, &link).await;
    let script = "echo one; while read x; do echo got $x; done; echo last";
    let mut p = helper.start(sh(script)).await.unwrap();
    until(&mut p, "one\n").await;

    line.abort();
    let _ = line.await;
    assert!(helper.list().await.is_err(), "no line, no answer");
    p.control.write(b"while away\n");
    let _line = join(&helper, &link).await;
    p.control.write(b"back\n");
    p.control.end_input();
    let rest = until(&mut p, "last\n").await;
    assert_eq!(rest, "got while away\ngot back\nlast\n");
    assert_eq!(p.control.wait().await, Some(0));
    assert_eq!(helper.list().await.unwrap(), vec![]);

    // Killed while away: it ends once the line is back.
    let sleeper = helper.start(sh("sleep 60")).await.unwrap();
    assert!(helper.list().await.unwrap()[0].running);
    drop(sleeper);
    install::remove(&link).await.unwrap();
}

/// A connected host with a helper at work, whose folders the app can use.
async fn served(seed: u8) -> (Fixture, Arc<Links>, Arc<Link>, Uuid) {
    let (f, links, link) = host(seed).await;
    let id = Uuid::now_v7();
    serve(&link, id).await;
    (f, links, link, id)
}

/// Puts the helper on a connected host, which the app knows as `id` from then on.
async fn serve(link: &Link, id: Uuid) {
    install::send(link, &built()).await.unwrap();
    let helper = Arc::new(Helper::default());
    join(&helper, link).await;
    place::serve(id, helper);
}

#[tokio::test]
async fn a_command_in_a_folder_there_runs_there() {
    let (f, _links, link, id) = served(42).await;
    std::fs::create_dir(f.dir.path().join("code")).unwrap();
    let dir = place::at(id, f.dir.path().join("code").to_str().unwrap());
    let run = |script: &str| {
        let mut cmd = tokio::process::Command::new("sh");
        cmd.args(["-c", script, "sh"]).arg(dir.join("sub"));
        cmd.current_dir(&dir).env("AT", &dir);
        cmd
    };
    let limit = Duration::from_secs(10);
    let script = "cat; pwd -P; echo $AT; echo $1; echo bad >&2; exit 3";
    let out = output_within(run(script), Some("typed\n".into()), limit)
        .await
        .unwrap();
    let there = place::own(&dir).canonicalize().unwrap();
    let there = there.to_str().unwrap();
    let plain = place::own(&dir);
    let plain = plain.to_str().unwrap();
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        format!("typed\n{there}\n{plain}\n{plain}/sub\n")
    );
    assert_eq!(
        (out.stderr, out.status.code()),
        (b"bad\n".to_vec(), Some(3))
    );

    // Far more than a pipe holds.
    let much = output_within(run("yes | head -c 5000000"), None, limit)
        .await
        .unwrap();
    assert_eq!(much.stdout.len(), 5_000_000);

    // Past its limit it is ended there too.
    let slow = output_within(run("echo $$ > pid; sleep 60"), None, Duration::from_secs(1)).await;
    assert!(matches!(slow, Err(RunError::Timeout)));
    let pid = std::fs::read_to_string(f.dir.path().join("code/pid")).unwrap();
    let alive = || {
        std::process::Command::new("ps")
            .args(["-p", pid.trim()])
            .output()
            .unwrap()
    };
    for _ in 0..50 {
        if !alive().status.success() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert!(!alive().status.success());

    let mut none = tokio::process::Command::new("no-such-program");
    none.current_dir(&dir);
    let none = output_within(none, None, limit).await;
    assert!(matches!(none, Err(RunError::Spawn(e)) if e.kind() == ErrorKind::NotFound));

    install::remove(&link).await.unwrap();
    // Never a program of this computer's instead.
    let mut away = tokio::process::Command::new("pwd");
    away.current_dir(place::at(Uuid::now_v7(), "/tmp"));
    let away = output_within(away, None, limit).await;
    assert!(matches!(away, Err(RunError::Spawn(e)) if e.kind() == ErrorKind::NotConnected));
}

/// Runs git in `dir` on this computer.
fn git(dir: &Path, args: &[&str]) {
    let name = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
    let done = std::process::Command::new("git")
        .args(name)
        .args(args)
        .current_dir(dir)
        .output()
        .unwrap();
    assert!(done.status.success(), "{args:?}: {done:?}");
}

/// Puts a `claude` on the PATH of the host whose home is `home`: signed in, it answers one turn
/// and writes down where it ran, with which variables.
fn fake_claude(home: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let bin = home.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    let script = format!(
        "#!/bin/sh\n[ \"$1\" = auth ] && {{ echo '{{\"loggedIn\":true,\"authMethod\":\"claude.ai\"}}'; exit; }}\npwd -P > {0}/where; env > {0}/vars\nFAKE_CLI_FIXTURE='{1}' exec '{2}' \"$@\"\n",
        home.display(),
        common::claude_fixture("tool_use.jsonl").display(),
        common::fake_cli().display(),
    );
    std::fs::write(bin.join("claude"), script).unwrap();
    let mode = std::fs::Permissions::from_mode(0o755);
    std::fs::set_permissions(bin.join("claude"), mode).unwrap();
    // Whichever shell the user of this computer has.
    let path = format!("export PATH=\"{}:$PATH\"\n", bin.display());
    for file in [".zshrc", ".bash_profile", ".profile"] {
        std::fs::write(home.join(file), &path).unwrap();
    }
}

#[tokio::test]
async fn a_chat_works_in_a_worktree_there() {
    let (f, _links, link) = host(44).await;
    let home = f.dir.path().canonicalize().unwrap();
    fake_claude(&home);
    let code = home.join("code/demo");
    std::fs::create_dir_all(&code).unwrap();
    git(&code, &["init", "-q", "-b", "main"]);
    std::fs::write(code.join("a.txt"), "one").unwrap();
    git(&code, &["add", "."]);
    git(&code, &["commit", "-qm", "one"]);

    let here = tempfile::tempdir().unwrap();
    let db = Arc::new(Db::open(&here.path().join("n.db"), &[7; 32]).unwrap());
    let id = hosts::add(&db, "box", "Box").unwrap().unwrap();
    serve(&link, id).await;
    let project = here.path().join("demo");
    std::fs::create_dir(&project).unwrap();
    let project = projects::add(&db, &project).unwrap().id;

    // The agent there, and its sign-in.
    let found = agents_on(id).await.unwrap();
    assert!(found.contains(&ClientKind::Claude), "{found:?}");
    let account = accounts::on_host(&db, id, ClientKind::Claude, "Box").unwrap();
    let again = accounts::on_host(&db, id, ClientKind::Claude, "Box").unwrap();
    assert_eq!(account, again);
    assert!(accounts::list(&db).unwrap().is_empty());
    assert_eq!(accounts::on_hosts(&db).unwrap().len(), 1);
    let status = auth_status("claude".as_ref(), &account.to_ref(), &[]).await;
    assert!(status.unwrap().unwrap().signed_in);

    let factory = Arc::new(|_| Ok(Box::new(ClaudeAdapter::default()) as Box<dyn AgentAdapter>));
    let svc = SessionService::new(db.clone(), factory);
    let new = |account_id, host| {
        let new = serde_json::json!({
            "projectId": project, "accountId": account_id, "client": "claude", "title": "Fix it",
            "useWorktree": true, "host": host,
        });
        serde_json::from_value(new).unwrap()
    };
    let refused = svc.create(new(account.id, Some(id)), here.path()).await;
    assert_eq!(refused.unwrap_err().code(), "ssh.folder");
    hosts::set_folder(&db, id, project, code.to_str().unwrap()).unwrap();
    let local = accounts::create(&db, ClientKind::Claude, "Here", "#fff", None).unwrap();
    for (account, host) in [(local.id, Some(id)), (account.id, None)] {
        let refused = svc.create(new(account, host), here.path()).await;
        assert_eq!(refused.unwrap_err().code(), "ssh.account");
    }

    let session = svc
        .create(new(account.id, Some(id)), here.path())
        .await
        .unwrap();
    let worktree = session.worktree_path.clone().unwrap();
    let there = place::own(&worktree);
    assert_eq!(place::host(&worktree), Some(id));
    let real = there.canonicalize().unwrap();
    assert!(real.starts_with(home.join(".nexum/worktrees")));
    assert_eq!(std::fs::read_to_string(there.join("a.txt")).unwrap(), "one");

    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let sink = Arc::new(move |e: &AgentEvent| {
        let _ = tx.send(e.clone());
    });
    svc.send(session.id, "hello", sink).await.unwrap();
    let turn = async {
        loop {
            match rx.recv().await.unwrap() {
                AgentEvent::TurnEnd { .. } => break,
                AgentEvent::Error { message } => panic!("{message}"),
                _ => {}
            }
        }
    };
    tokio::time::timeout(Duration::from_secs(20), turn)
        .await
        .unwrap();
    let ran = std::fs::read_to_string(home.join("where")).unwrap();
    assert_eq!(Path::new(ran.trim()), there.canonicalize().unwrap());
    let vars = std::fs::read_to_string(home.join("vars")).unwrap();
    assert!(vars.contains("CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1"));
    assert!(
        !vars.contains("NEXUM_") && !vars.contains("CLAUDE_CONFIG_DIR"),
        "{vars}"
    );
    svc.stop(session.id).await.unwrap();

    // One in use stays in the list.
    assert_eq!(hosts::remove(&db, id).unwrap_err().code(), "ssh.in_use");

    svc.delete_worktree(session.id, None).await.unwrap();
    assert!(!there.exists());
    // The chat goes on in the project's folder there, never in the one here.
    let session = sessions::get(&db, session.id).unwrap().unwrap();
    let dir = svc.work_dir(&session).unwrap();
    assert_eq!(place::own(&dir), code);
    assert_eq!(place::host(&dir), Some(id));
    install::remove(&link).await.unwrap();
}

#[tokio::test]
async fn a_terminal_in_a_folder_there_is_on_the_host() {
    let (_f, _links, link, id) = served(43).await;
    let pty = PtyService::default();
    let open = |dir: &Path| {
        let (tx, rx) = std::sync::mpsc::channel();
        let (program, args) = place::shell(None);
        let sink = Box::new(move |e| {
            let _ = tx.send(e);
        });
        let id = pty.open(&program, &args, dir, &[], 80, 24, sink).unwrap();
        (id, rx)
    };
    let (term, rx) = open(&place::root(id));
    assert!(pty.any_in(&place::root(id)));
    pty.resize(&term, 101, 30).unwrap();
    pty.write(&term, b"stty size; echo at $HOME; exit 4\n")
        .unwrap();
    let read = move || {
        let (mut all, mut code) = (String::new(), None);
        while let Ok(e) = rx.recv_timeout(Duration::from_secs(10)) {
            match e {
                PtyEvent::Data(b) => all.push_str(&String::from_utf8_lossy(&b)),
                PtyEvent::Exit(c) => {
                    code = Some(c);
                    break;
                }
                PtyEvent::Moved => {}
            }
        }
        (all, code)
    };
    let (all, code) = tokio::task::spawn_blocking(read).await.unwrap();
    assert!(all.contains("30 101") && all.contains("at /"), "{all}");
    assert_eq!(code, Some(Some(4)));
    assert!(pty.write(&term, b"x").is_err());

    // One on a host that is away says so and ends.
    let (_, rx) = open(&place::root(Uuid::now_v7()));
    let said = tokio::task::spawn_blocking(move || rx.iter().collect::<Vec<_>>());
    let said = said.await.unwrap();
    assert!(matches!(
        &said[..],
        [PtyEvent::Data(_), PtyEvent::Exit(None)]
    ));
    install::remove(&link).await.unwrap();
}

/// Against a real `sshd`: `NEXUM_SSH_CONFIG` names a config with a host `real`.
#[tokio::test]
#[ignore]
async fn spike_a_real_sshd() {
    let to = nexum_lib::ssh::config::resolve("real").await.unwrap();
    for system in [false, true] {
        let (links, id) = (Arc::new(Links::default()), Uuid::now_v7());
        links.connect(id, &to, system, None).await.unwrap();
        let link = links.get(id).unwrap();
        let bytes = built();
        let sent = install::send(&link, &bytes);
        let sent = tokio::time::timeout(Duration::from_secs(20), sent).await;
        println!("system {system}: {sent:?}");
        sent.expect("in time").unwrap();
        let helper = Arc::new(Helper::default());
        let _line = join(&helper, &link).await;
        let mut p = helper.start(sh("echo hi; pwd")).await.unwrap();
        assert!(until(&mut p, "home\n").await.starts_with("hi\n"));
        install::remove(&link).await.unwrap();
    }
}
