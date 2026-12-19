//! The built-in SSH client (spec step 2.18) against an in-process russh server on
//! localhost. Keys are made up per test and `known_hosts` is a temp file: the user's
//! own `~/.ssh` and ssh-agent are never touched.

use nexum_lib::ssh::builtin::{Connection, ShellEvent};
use nexum_lib::ssh::config::Resolved;
use nexum_lib::ssh::{SshError, host_keys};
use russh::keys::ssh_key::{LineEnding, private::Ed25519Keypair};
use russh::keys::{HashAlg, PrivateKey, PublicKey};
use russh::server::{self, Auth, Msg, Server as _, Session};
use russh::{Channel, ChannelId};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tempfile::TempDir;

/// A deterministic Ed25519 key, so no random generator is needed.
fn key(seed: u8) -> PrivateKey {
    PrivateKey::from(Ed25519Keypair::from_seed(&[seed; 32]))
}

/// The test server: accepts only `client`'s key, echoes shell input, reports
/// window changes, and answers `exec` with the command and exit status 3.
#[derive(Clone)]
struct TestServer {
    client: PublicKey,
}

impl server::Server for TestServer {
    type Handler = Self;
    fn new_client(&mut self, _: Option<std::net::SocketAddr>) -> Self {
        self.clone()
    }
}

impl server::Handler for TestServer {
    type Error = russh::Error;

    async fn auth_publickey(
        &mut self,
        _: &str,
        key: server::VerifiedPublicKey<'_>,
    ) -> Result<Auth, Self::Error> {
        Ok(if *key.public_key == self.client {
            Auth::Accept
        } else {
            Auth::reject()
        })
    }

    async fn channel_open_session(
        &mut self,
        _: Channel<Msg>,
        reply: server::ChannelOpenHandle,
        _: &mut Session,
    ) -> Result<(), Self::Error> {
        reply.accept().await;
        Ok(())
    }

    async fn exec_request(
        &mut self,
        channel: ChannelId,
        data: &[u8],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        session.channel_success(channel)?;
        let reply = format!("ran: {}", String::from_utf8_lossy(data));
        session.data(channel, reply.into_bytes())?;
        session.exit_status_request(channel, 3)?;
        session.eof(channel)?;
        session.close(channel)?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    async fn pty_request(
        &mut self,
        channel: ChannelId,
        _: &str,
        _: u32,
        _: u32,
        _: u32,
        _: u32,
        _: &[(russh::Pty, u32)],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        session.channel_success(channel)?;
        Ok(())
    }

    async fn shell_request(
        &mut self,
        channel: ChannelId,
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        session.channel_success(channel)?;
        Ok(())
    }

    async fn data(
        &mut self,
        channel: ChannelId,
        data: &[u8],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        session.data(channel, data.to_vec())?;
        Ok(())
    }

    async fn window_change_request(
        &mut self,
        channel: ChannelId,
        cols: u32,
        rows: u32,
        _: u32,
        _: u32,
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        session.data(channel, format!("size {cols}x{rows}").into_bytes())?;
        Ok(())
    }
}

/// A running test server and the client side's files.
struct Fixture {
    port: u16,
    dir: TempDir,
    host_key: PublicKey,
}

impl Fixture {
    /// Starts a server with host key `host_seed` that trusts client key 1.
    async fn start(host_seed: u8) -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let client = key(1);
        std::fs::write(
            dir.path().join("id_ed25519"),
            client.to_openssh(LineEnding::LF).unwrap().as_bytes(),
        )
        .unwrap();
        let host = key(host_seed);
        let host_key = host.public_key().clone();
        let config = Arc::new(server::Config {
            keys: vec![host],
            auth_rejection_time: std::time::Duration::from_millis(0),
            auth_rejection_time_initial: Some(std::time::Duration::from_millis(0)),
            ..Default::default()
        });
        let socket = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let port = socket.local_addr().unwrap().port();
        let mut server = TestServer {
            client: client.public_key().clone(),
        };
        tokio::spawn(async move {
            let _ = server.run_on_socket(config, &socket).await;
        });
        Fixture {
            port,
            dir,
            host_key,
        }
    }

    fn known_hosts(&self) -> PathBuf {
        self.dir.path().join("known_hosts")
    }

    /// The host as `ssh -G` would resolve it: no agent, the test key, the temp known_hosts.
    fn resolved(&self, strict: &str) -> Resolved {
        Resolved {
            host: "127.0.0.1".into(),
            hostname: "127.0.0.1".into(),
            user: "tester".into(),
            port: self.port,
            identity_files: vec![self.dir.path().join("id_ed25519")],
            identity_agent: None,
            known_hosts_files: vec![self.known_hosts()],
            strict_host_key_checking: strict.into(),
            proxy_command: None,
            proxy_jump: None,
        }
    }

    fn fingerprint(&self) -> String {
        self.host_key.fingerprint(HashAlg::Sha256).to_string()
    }
}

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
