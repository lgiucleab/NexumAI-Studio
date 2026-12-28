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
use nexum_lib::files::{FileError, Folder, Kind, Op};
use nexum_lib::formatter::{self, FormatSettings};
use nexum_lib::git::{self as app_git, GitError, merge, review};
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
    // Its exit can come before the end of its outputs; it is forgotten after both.
    let gone = async {
        while !helper.list().await.unwrap().is_empty() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    };
    tokio::time::timeout(Duration::from_secs(10), gone)
        .await
        .expect("forgotten in time");

    // Killed while away: it ends once the line is back.
    let sleeper = helper.start(sh("sleep 60")).await.unwrap();
    assert!(helper.list().await.unwrap()[0].running);
    drop(sleeper);
    install::remove(&link).await.unwrap();
}

#[tokio::test]
async fn what_an_earlier_run_of_the_app_left_ends_there() {
    let (_f, _links, link) = host(47).await;
    install::send(&link, &built()).await.unwrap();
    let (mine, other) = (Uuid::now_v7(), Uuid::now_v7());
    let elsewhere = Arc::new(Helper::of(other));
    let _other = join(&elsewhere, &link).await;
    elsewhere.start(sh("sleep 60")).await.unwrap();
    let before = Arc::new(Helper::of(mine));
    let line = join(&before, &link).await;
    before.start(sh("sleep 60")).await.unwrap();
    assert_eq!(before.list().await.unwrap().len(), 2);
    line.abort();
    let _ = line.await;

    // The app starts again and knows nothing of it; another computer's program is not touched.
    let now = Arc::new(Helper::of(mine));
    let _line = join(&now, &link).await;
    let started = now.start(sh("sleep 60")).await.unwrap();
    let mut left = vec![];
    for _ in 0..50 {
        left = now.list().await.unwrap();
        if left.len() == 2 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let ids: Vec<_> = left.iter().map(|p| p.id.as_str()).collect();
    assert_eq!(ids.len(), 2, "{ids:?}");
    assert!(ids.contains(&started.control.id.as_str()));
    assert!(ids.iter().any(|id| id.starts_with(&other.to_string())));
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
    // One git there can no longer remove goes too.
    let session = svc
        .create(new(account.id, Some(id)), here.path())
        .await
        .unwrap();
    let there = place::own(session.worktree_path.as_ref().unwrap());
    std::fs::remove_file(there.join(".git")).unwrap();
    svc.delete_worktree(session.id, None).await.unwrap();
    assert!(!there.exists());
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

/// Runs git in `dir` as `git` does, though it may fail.
fn try_git(dir: &Path, args: &[&str]) {
    let name = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
    let mut cmd = std::process::Command::new("git");
    cmd.args(name).args(args).current_dir(dir);
    cmd.output().unwrap();
}

/// A repository `code` in the home folder of the host, and that folder as the app knows it.
fn code_there(f: &Fixture, id: Uuid) -> (std::path::PathBuf, Folder) {
    let code = f.dir.path().canonicalize().unwrap().join("code");
    std::fs::create_dir_all(&code).unwrap();
    git(&code, &["init", "-q", "-b", "main"]);
    git(&code, &["config", "user.name", "t"]);
    git(&code, &["config", "user.email", "t@example.com"]);
    std::fs::write(code.join("a.txt"), "one\n").unwrap();
    std::fs::write(code.join(".gitignore"), "dist\n").unwrap();
    git(&code, &["add", "."]);
    git(&code, &["commit", "-qm", "one"]);
    let folder = Folder {
        dir: place::at(id, code.to_str().unwrap()),
        home: "/nowhere".into(),
        extra: vec![],
    };
    (code, folder)
}

#[tokio::test]
async fn files_there_are_read_and_changed_with_the_same_rules() {
    let (f, _links, link, id) = served(45).await;
    let (code, at) = code_there(&f, id);
    let read = |path: &str| {
        let op = Op::Read {
            path: path.into(),
            kind: Kind::Text,
        };
        at.run(op, vec![])
    };
    let save = |path: &str, expected: Option<&str>, text: &str| {
        let op = Op::Save {
            path: path.into(),
            expected: expected.map(Into::into),
        };
        at.run(op, text.into())
    };
    assert_eq!(read("a.txt").await.unwrap().bytes, b"one\n");
    save("a.txt", Some("one\n"), "two é\n").await.unwrap();
    let text = std::fs::read_to_string(code.join("a.txt")).unwrap();
    assert_eq!(text, "two é\n");
    let changed = save("a.txt", Some("one\n"), "three\n").await;
    assert!(matches!(changed, Err(FileError::Changed)));

    let new = |path: &str, folder| Op::Create {
        path: path.into(),
        folder,
    };
    at.run(new("dist/x.js", false), vec![]).await.unwrap();
    let again = at.run(new("dist", true), vec![]).await;
    assert!(matches!(again, Err(FileError::Exists)));
    let copy = Op::Duplicate {
        path: "a.txt".into(),
    };
    assert_eq!(at.run(copy, vec![]).await.unwrap().path, "a 2.txt");
    let moved = Op::Rename {
        path: "a 2.txt".into(),
        to: "b.txt".into(),
    };
    at.run(moved, vec![]).await.unwrap();
    let import = Op::Import {
        folder: String::new(),
        name: "p.png".into(),
    };
    at.run(import, vec![0, 159, 146, 150]).await.unwrap();
    assert_eq!(
        std::fs::read(code.join("p.png")).unwrap(),
        [0, 159, 146, 150]
    );
    let mut all = at.list("").await.unwrap();
    all.sort_by(|a, b| a.name.cmp(&b.name));
    let seen: Vec<_> = all.iter().map(|e| (e.name.as_str(), e.ignored)).collect();
    let want = [".gitignore", "a.txt", "b.txt", "dist", "p.png"];
    assert_eq!(seen, want.map(|name| (name, name == "dist")));

    // An agent's own folder there stays closed, and so does all outside the project.
    let home = f.dir.path();
    std::fs::create_dir_all(home.join(".claude")).unwrap();
    std::fs::write(home.join(".claude/x"), "secret").unwrap();
    std::os::unix::fs::symlink(home.join(".claude/x"), code.join("link")).unwrap();
    assert!(matches!(read("link").await, Err(FileError::Outside)));
    assert!(matches!(
        read("../.claude/x").await,
        Err(FileError::Outside)
    ));
    let whole = Folder {
        dir: place::root(id),
        ..at.clone()
    };
    let op = Op::Read {
        path: ".claude/x".into(),
        kind: Kind::Text,
    };
    let closed = whole.run(op, vec![]).await;
    assert!(matches!(closed, Err(FileError::Private)));

    // Dropped on a terminal: a copy there, with only its own name.
    let drop = Op::Drop {
        name: "../shot.png".into(),
    };
    let dropped = at.run(drop, b"png".to_vec()).await.unwrap().path;
    assert!(dropped.ends_with("/shot.png"), "{dropped}");
    assert_eq!(std::fs::read(&dropped).unwrap(), b"png");
    std::fs::remove_dir_all(Path::new(&dropped).parent().unwrap()).unwrap();

    // The project's formatter runs there.
    let format = FormatSettings {
        on: true,
        command: "sh -c \"cat; pwd -P\"".into(),
        files: String::new(),
    };
    let done = formatter::format(&format, &at.dir, "a.txt", "x\n".into()).await;
    assert_eq!(done.unwrap(), Some(format!("x\n{}\n", code.display())));

    // Only this computer's apps can be handed a file, and only one of this computer.
    assert!(at.here().is_err());
    install::remove(&link).await.unwrap();
    let away = Folder {
        dir: place::at(Uuid::now_v7(), "/tmp"),
        ..at.clone()
    };
    let gone = away.list("").await;
    assert!(matches!(gone, Err(FileError::Io(e)) if e.kind() == ErrorKind::NotConnected));
}

#[tokio::test]
async fn changes_there_are_shown_undone_resolved_and_committed() {
    let (f, _links, link, id) = served(46).await;
    let (code, at) = code_there(&f, id);
    let dir = &at.dir;

    std::fs::write(code.join("new.txt"), "x\ny\n").unwrap();
    std::fs::write(code.join("bin"), [0, 1, 2]).unwrap();
    let shown = review::file_diff(dir, "new.txt", None, false)
        .await
        .unwrap();
    assert!(shown.untracked && !shown.binary);
    assert_eq!(shown.hunks[0].lines.len(), 2);
    let binary = review::file_diff(dir, "bin", None, false).await.unwrap();
    assert!(binary.binary);
    let now = app_git::compare::text(dir, "new.txt", false).await;
    assert_eq!(now.unwrap().as_deref(), Some("x\ny\n"));
    review::undo_file(dir, "bin").await.unwrap();
    assert!(!code.join("bin").exists());

    review::keep_file(dir, "new.txt").await.unwrap();
    assert!(review::has_kept(dir).await.unwrap());
    app_git::source_control::commit(dir, "Add new", false)
        .await
        .unwrap();
    let said = app_git::run(dir, &["log", "-1", "--format=%s"], Duration::from_secs(5)).await;
    assert_eq!(said.unwrap(), "Add new\n");
    let blamed = app_git::blame::blame(&dir.join("new.txt")).await.unwrap();
    assert_eq!(blamed.unwrap().lines.len(), 2);

    // A merge that stops: its conflict is read, resolved and finished there.
    git(&code, &["checkout", "-q", "-b", "side", "HEAD~1"]);
    std::fs::write(code.join("a.txt"), "side\n").unwrap();
    git(&code, &["commit", "-qam", "side"]);
    git(&code, &["checkout", "-q", "main"]);
    std::fs::write(code.join("a.txt"), "main\n").unwrap();
    git(&code, &["commit", "-qam", "main"]);
    assert_eq!(merge::merging(dir).await, None);
    try_git(&code, &["merge", "-q", "side"]);
    assert_eq!(merge::merging(dir).await.as_deref(), Some("side"));
    let file = merge::conflict_file(dir, "a.txt").await.unwrap();
    assert_eq!(file.segments.len(), 1);
    merge::resolve(dir, "a.txt", 0, None, merge::Side::Theirs)
        .await
        .unwrap();
    assert_eq!(
        std::fs::read_to_string(code.join("a.txt")).unwrap(),
        "side\n"
    );
    merge::finish(dir).await.unwrap();
    assert_eq!(merge::merging(dir).await, None);

    // What a reply changed goes back, by the path its agent said.
    let undo = |path: &Path| Op::Undo {
        diffs: vec![(
            path.to_str().unwrap().into(),
            "@@ -1,1 +1,1 @@\n-main\n+side\n".into(),
        )],
    };
    at.run(undo(&code.join("a.txt")), vec![]).await.unwrap();
    assert_eq!(
        std::fs::read_to_string(code.join("a.txt")).unwrap(),
        "main\n"
    );
    let twice = at.run(undo(&code.join("a.txt")), vec![]).await;
    assert!(matches!(twice, Err(FileError::Edited(name)) if name == "a.txt"));

    install::remove(&link).await.unwrap();
    let away = place::at(Uuid::now_v7(), "/tmp");
    let gone = review::file_diff(&away, "a", None, false).await;
    assert!(matches!(gone, Err(GitError::HostAway)));
}

#[tokio::test]
async fn a_port_there_is_open_on_this_computer_only() {
    use nexum_lib::ssh::ports;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let (_f, _links, link, id) = served(48).await;
    // A server on the host that answers what it is told, once the other side is done.
    let there = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = there.local_addr().unwrap().port();
    let server = tokio::spawn(async move {
        loop {
            let (mut c, _) = there.accept().await.unwrap();
            tokio::spawn(async move {
                let mut all = vec![];
                c.read_to_end(&mut all).await.unwrap();
                c.write_all(b"heard ").await.unwrap();
                c.write_all(&all).await.unwrap();
            });
        }
    });
    let found = ports::there(id).await.unwrap();
    let mine = found.iter().find(|p| p.port == port).expect("listed");
    assert!(mine.name.is_some());

    // The same number is taken, by that server: another one is found.
    let open = ports::open(id, port, None).await.unwrap();
    assert_ne!(open.here, port);
    assert!(open.addresses.iter().all(|a| a.ip().is_loopback()));
    let ask = async |text: Vec<u8>| {
        let mut c = tokio::net::TcpStream::connect(("127.0.0.1", open.here)).await?;
        c.write_all(&text).await?;
        c.shutdown().await?;
        let mut all = vec![];
        c.read_to_end(&mut all).await?;
        std::io::Result::Ok(all)
    };
    let much = vec![7u8; 3_000_000];
    let (one, two) = tokio::join!(ask(b"one".to_vec()), ask(much.clone()));
    assert_eq!(one.unwrap(), b"heard one");
    assert_eq!(two.unwrap()[6..], much[..]);
    // One the user asks for by number is that one, or none.
    let taken = ports::open(id, port, Some(open.here)).await;
    assert!(matches!(taken, Err(e) if e.kind() == ErrorKind::AddrInUse));

    // Nobody answers there: the caller is not left waiting.
    server.abort();
    let _ = server.await;
    let none = tokio::time::timeout(Duration::from_secs(10), ask(b"x".to_vec())).await;
    assert!(none.expect("in time").unwrap_or_default().is_empty());
    let here = open.here;
    drop(open);
    tokio::time::sleep(Duration::from_millis(100)).await;
    let closed = tokio::net::TcpStream::connect(("127.0.0.1", here)).await;
    assert!(closed.is_err());
    install::remove(&link).await.unwrap();
}

/// A `wsl.exe` as far as Nexum uses it. It writes down each start of a distribution that was not
/// running.
fn fake_wsl(dir: &Path) -> std::path::PathBuf {
    use std::os::unix::fs::PermissionsExt;
    let file = dir.join("wsl.exe");
    let script = "#!/bin/sh\ncd \"$(dirname \"$0\")\" || exit 1\n\
        if [ \"$*\" = '--list --running --quiet' ]; then cat running 2>/dev/null; exit 0; fi\n\
        [ \"$1 $3\" = '-d --exec' ] || exit 9\n\
        [ \"$2\" = Ubuntu ] || { echo 'no such distribution'; exit 255; }\n\
        [ -e running ] || { echo Ubuntu > running; echo started >> starts; }\n\
        shift 3; HOME=\"$PWD\" exec \"$@\"\n";
    std::fs::write(&file, script).unwrap();
    std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
    file
}

#[tokio::test]
async fn a_distribution_is_used_like_a_host_and_started_only_by_the_user() {
    use nexum_lib::ssh::{SshError, wsl};
    // Short: the helper's socket is in it.
    let dir = tempfile::tempdir_in("/tmp").unwrap();
    let home = dir.path().canonicalize().unwrap();
    let program = fake_wsl(&home);
    let ubuntu = wsl::Distro::new(program.clone(), "Ubuntu");
    let links = Arc::new(Links::default());
    let id = Uuid::now_v7();

    // Nobody asked: it stays off, and is not tried again and again.
    let asleep = links.connect_by(id, ubuntu.clone().open(false)).await;
    let asleep = asleep.unwrap_err();
    assert!(matches!(asleep, SshError::Stopped) && asleep.needs_user());
    assert!(!home.join("starts").exists());

    links
        .connect_by(id, ubuntu.clone().open(true))
        .await
        .unwrap();
    let link = links.get(id).unwrap();
    assert_eq!(install::version(&link).await.unwrap(), None);
    install::send(&link, &built()).await.unwrap();
    let helper = Arc::new(Helper::default());
    let line = join(&helper, &link).await;
    assert_eq!(helper.home(), home.to_str().unwrap());
    let mut p = helper.start(sh("echo \"it's $((1 + 1))\"")).await.unwrap();
    assert_eq!(until(&mut p, "\n").await, "it's 2\n");
    install::remove(&link).await.unwrap();
    line.await.unwrap();

    // Running already: it is taken up again by itself.
    links.disconnect(id).await;
    links.connect_by(id, ubuntu.open(false)).await.unwrap();
    let starts = std::fs::read_to_string(home.join("starts")).unwrap();
    assert_eq!(starts, "started\n");

    let gone = wsl::Distro::new(program, "Debian").open(true).await;
    let Err(SshError::Unreachable(said)) = gone else {
        panic!("reached one that is not there");
    };
    assert_eq!(said, "no such distribution");
}

#[tokio::test]
async fn an_agent_and_a_terminal_there_go_on_without_the_app() {
    let (f, _links, link) = host(48).await;
    let home = f.dir.path().canonicalize().unwrap();
    fake_claude(&home);
    let wait = |name: &str| {
        format!(
            "while [ ! -e {}/{name} ]; do sleep 0.05; done",
            home.display()
        )
    };
    let word = |w: &str| {
        let delta = format!(
            r#"{{"type":"stream_event","event":{{"type":"content_block_delta","delta":{{"type":"text_delta","text":"{w}"}}}},"parent_tool_use_id":null}}"#
        );
        format!("echo '{delta}'")
    };
    let script = format!(
        "#!/bin/sh\nread -r l\necho '{}'\n{}\n{}\n{}\necho '{}'\nread -r l\n",
        r#"{"type":"system","subtype":"init","session_id":"c1","model":"m"}"#,
        word("one "),
        wait("go"),
        word("two "),
        r#"{"type":"result","subtype":"success","is_error":false,"result":"x"}"#,
    );
    std::fs::write(home.join("bin/claude"), script).unwrap();

    let here = tempfile::tempdir().unwrap();
    let db = Arc::new(Db::open(&here.path().join("n.db"), &[7; 32]).unwrap());
    let id = hosts::add(&db, "box", "Box").unwrap().unwrap();
    let code = home.join("code/demo");
    std::fs::create_dir_all(&code).unwrap();
    git(&code, &["init", "-q", "-b", "main"]);
    git(&code, &["commit", "-qm", "one", "--allow-empty"]);
    let project = here.path().join("demo");
    std::fs::create_dir(&project).unwrap();
    let project = projects::add(&db, &project).unwrap().id;
    hosts::set_folder(&db, id, project, code.to_str().unwrap()).unwrap();
    let account = accounts::on_host(&db, id, ClientKind::Claude, "Box").unwrap();
    install::send(&link, &built()).await.unwrap();
    place::keep(true);
    // A run of the app: its helper, its chats, and its line.
    let app = || async {
        let helper = Arc::new(Helper::of(id));
        let line = join(&helper, &link).await;
        place::serve(id, helper.clone());
        let factory = Arc::new(|_| Ok(Box::new(ClaudeAdapter::default()) as Box<dyn AgentAdapter>));
        (SessionService::new(db.clone(), factory), helper, line)
    };
    let quit = |svc: SessionService, line: tokio::task::JoinHandle<()>| async move {
        svc.shutdown_all().await;
        place::flush().await;
        line.abort();
        let _ = line.await;
    };
    let said = |chat: Uuid| {
        let all = sessions::messages::list(&db, chat).unwrap();
        let text = |e| match e {
            AgentEvent::TextDelta { text } => Some(text),
            _ => None,
        };
        all.into_iter()
            .filter_map(|m| text(m.event))
            .collect::<String>()
    };
    let nowhere = || Arc::new(|_: &AgentEvent| {});

    let (svc, helper, line) = app().await;
    let new = serde_json::json!({
        "projectId": project, "accountId": account.id, "client": "claude", "title": "t",
        "useWorktree": true, "host": id,
    });
    let chat = svc.create(serde_json::from_value(new).unwrap(), here.path());
    let chat = chat.await.unwrap().id;
    svc.send(chat, "go", nowhere()).await.unwrap();
    let pty = PtyService::default();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let (program, args) = place::shell(Some("echo at $HOME; sleep 60"));
    let dir = place::at(id, home.to_str().unwrap());
    let sink = Box::new(move |e| drop(tx.send(e)));
    let tab = "its tab".to_string();
    pty.open_kept(helper, tab, &program, &args, &dir, &[], 80, 24, sink);
    let first = tokio::time::timeout(Duration::from_secs(10), rx.recv()).await;
    assert!(matches!(first, Ok(Some(PtyEvent::Data(_)))));
    assert!(
        pty.programs().is_empty(),
        "its process is not on this computer"
    );
    for _ in 0..200 {
        if said(chat) == "one " {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(svc.at_work(), (1, 1, 0));
    pty.kill_all();
    quit(svc, line).await;
    assert_eq!(said(chat), "one ");
    std::fs::write(home.join("go"), "").unwrap();

    // The app opens: the chat waits until its host is connected.
    let (svc, helper, line) = app().await;
    let back = svc.take_up(None, None, |_| nowhere()).await.unwrap();
    assert_eq!((back.back.len(), back.cut_off.len()), (0, 0));
    let mut back = svc
        .take_up(Some(id), Some(&helper), |_| nowhere())
        .await
        .unwrap();
    assert_eq!(back.back.pop().map(|b| b.id), Some(chat));
    assert_eq!(said(chat), "one two ");
    let kept = PtyService::default().kept(&helper).await.unwrap();
    assert_eq!(kept.len(), 1);
    assert!(kept[0].text.contains("at /"), "{:?}", kept[0].text);
    quit(svc, line).await;

    // The user wants nothing to go on any more: what is left ends when the host is connected.
    place::keep(false);
    let (svc, helper, line) = app().await;
    for _ in 0..100 {
        if helper.ours().await.unwrap().is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(helper.ours().await.unwrap(), vec![]);
    place::keep(true);
    quit(svc, line).await;
    install::remove(&link).await.unwrap();
}
