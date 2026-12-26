//! The built-in SSH client (spec step 2.18) and the links to hosts over it (Phase 4 §6.8.2),
//! against an SSH server inside the test.

#[path = "common/ssh_server.rs"]
mod ssh_server;

use nexum_lib::ssh::builtin::{Connection, ShellEvent};
use nexum_lib::ssh::link::{LinkState, Links};
use nexum_lib::ssh::{SshError, host_keys};
use russh::keys::ssh_key::LineEnding;
use ssh_server::{Fixture, key};
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

/// Reads shell output until it contains `want` (or the shell ends).
async fn read_until(shell: &mut nexum_lib::ssh::builtin::Shell, want: &str) -> String {
    let mut seen = String::new();
    while !seen.contains(want) {
        match tokio::time::timeout(std::time::Duration::from_secs(5), shell.read()).await {
            Ok(Some(ShellEvent::Data(d))) => seen.push_str(&String::from_utf8_lossy(&d)),
            _ => break,
        }
    }
    seen
}

#[tokio::test]
async fn an_unknown_host_is_refused_with_its_fingerprint() {
    let f = Fixture::start(10).await;
    let err = Connection::connect(&f.resolved("ask"), None)
        .await
        .err()
        .unwrap();
    assert!(
        matches!(&err, SshError::UnknownHost { fingerprint } if *fingerprint == f.fingerprint())
    );
    assert!(!f.known_hosts().exists(), "nothing was learned");
}

#[tokio::test]
async fn a_trusted_new_host_connects_and_is_remembered() {
    let f = Fixture::start(11).await;
    let conn = Connection::connect(&f.resolved("ask"), Some(&f.fingerprint()))
        .await
        .unwrap();
    let out = conn.exec("echo hi").await.unwrap();
    assert_eq!(
        (out.code, out.stdout.as_slice()),
        (Some(3), b"ran: echo hi".as_slice())
    );
    let learned = host_keys::check(&[f.known_hosts()], "127.0.0.1", f.port, &f.host_key).unwrap();
    assert_eq!(learned, host_keys::HostKey::Known);
}

#[tokio::test]
async fn trust_for_another_fingerprint_is_not_enough() {
    let f = Fixture::start(12).await;
    let err = Connection::connect(&f.resolved("ask"), Some("SHA256:not-this-one"))
        .await
        .err()
        .unwrap();
    assert!(matches!(err, SshError::UnknownHost { .. }));
}

#[tokio::test]
async fn a_changed_host_key_is_refused_even_when_trusted() {
    let f = Fixture::start(13).await;
    // known_hosts holds another key of the same type for this host.
    host_keys::learn(&f.known_hosts(), "127.0.0.1", f.port, key(99).public_key()).unwrap();
    for strict in ["ask", "no", "accept-new"] {
        let err = Connection::connect(&f.resolved(strict), Some(&f.fingerprint()))
            .await
            .err()
            .unwrap();
        assert!(
            matches!(err, SshError::HostKeyChanged { .. }),
            "{strict}: {err:?}"
        );
    }
}

#[tokio::test]
async fn strict_yes_refuses_an_unknown_host_even_when_trusted() {
    let f = Fixture::start(14).await;
    let err = Connection::connect(&f.resolved("yes"), Some(&f.fingerprint()))
        .await
        .err()
        .unwrap();
    assert!(matches!(err, SshError::UnknownHost { .. }));
}

#[tokio::test]
async fn a_known_host_opens_a_shell_that_echoes_and_resizes() {
    let f = Fixture::start(15).await;
    host_keys::learn(&f.known_hosts(), "127.0.0.1", f.port, &f.host_key).unwrap();
    let conn = Connection::connect(&f.resolved("ask"), None).await.unwrap();
    let mut shell = conn.shell(80, 24).await.unwrap();
    shell.write(b"hello").await.unwrap();
    assert!(read_until(&mut shell, "hello").await.contains("hello"));
    shell.resize(100, 40).await.unwrap();
    assert!(
        read_until(&mut shell, "size 100x40")
            .await
            .contains("size 100x40")
    );
}

#[tokio::test]
async fn a_key_the_server_does_not_know_fails_to_sign_in() {
    let f = Fixture::start(16).await;
    host_keys::learn(&f.known_hosts(), "127.0.0.1", f.port, &f.host_key).unwrap();
    let other = f.dir.path().join("other");
    std::fs::write(
        &other,
        key(2).to_openssh(LineEnding::LF).unwrap().as_bytes(),
    )
    .unwrap();
    let mut r = f.resolved("ask");
    r.identity_files = vec![other, Path::new("/nonexistent/id").into()];
    let err = Connection::connect(&r, None).await.err().unwrap();
    assert!(matches!(err, SshError::Auth), "{err:?}");
}

/// Waits until the link of `id` stands at `want`.
async fn stands(links: &Links, id: Uuid, want: LinkState) {
    for _ in 0..200 {
        if links.state(id) == want {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("still {:?}", links.state(id));
}

#[tokio::test]
async fn a_link_connects_after_the_yes_and_ends_when_asked() {
    let f = Fixture::start(17).await;
    let (links, id) = (Arc::new(Links::default()), Uuid::now_v7());
    let host = f.resolved("ask");
    let err = links.connect(id, &host, false, None).await.unwrap_err();
    assert!(matches!(err, SshError::UnknownHost { .. }));
    assert_eq!(links.state(id), LinkState::Off);

    let trust = f.fingerprint();
    links.connect(id, &host, false, Some(&trust)).await.unwrap();
    assert_eq!(links.state(id), LinkState::On);
    let out = links.get(id).unwrap().exec("uname").await.unwrap();
    assert_eq!(out.stdout, b"ran: uname");

    links.disconnect(id).await;
    assert_eq!(links.state(id), LinkState::Off);
    assert!(links.get(id).is_none());
}

#[tokio::test]
async fn a_link_that_drops_says_so_and_can_connect_again() {
    let f = Fixture::start(18).await;
    let (links, id) = (Arc::new(Links::default()), Uuid::now_v7());
    let host = f.resolved("accept-new");
    links.connect(id, &host, false, None).await.unwrap();
    // The server ends the connection by itself.
    let _ = links.get(id).unwrap().exec("drop").await;
    stands(&links, id, LinkState::Lost).await;
    assert!(links.get(id).is_none());
    links.connect(id, &host, false, None).await.unwrap();
    assert_eq!(links.state(id), LinkState::On);
}
