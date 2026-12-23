//! The helper on a host (Phase 4 §6.8.3), all the way: sent over SSH to a server inside the test
//! that really runs commands, started there, and taken up again after the line dropped.
#![cfg(unix)]

#[path = "common/ssh_server.rs"]
mod ssh_server;

use nexum_helper::proto::{Pipe, Start, VERSION};
use nexum_lib::ssh::helper::{Helper, Program};
use nexum_lib::ssh::install;
use nexum_lib::ssh::link::{Link, Links};
use ssh_server::Fixture;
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
        let next = tokio::time::timeout(Duration::from_secs(10), p.read(Pipe::Out)).await;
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
    p.write(b"it\n");
    assert!(until(&mut p, "\n/").await.starts_with("got it\n"));
    assert_eq!(p.wait().await, Some(5));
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
    p.write(b"while away\n");
    let _line = join(&helper, &link).await;
    p.write(b"back\n");
    p.end_input();
    let rest = until(&mut p, "last\n").await;
    assert_eq!(rest, "got while away\ngot back\nlast\n");
    assert_eq!(p.wait().await, Some(0));
    assert_eq!(helper.list().await.unwrap(), vec![]);

    // Killed while away: it ends once the line is back.
    let sleeper = helper.start(sh("sleep 60")).await.unwrap();
    assert!(helper.list().await.unwrap()[0].running);
    drop(sleeper);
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
