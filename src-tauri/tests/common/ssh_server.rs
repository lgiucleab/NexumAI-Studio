//! An SSH server inside the test, on localhost. Keys are made up per test and `known_hosts` is a
//! temp file: the user's own `~/.ssh` and ssh-agent are never touched.
#![allow(dead_code)]

use nexum_lib::ssh::config::Resolved;
use russh::keys::ssh_key::{LineEnding, private::Ed25519Keypair};
use russh::keys::{HashAlg, PrivateKey, PublicKey};
use russh::server::{self, Auth, Msg, Server as _, Session};
use russh::{Channel, ChannelId};
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use tempfile::TempDir;

/// A deterministic Ed25519 key, so no random generator is needed.
pub fn key(seed: u8) -> PrivateKey {
    PrivateKey::from(Ed25519Keypair::from_seed(&[seed; 32]))
}

/// The test server: accepts only `client`'s key, echoes shell input, reports
/// window changes, and answers `exec` with the command and exit status 3.
#[derive(Clone)]
struct TestServer {
    client: PublicKey,
    /// The home folder commands really run in; without one, each is only told back.
    home: Option<PathBuf>,
    channels: Arc<Mutex<HashMap<ChannelId, Channel<Msg>>>>,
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
        channel: Channel<Msg>,
        reply: server::ChannelOpenHandle,
        _: &mut Session,
    ) -> Result<(), Self::Error> {
        if self.home.is_some() {
            self.channels.lock().unwrap().insert(channel.id(), channel);
        }
        reply.accept().await;
        Ok(())
    }

    async fn exec_request(
        &mut self,
        channel: ChannelId,
        data: &[u8],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        if data == b"drop" {
            return Err(russh::Error::Disconnect);
        }
        session.channel_success(channel)?;
        if let (Some(home), Some(channel)) = (
            self.home.clone(),
            self.channels.lock().unwrap().remove(&channel),
        ) {
            tokio::spawn(run(home, String::from_utf8_lossy(data).into(), channel));
            return Ok(());
        }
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
        // With a home folder the channel's own reader has it already.
        if self.home.is_none() {
            session.data(channel, data.to_vec())?;
        }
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

/// Runs `command` as a host does, joined to `channel`, with `home` as the home folder.
async fn run(home: PathBuf, command: String, channel: Channel<Msg>) {
    let mut child = tokio::process::Command::new("sh")
        .args(["-c", &command])
        .env("HOME", &home)
        .env("SHELL", "/bin/sh")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let (mut stdin, mut stdout) = (child.stdin.take().unwrap(), child.stdout.take().unwrap());
    let (mut from, to) = channel.split();
    let typing = tokio::spawn(async move {
        let _ = tokio::io::copy(&mut from.make_reader(), &mut stdin).await;
    });
    let _ = tokio::io::copy(&mut stdout, &mut to.make_writer()).await;
    let code = child
        .wait()
        .await
        .ok()
        .and_then(|s| s.code())
        .unwrap_or(255);
    typing.abort();
    let _ = to.exit_status(code as u32).await;
    let _ = to.eof().await;
    let _ = to.close().await;
}

/// A running test server and the client side's files.
pub struct Fixture {
    pub port: u16,
    pub dir: TempDir,
    pub host_key: PublicKey,
}

impl Fixture {
    /// Starts a server with host key `host_seed` that trusts client key 1.
    pub async fn start(host_seed: u8) -> Fixture {
        Self::start_with(host_seed, false).await
    }

    /// The same; with `real`, commands run, with the fixture's folder as their home.
    pub async fn start_with(host_seed: u8, real: bool) -> Fixture {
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
            home: real.then(|| dir.path().into()),
            channels: Arc::default(),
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

    pub fn known_hosts(&self) -> PathBuf {
        self.dir.path().join("known_hosts")
    }

    /// The host as `ssh -G` would resolve it: no agent, the test key, the temp known_hosts.
    pub fn resolved(&self, strict: &str) -> Resolved {
        Resolved {
            host: "127.0.0.1".into(),
            hostname: "127.0.0.1".into(),
            user: "tester".into(),
            port: self.port,
            identity_files: vec![self.dir.path().join("id_ed25519")],
            identity_agent: None,
            host_key_alias: None,
            known_hosts_files: vec![self.known_hosts()],
            strict_host_key_checking: strict.into(),
            proxy_command: None,
            proxy_jump: None,
        }
    }

    pub fn fingerprint(&self) -> String {
        self.host_key.fingerprint(HashAlg::Sha256).to_string()
    }
}
