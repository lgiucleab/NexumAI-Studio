//! Terminals that go on while the app is closed (Phase 5 row 1), with the real helper program:
//! one "app" starts them and goes, the next one finds them.
#![cfg(unix)]

use nexum_lib::adapters::pty::{PtyEvent, PtyService};
use nexum_lib::background::Background;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, mpsc};
use std::time::Duration;

/// The helper as Cargo built it for this computer.
fn built() -> PathBuf {
    let file = concat!(env!("CARGO_MANIFEST_DIR"), "/target/debug/nexum-helper");
    assert!(Path::new(file).is_file(), "cargo build -p nexum-helper");
    file.into()
}

/// What a terminal prints and how it ends, read here.
fn view() -> (
    Box<dyn Fn(PtyEvent) + Send + Sync>,
    mpsc::Receiver<PtyEvent>,
) {
    let (tx, rx) = mpsc::channel();
    let tx = Mutex::new(tx);
    let sink = move |e| drop(tx.lock().unwrap().send(e));
    (Box::new(sink), rx)
}

/// Reads until `want` was printed.
fn until(rx: &mpsc::Receiver<PtyEvent>, want: &str) {
    let mut all = String::new();
    while !all.contains(want) {
        match rx.recv_timeout(Duration::from_secs(10)) {
            Ok(PtyEvent::Data(d)) => all.push_str(&String::from_utf8_lossy(&d)),
            other => panic!("{other:?} after {all:?}"),
        }
    }
}

/// An app that starts: its terminals and its background program.
async fn app(data: &Path, on: bool) -> (PtyService, Background) {
    let background = Background::default();
    background.start_from(built(), data, on).await;
    (PtyService::default(), background)
}

/// Opens `sh -c script` that goes on without the app.
fn open(pty: &PtyService, b: &Background, script: &str) -> (String, mpsc::Receiver<PtyEvent>) {
    let (sink, rx) = view();
    let id = pty.open_kept(
        b.helper().expect("connected"),
        "its tab".into(),
        Path::new("/bin/sh"),
        &["-c".into(), script.into()],
        &std::env::temp_dir(),
        &[("ADDED".into(), "yes".into())],
        60,
        10,
        sink,
    );
    (id, rx)
}

/// A short folder: the path of a socket may not be long.
fn data() -> tempfile::TempDir {
    tempfile::tempdir_in("/tmp").unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn a_terminal_goes_on_without_the_app() {
    let data = data();
    let (pty, background) = app(data.path(), true).await;
    let script = "echo first $ADDED; read x; echo got $x; read y; exit 5";
    let (id, rx) = open(&pty, &background, script);
    until(&rx, "first yes");
    assert_eq!(pty.programs().len(), 1, "it counts in Resources");
    assert_eq!(pty.open_now(), (1, vec![id.clone()]));
    assert!(pty.any_in(&std::env::temp_dir()));
    pty.write(&id, b"one\n").unwrap();
    until(&rx, "got one");
    pty.kill_all();
    background.leave().await;
    drop((pty, background));

    let (pty, background) = app(data.path(), true).await;
    assert_eq!(background.version(), Some(nexum_helper::proto::VERSION));
    let helper = background.helper().unwrap();
    let kept = pty.kept(&helper).await.unwrap();
    assert_eq!(kept.len(), 1);
    assert_eq!(
        (kept[0].tab.as_str(), kept[0].cols, kept[0].rows),
        ("its tab", 60, 10)
    );
    assert!(kept[0].text.contains("first yes\r\n"), "{:?}", kept[0].text);
    assert_eq!(pty.programs().len(), 1);
    // The interface starts over: it is still one terminal.
    let kept = pty.kept(&helper).await.unwrap();
    assert_eq!((kept.len(), pty.programs().len()), (1, 1));
    let (sink, rx) = view();
    pty.attach(&kept[0].id, sink).unwrap();
    let (over, is_over) = mpsc::channel();
    let hook = move || over.send(()).unwrap();
    pty.when_over(&kept[0].id, Box::new(hook.clone()));
    assert!(is_over.try_recv().is_err());
    pty.write(&kept[0].id, b"\n").unwrap();
    let end = std::iter::from_fn(|| rx.recv_timeout(Duration::from_secs(10)).ok())
        .find(|e| matches!(e, PtyEvent::Exit(_)));
    assert_eq!(end, Some(PtyEvent::Exit(Some(5))));
    is_over.recv_timeout(Duration::from_secs(5)).unwrap();
    // Asked too late: it is told at once.
    pty.when_over(&kept[0].id, Box::new(hook));
    is_over.try_recv().unwrap();
    assert!(pty.kept(&helper).await.unwrap().is_empty());
    helper.quit().await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn one_that_ended_meanwhile_still_says_what_it_did() {
    let data = data();
    let (pty, background) = app(data.path(), true).await;
    let (_, rx) = open(
        &pty,
        &background,
        "echo begin; sleep 0.4; echo done; exit 3",
    );
    until(&rx, "begin");
    background.leave().await;
    drop((pty, background));
    std::thread::sleep(Duration::from_millis(800));

    let (pty, background) = app(data.path(), true).await;
    let helper = background.helper().unwrap();
    let kept = pty.kept(&helper).await.unwrap();
    assert!(kept[0].text.contains("begin\r\ndone"), "{:?}", kept[0].text);
    let (sink, rx) = view();
    tokio::time::sleep(Duration::from_millis(200)).await;
    pty.attach(&kept[0].id, sink).unwrap();
    assert_eq!(rx.try_iter().last(), Some(PtyEvent::Exit(Some(3))));
    helper.quit().await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn turned_off_it_ends_with_the_app() {
    let data = data();
    let (pty, background) = app(data.path(), true).await;
    let (_, rx) = open(&pty, &background, "echo begin; sleep 60");
    until(&rx, "begin");
    // Off now: new ones run in the app, and this one ends with it.
    background.start_from(built(), data.path(), false).await;
    assert!(background.helper().is_none());
    background.leave().await;
    drop((pty, background));

    // What terminals showed when the computer went is not kept either.
    let kept = data.path().join("background/kept");
    std::fs::create_dir_all(&kept).unwrap();
    std::fs::write(kept.join("t"), "text").unwrap();
    app(data.path(), false).await;
    assert!(!kept.exists());

    let (pty, background) = app(data.path(), true).await;
    let helper = background.helper().unwrap();
    assert!(pty.kept(&helper).await.unwrap().is_empty());
    helper.quit().await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_killed_terminal_is_gone_for_good() {
    let data = data();
    let (pty, background) = app(data.path(), true).await;
    let (id, rx) = open(&pty, &background, "echo begin; sleep 60");
    until(&rx, "begin");
    pty.kill(&id).unwrap();
    // The line's end may come in a piece of its own, after "begin".
    let over = std::iter::from_fn(|| rx.recv_timeout(Duration::from_secs(5)).ok())
        .any(|e| matches!(e, PtyEvent::Exit(_)));
    assert!(over);
    let helper = background.helper().unwrap();
    assert!(pty.kept(&helper).await.unwrap().is_empty());
    helper.quit().await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn after_the_computer_restarted_the_last_text_is_back_above_a_new_shell() {
    let data = data();
    let (pty, background) = app(data.path(), true).await;
    let (_, rx) = open(&pty, &background, "echo before; sleep 60");
    until(&rx, "before");
    background.leave().await;
    drop((pty, background));
    // The computer shuts down: every program is told to end.
    let line = format!("nexum-helper serve {}/background", data.path().display());
    let killed = std::process::Command::new("pkill")
        .args(["-TERM", "-f", &line])
        .status()
        .unwrap();
    assert!(killed.success(), "{line}");
    std::thread::sleep(Duration::from_millis(500));

    let (pty, background) = app(data.path(), true).await;
    let helper = background.helper().unwrap();
    let kept = pty.kept(&helper).await.unwrap();
    assert_eq!((kept.len(), kept[0].lost), (1, true));
    assert!(kept[0].text.contains("before"), "{:?}", kept[0].text);
    let _ = pty.kill(&kept[0].id);
    let (_, rx) = open(&pty, &background, "echo after; sleep 60");
    until(&rx, "after");
    background.leave().await;
    drop((pty, background));

    // The next run of the app has both, and only one terminal.
    let (pty, background) = app(data.path(), true).await;
    let helper = background.helper().unwrap();
    let kept = pty.kept(&helper).await.unwrap();
    assert_eq!((kept.len(), kept[0].lost), (1, false));
    assert!(
        kept[0].text.contains("before\r\nafter"),
        "{:?}",
        kept[0].text
    );
    helper.quit().await.unwrap();
}
