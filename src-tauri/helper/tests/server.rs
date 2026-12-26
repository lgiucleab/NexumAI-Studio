//! The helper as the app sees it: programs start, print, get input and end, and a dropped
//! connection loses nothing.
#![cfg(unix)]

use nexum_helper::proto::{self, Ask, Listed, Numbered, Pipe, Say, Start, VERSION};
use nexum_helper::server::{self, Server};
use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::io::{DuplexStream, ReadHalf, WriteHalf};

/// One connection of the app.
struct App<R, W> {
    from: R,
    to: W,
    n: u64,
}

type Local = App<ReadHalf<DuplexStream>, WriteHalf<DuplexStream>>;

/// Connects to `server` without a socket.
async fn app(server: &Arc<Server>) -> Local {
    let (ours, theirs) = tokio::io::duplex(64 * 1024);
    let (from, to) = tokio::io::split(theirs);
    tokio::spawn(server.clone().talk(from, to));
    let (from, to) = tokio::io::split(ours);
    let mut app = App { from, to, n: 0 };
    let hello = app.next().await.0;
    assert!(matches!(
        hello,
        Say::Hello {
            version: VERSION,
            ..
        }
    ));
    app
}

impl<R: AsyncRead + Unpin, W: AsyncWrite + Unpin> App<R, W> {
    /// Asks something and returns its number.
    async fn ask(&mut self, ask: Ask, bytes: &[u8]) -> u64 {
        self.n += 1;
        let ask = Numbered { n: self.n, ask };
        proto::write(&mut self.to, &ask, bytes).await.unwrap();
        self.n
    }

    /// The next thing the helper says.
    async fn next(&mut self) -> (Say, Vec<u8>) {
        let next = tokio::time::timeout(Duration::from_secs(10), proto::read(&mut self.from));
        next.await.expect("in time").unwrap().expect("a frame")
    }

    /// Starts `start` as `id`.
    async fn start(&mut self, id: &str, start: Start) {
        self.ask(
            Ask::Start {
                id: id.into(),
                start,
            },
            b"",
        )
        .await;
    }

    /// Starts `sh -c script` as `id`.
    async fn sh(&mut self, id: &str, script: &str, terminal: Option<(u16, u16)>) {
        let args = vec!["-c".into(), script.into()];
        let program = "/bin/sh".into();
        self.start(
            id,
            Start {
                program,
                args,
                terminal,
                ..Start::default()
            },
        )
        .await;
    }

    /// Reads the outputs of a program until it ended and both are at their end.
    async fn rest(&mut self) -> (String, String, Option<i32>) {
        let (mut out, mut err, mut ends, mut exit) = (vec![], vec![], 0, None);
        while ends < 2 || exit.is_none() {
            match self.next().await {
                (
                    Say::Output {
                        pipe: Pipe::Out, ..
                    },
                    b,
                ) => out.extend(b),
                (
                    Say::Output {
                        pipe: Pipe::Err, ..
                    },
                    b,
                ) => err.extend(b),
                (Say::End { .. }, _) => ends += 1,
                (Say::Exit { code, .. }, _) => exit = Some(code),
                _ => {}
            }
        }
        let text = |b: Vec<u8>| String::from_utf8(b).unwrap();
        (text(out), text(err), exit.unwrap())
    }

    /// Reads until `want` was printed; returns how much came.
    async fn until(&mut self, want: &str) -> u64 {
        let mut all = vec![];
        while !String::from_utf8_lossy(&all).contains(want) {
            if let (Say::Output { .. }, b) = self.next().await {
                all.extend(b);
            }
        }
        all.len() as u64
    }
}

/// The variables programs start with here.
fn env(home: &Path) -> HashMap<String, String> {
    HashMap::from([
        ("PATH".into(), std::env::var("PATH").unwrap()),
        ("HOME".into(), home.to_str().unwrap().into()),
        ("GONE".into(), "here".into()),
    ])
}

#[tokio::test]
async fn a_program_runs_and_says_how_it_ended() {
    let dir = tempfile::tempdir().unwrap();
    let server = Server::new(dir.path(), env(dir.path()));
    let mut app = app(&server).await;
    let start = Start {
        program: "sh".into(),
        args: vec![
            "-c".into(),
            "echo $ADDED ${GONE-none}; pwd >&2; exit 3".into(),
        ],
        cwd: Some("/".into()),
        env: vec![("ADDED".into(), Some("yes".into())), ("GONE".into(), None)],
        ..Start::default()
    };
    app.start("a", start).await;
    assert_eq!(
        app.rest().await,
        ("yes none\n".into(), "/\n".into(), Some(3))
    );

    let program = "no-such-program".into();
    app.start(
        "b",
        Start {
            program,
            ..Start::default()
        },
    )
    .await;
    assert!(matches!(
        app.next().await.0,
        Say::Failed { missing: true, .. }
    ));
    let (program, cwd) = ("sh".into(), Some("/no/such".into()));
    app.start(
        "b",
        Start {
            program,
            cwd,
            ..Start::default()
        },
    )
    .await;
    assert!(matches!(
        app.next().await.0,
        Say::Failed { missing: false, .. }
    ));
}

#[tokio::test]
async fn a_dropped_connection_loses_and_repeats_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let server = Server::new(dir.path(), env(dir.path()));
    let mut first = app(&server).await;
    first
        .sh(
            "a",
            "echo one; while read x; do echo got $x; done; echo last",
            None,
        )
        .await;
    let had = first.until("one\n").await;
    first
        .ask(
            Ask::Input {
                id: "a".into(),
                at: 0,
            },
            b"1\n",
        )
        .await;
    // The answer to it was still on its way when the line broke.
    tokio::time::sleep(Duration::from_millis(200)).await;
    drop(first);

    let mut second = app(&server).await;
    second
        .ask(
            Ask::Attach {
                id: "a".into(),
                out: had,
                err: 0,
            },
            b"",
        )
        .await;
    assert_eq!(second.until("got 1\n").await, 6);
    // Sent again from the start, with more: only what is new arrives.
    second
        .ask(
            Ask::Input {
                id: "a".into(),
                at: 0,
            },
            b"1\n2\n",
        )
        .await;
    second.ask(Ask::EndInput { id: "a".into() }, b"").await;
    assert_eq!(
        second.rest().await,
        ("got 2\nlast\n".into(), String::new(), Some(0))
    );

    second.ask(Ask::Forget { id: "a".into() }, b"").await;
    let re = second.ask(Ask::List, b"").await;
    assert_eq!(second.next().await.0, Say::Programs { re, all: vec![] });
}

#[tokio::test]
async fn a_program_waits_for_an_app_that_reads_slowly() {
    let dir = tempfile::tempdir().unwrap();
    let server = Server::new(dir.path(), env(dir.path()));
    let mut app = app(&server).await;
    // 8 MB, far more than it may run ahead.
    app.sh("a", "head -c 8000000 /dev/zero", None).await;
    let (mut had, mut ends, mut exit) = (0u64, 0, false);
    while ends < 2 || !exit {
        match app.next().await {
            (Say::Output { id, pipe, at }, b) => {
                assert_eq!(at, had, "nothing left out");
                had += b.len() as u64;
                app.ask(Ask::Seen { id, pipe, to: had }, b"").await;
            }
            (Say::End { .. }, _) => ends += 1,
            (Say::Exit { .. }, _) => exit = true,
            _ => {}
        }
    }
    assert_eq!(had, 8_000_000);
}

#[tokio::test]
async fn a_terminal_has_a_size_and_ends_with_all_it_started() {
    let dir = tempfile::tempdir().unwrap();
    let server = Server::new(dir.path(), env(dir.path()));
    let mut app = app(&server).await;
    // What it leaves running holds the terminal open: `End` comes only once that is gone too.
    let script = "stty size; read x; stty size; sleep 60 & wait";
    app.sh("t", script, Some((90, 30))).await;
    app.until("30 90").await;
    app.ask(
        Ask::Resize {
            id: "t".into(),
            cols: 100,
            rows: 40,
        },
        b"",
    )
    .await;
    app.ask(
        Ask::Input {
            id: "t".into(),
            at: 0,
        },
        b"\n",
    )
    .await;
    app.until("40 100").await;
    app.ask(Ask::Kill { id: "t".into() }, b"").await;
    let (mut end, mut exit) = (false, false);
    while !(end && exit) {
        match app.next().await.0 {
            Say::End { .. } => end = true,
            Say::Exit { .. } => exit = true,
            _ => {}
        }
    }
}

#[tokio::test]
async fn the_helper_ends_when_idle_and_keeps_what_was_not_read() {
    let home = tempfile::tempdir().unwrap();
    let dir = server::folder(home.path());
    let idle = Duration::from_millis(300);
    let run = |idle| {
        let (dir, env) = (dir.clone(), env(home.path()));
        tokio::spawn(async move { server::serve(&dir, env, idle).await })
    };
    let connect = || async {
        loop {
            if let Ok(mut s) = tokio::net::UnixStream::connect(dir.join("socket")).await {
                let key = std::fs::read(dir.join("key")).unwrap();
                s.write_all(&key).await.unwrap();
                let (from, to) = s.into_split();
                let mut app = App { from, to, n: 0 };
                app.next().await;
                return app;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    };
    let first = run(idle);
    let mut app = connect().await;
    app.sh("a", "sleep 0.6; echo done; echo oops >&2; exit 4", None)
        .await;
    // A second helper leaves the first one alone.
    run(idle).await.unwrap().unwrap();
    drop(app);
    first.await.unwrap().unwrap();
    assert!(!dir.join("socket").exists());

    run(Duration::from_secs(60));
    let mut app = connect().await;
    let re = app.ask(Ask::List, b"").await;
    let all = vec![Listed {
        id: "a".into(),
        running: false,
        tag: None,
        pid: None,
        lost: false,
    }];
    assert_eq!(app.next().await.0, Say::Programs { re, all });
    app.ask(
        Ask::Attach {
            id: "a".into(),
            out: 0,
            err: 0,
        },
        b"",
    )
    .await;
    assert_eq!(
        app.rest().await,
        ("done\n".into(), "oops\n".into(), Some(4))
    );
    app.ask(Ask::Quit, b"").await;
}

#[tokio::test]
async fn connect_starts_the_helper_which_outlives_it() {
    let home = tempfile::tempdir().unwrap();
    // Two runs of the program itself, as SSH does; the shell is one that reads no files.
    let run = || {
        let mut child = tokio::process::Command::new(env!("CARGO_BIN_EXE_nexum-helper"))
            .arg("connect")
            .env("HOME", home.path())
            .env("SHELL", "/bin/sh")
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        let (from, to) = (child.stdout.take().unwrap(), child.stdin.take().unwrap());
        (child, App { from, to, n: 0 })
    };
    let (child, mut app) = run();
    proto::greeting(&mut app.from).await.unwrap();
    assert!(matches!(app.next().await.0, Say::Hello { .. }));
    app.sh("a", "sleep 0.3; echo still here", None).await;
    assert!(matches!(app.next().await.0, Say::Started { .. }));
    drop((child, app));
    let (_child, mut app) = run();
    proto::greeting(&mut app.from).await.unwrap();
    app.next().await;
    app.ask(
        Ask::Attach {
            id: "a".into(),
            out: 0,
            err: 0,
        },
        b"",
    )
    .await;
    assert_eq!(app.rest().await.0, "still here\n");
    let re = app.ask(Ask::Quit, b"").await;
    assert_eq!(app.next().await.0, Say::Done { re });
}

/// Asks for `id` as an app that was closed does: the frame that says how it stands.
async fn rejoin(app: &mut Local, id: &str) -> (Say, String) {
    app.ask(Ask::Rejoin { id: id.into() }, b"").await;
    let (say, bytes) = app.next().await;
    (say, String::from_utf8(bytes).unwrap())
}

#[tokio::test]
async fn a_closed_app_finds_its_terminals_as_they_were() {
    let dir = tempfile::tempdir().unwrap();
    let server = Server::new(dir.path(), env(dir.path()));
    let mut first = app(&server).await;
    // It asks its terminal where the cursor is once nobody is there to answer.
    let script = "stty -echo raw; printf 'one\\r\\n\\033[31mred'; read go; printf '\\033[6n'; \
                  dd bs=1 count=6 2>/dev/null | tr '\\033' E; printf ' two'; sleep 60";
    let start = Start {
        program: "/bin/sh".into(),
        args: vec!["-c".into(), script.replace("\\\\", "\\")],
        terminal: Some((40, 6)),
        tag: Some("mine".into()),
        ..Start::default()
    };
    first.start("t", start).await;
    first.until("red").await;
    first
        .ask(
            Ask::Input {
                id: "t".into(),
                at: 0,
            },
            b"\n",
        )
        .await;
    drop(first);
    tokio::time::sleep(Duration::from_millis(500)).await;

    let mut second = app(&server).await;
    second.ask(Ask::List, b"").await;
    let Say::Programs { all, .. } = second.next().await.0 else {
        panic!("no list")
    };
    assert_eq!(
        (all[0].tag.as_deref(), all[0].running),
        (Some("mine"), true)
    );
    assert!(all[0].pid.is_some());
    let (say, text) = rejoin(&mut second, "t").await;
    let Say::Rejoined {
        out,
        input: 1,
        terminal: Some((40, 6)),
        ..
    } = say
    else {
        panic!("{say:?}")
    };
    assert!(text.contains("one\r\n\x1b[0;31mredE[2;4R two"), "{text:?}");
    // What comes next follows right behind it, and the end is told: of the output and of the
    // program, in either order.
    second.ask(Ask::Kill { id: "t".into() }, b"").await;
    let (mut ended, mut exited) = (false, false);
    while !(ended && exited) {
        match second.next().await.0 {
            Say::Output { at, .. } => assert_eq!(at, out),
            Say::End { .. } => ended = true,
            Say::Exit { .. } => exited = true,
            _ => {}
        }
    }
    let (say, text) = rejoin(&mut second, "t").await;
    assert!(matches!(say, Say::Rejoined { .. }) && text.contains("red"));
    assert!(matches!(second.next().await.0, Say::End { .. }));
    assert!(matches!(second.next().await.0, Say::Exit { .. }));
}

#[tokio::test]
async fn a_closed_app_gets_what_an_agent_said_meanwhile() {
    let dir = tempfile::tempdir().unwrap();
    let server = Server::new(dir.path(), env(dir.path()));
    let mut first = app(&server).await;
    first
        .sh("a", "echo one; read x; echo two; echo err >&2", None)
        .await;
    let to = first.until("one\n").await;
    let (id, pipe) = ("a".to_string(), Pipe::Out);
    first
        .ask(
            Ask::Seen {
                id: id.clone(),
                pipe,
                to,
            },
            b"",
        )
        .await;
    first.ask(Ask::Input { id, at: 0 }, b"\n").await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    drop(first);
    let mut second = app(&server).await;
    let (say, text) = rejoin(&mut second, "a").await;
    assert!(matches!(
        say,
        Say::Rejoined {
            out: 4,
            err: 0,
            terminal: None,
            ..
        }
    ));
    assert_eq!(text, "");
    assert_eq!(
        second.rest().await,
        ("two\n".into(), "err\n".into(), Some(0))
    );
    second.ask(Ask::Rejoin { id: "gone".into() }, b"").await;
    assert!(matches!(
        second.next().await.0,
        Say::Failed { missing: true, .. }
    ));
}

#[tokio::test]
async fn without_the_key_nobody_is_let_in() {
    use std::os::unix::fs::PermissionsExt;
    let home = tempfile::tempdir().unwrap();
    let dir = home.path().join("background");
    let (at, vars) = (dir.clone(), env(home.path()));
    let helper = tokio::spawn(async move { server::serve(&at, vars, server::IDLE).await });
    while !dir.join("socket").exists() {
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
    assert_eq!((mode(&dir), mode(&dir.join("key"))), (0o700, 0o600));
    let mut line = tokio::net::UnixStream::connect(dir.join("socket"))
        .await
        .unwrap();
    line.write_all(&[0; 32]).await.unwrap();
    let mut said = vec![];
    let _ = line.read_to_end(&mut said).await;
    assert_eq!(said, b"");
    server::stop(&dir).await.unwrap();
    helper.await.unwrap().unwrap();
}

/// The one program there is.
async fn only(app: &mut Local) -> Vec<Listed> {
    app.ask(Ask::List, b"").await;
    loop {
        if let Say::Programs { all, .. } = app.next().await.0 {
            return all;
        }
    }
}

#[tokio::test]
async fn a_terminal_lost_with_the_computer_leaves_its_text() {
    let dir = tempfile::tempdir().unwrap();
    let shell = |script: &str| Start {
        program: "/bin/sh".into(),
        args: vec!["-c".into(), script.into()],
        terminal: Some((40, 6)),
        tag: Some("mine".into()),
        ..Start::default()
    };
    let before = Server::new(dir.path(), env(dir.path()));
    let mut one = app(&before).await;
    // It leaves the mouse on and the cursor hidden, as a program that was cut off does.
    one.start(
        "t",
        shell("printf 'my \\033[?1000h\\033[?25lwork'; sleep 60"),
    )
    .await;
    one.until("work").await;
    before.save();
    let file = dir.path().join("kept/t");
    let mode = std::os::unix::fs::PermissionsExt::mode(&file.metadata().unwrap().permissions());
    assert_eq!(mode & 0o777, 0o600, "only the user reads it");
    // Nothing new was printed: not written again.
    std::fs::remove_file(&file).unwrap();
    before.save();
    assert!(!file.exists());
    one.ask(
        Ask::Resize {
            id: "t".into(),
            cols: 41,
            rows: 6,
        },
        b"",
    )
    .await;
    only(&mut one).await;
    before.save();
    assert!(file.exists());

    // The computer went: the next helper knows only the file. A half written one is no program.
    std::fs::write(dir.path().join("kept/t.new"), b"{").unwrap();
    let after = Server::new(dir.path(), env(dir.path()));
    assert!(!dir.path().join("kept/t.new").exists());
    let mut two = app(&after).await;
    let all = only(&mut two).await;
    assert_eq!((all.len(), all[0].lost, all[0].running), (1, true, false));
    let (_, text) = rejoin(&mut two, "t").await;
    assert!(text.contains("my work"), "{text:?}");
    assert!(
        !text.contains("?1000h") && !text.contains("?25l"),
        "{text:?}"
    );
    two.ask(Ask::Forget { id: "t".into() }, b"").await;

    // The shell that takes its place stands under that text, also for the next run of the app.
    two.start("u", shell("printf fresh; sleep 60")).await;
    two.until("fresh").await;
    let (_, text) = rejoin(&mut two, "u").await;
    assert!(text.contains("work\r\nfresh"), "{text:?}");
    assert!(!file.exists());

    // Quit Completely leaves nothing.
    after.save();
    assert!(dir.path().join("kept/u").exists());
    two.ask(Ask::Quit, b"").await;
    while !matches!(two.next().await.0, Say::Done { .. }) {}
    assert!(!dir.path().join("kept/u").exists());
    let last = Server::new(dir.path(), env(dir.path()));
    assert!(only(&mut app(&last).await).await.is_empty());
}

#[tokio::test]
async fn told_to_end_with_the_computer_it_writes_the_text_first() {
    let home = tempfile::tempdir().unwrap();
    let dir = home.path().join("h");
    let mut child = tokio::process::Command::new(env!("CARGO_BIN_EXE_nexum-helper"))
        .arg("serve")
        .arg(&dir)
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let mut app = loop {
        if let Ok(mut s) = tokio::net::UnixStream::connect(dir.join("socket")).await {
            s.write_all(&std::fs::read(dir.join("key")).unwrap())
                .await
                .unwrap();
            let (from, to) = s.into_split();
            break App { from, to, n: 0 };
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    };
    app.next().await;
    app.sh("t", "echo last words; sleep 60", Some((40, 6)))
        .await;
    app.until("last words").await;
    let pid = child.id().unwrap().to_string();
    let kill = std::process::Command::new("kill").arg(&pid).status();
    assert!(kill.unwrap().success());
    child.wait().await.unwrap();
    let kept = std::fs::read(dir.join("kept/t")).unwrap();
    assert!(String::from_utf8_lossy(&kept).contains("last words"));
}
