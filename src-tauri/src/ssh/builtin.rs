//! The built-in SSH client (russh): connects to a resolved host, checks its key, signs in with
//! the user's ssh-agent and then their key files, and runs commands or opens a shell on a PTY.
//! Proxy and jump hosts are the system `ssh`'s job (`super::transport`).

use super::config::Resolved;
use super::host_keys::{self, HostKey};
use super::{Output, SshError};
use russh::client::{self, Handle};
use russh::keys::{HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate, load_secret_key};
use russh::{ChannelMsg, ChannelStream, Disconnect};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::watch;

/// How long reaching the host and its key exchange may take.
const CONNECT_LIMIT: Duration = Duration::from_secs(20);

/// Checks the server's key while connecting; remembers why it refused one.
struct Checker {
    host: Resolved,
    /// The fingerprint the user confirmed for a host `known_hosts` doesn't have yet.
    trust: Option<String>,
    refusal: Arc<Mutex<Option<SshError>>>,
    /// Goes with the session, which tells `Connection::closed`.
    _alive: watch::Sender<()>,
}

impl client::Handler for Checker {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let key = match server {
            PublicKeyOrCertificate::PublicKey { key, .. } => key.clone(),
            PublicKeyOrCertificate::Certificate(cert) => cert.public_key().clone().into(),
        };
        let h = &self.host;
        let fingerprint = key.fingerprint(HashAlg::Sha256).to_string();
        let (name, port) = h.known_as();
        let state = host_keys::check(&h.known_hosts_files, name, port, &key)?;
        let strict = h.strict_host_key_checking.as_str();
        let refusal = match state {
            HostKey::Known => None,
            // Never accepted, whatever the config says (spec 2.18).
            HostKey::Changed => Some(SshError::HostKeyChanged { fingerprint }),
            // OpenSSH's meanings: `yes` refuses every new host; `accept-new` trusts it; `no`
            // and `off` trust it without saving; `ask` waits for the user's yes.
            HostKey::Unknown => match strict {
                "yes" => Some(SshError::UnknownHost { fingerprint }),
                "no" | "off" => return Ok(true),
                "accept-new" => {
                    self.learn(&key)?;
                    None
                }
                _ if self.trust.as_deref() == Some(fingerprint.as_str()) => {
                    self.learn(&key)?;
                    None
                }
                _ => Some(SshError::UnknownHost { fingerprint }),
            },
        };
        let accepted = refusal.is_none();
        *self.refusal.lock().unwrap() = refusal;
        Ok(accepted)
    }
}

impl Checker {
    /// Records a newly trusted key in the user's first `known_hosts` file, as `ssh` does.
    fn learn(&self, key: &russh::keys::PublicKey) -> Result<(), russh::Error> {
        if let Some(file) = self.host.known_hosts_files.first() {
            let (name, port) = self.host.known_as();
            host_keys::learn(file, name, port, key)?;
        }
        Ok(())
    }
}

/// A signed-in connection to one host.
pub struct Connection {
    handle: Handle<Checker>,
    alive: watch::Receiver<()>,
}

impl Connection {
    /// Connects to `host` and signs in. `trust` is the fingerprint the user confirmed for a host
    /// that isn't in `known_hosts` yet: it's learned only if the server presents that key.
    pub async fn connect(host: &Resolved, trust: Option<&str>) -> Result<Connection, SshError> {
        let refusal = Arc::new(Mutex::new(None));
        let (_alive, alive) = watch::channel(());
        let checker = Checker {
            host: host.clone(),
            trust: trust.map(str::to_owned),
            refusal: refusal.clone(),
            _alive,
        };
        let config = Arc::new(client::Config {
            // Keeps a quiet session (an idle shell) alive through NATs, and notices a dead host.
            keepalive_interval: Some(Duration::from_secs(15)),
            ..Default::default()
        });
        let addr = (host.hostname.as_str(), host.port);
        let connected = tokio::time::timeout(CONNECT_LIMIT, client::connect(config, addr, checker))
            .await
            .map_err(|_| std::io::Error::from(std::io::ErrorKind::TimedOut))?;
        let mut handle = match connected {
            Ok(h) => h,
            // The checker said why it refused the key; that beats russh's generic error.
            Err(e) => return Err(refusal.lock().unwrap().take().unwrap_or(SshError::Ssh(e))),
        };
        sign_in(&mut handle, host).await?;
        Ok(Connection { handle, alive })
    }

    /// Resolves once the connection has ended, on purpose or not.
    pub async fn closed(&self) {
        let _ = self.alive.clone().changed().await;
    }

    /// Runs `command` (one string, as the remote shell reads it) and collects its output.
    pub async fn exec(&self, command: &str) -> Result<Output, SshError> {
        let mut channel = self.handle.channel_open_session().await?;
        channel.exec(true, command).await?;
        let mut out = Output {
            code: None,
            stdout: vec![],
            stderr: vec![],
        };
        while let Some(msg) = channel.wait().await {
            match msg {
                ChannelMsg::Data { data } => out.stdout.extend_from_slice(&data),
                ChannelMsg::ExtendedData { data, .. } => out.stderr.extend_from_slice(&data),
                ChannelMsg::ExitStatus { exit_status } => out.code = Some(exit_status),
                _ => {}
            }
        }
        Ok(out)
    }

    /// Starts `command` and joins its stdin and stdout, for as long as it runs.
    pub async fn open(&self, command: &str) -> Result<ChannelStream<client::Msg>, SshError> {
        let channel = self.handle.channel_open_session().await?;
        channel.exec(true, command).await?;
        Ok(channel.into_stream())
    }

    /// Opens the user's login shell on a PTY of `cols` × `rows`.
    pub async fn shell(&self, cols: u32, rows: u32) -> Result<Shell, SshError> {
        let channel = self.handle.channel_open_session().await?;
        channel
            .request_pty(true, "xterm-256color", cols, rows, 0, 0, &[])
            .await?;
        channel.request_shell(true).await?;
        Ok(Shell { channel })
    }

    /// Says goodbye to the server.
    pub async fn close(&self) -> Result<(), SshError> {
        self.handle
            .disconnect(Disconnect::ByApplication, "", "en")
            .await?;
        Ok(())
    }
}

/// Signs in as `host.user`: every key the agent holds, then each key file. A key file is read
/// into memory for the signature only; a passphrase-protected one is skipped (the system `ssh`
/// can ask for its passphrase).
async fn sign_in(handle: &mut Handle<Checker>, host: &Resolved) -> Result<(), SshError> {
    let hash = handle.best_supported_rsa_hash().await?.flatten();
    if let Some(agent) = &host.identity_agent
        && agent_sign_in(handle, host, agent, hash).await
    {
        return Ok(());
    }
    let mut locked = None;
    for file in &host.identity_files {
        let key = match load_secret_key(file, None) {
            Ok(k) => k,
            Err(russh::keys::Error::KeyIsEncrypted) => {
                locked.get_or_insert_with(|| file.display().to_string());
                continue;
            }
            // Not a key Nexum can read (a `.pub`, a security key): the next one.
            Err(_) => continue,
        };
        let key = PrivateKeyWithHashAlg::new(Arc::new(key), hash);
        if handle
            .authenticate_publickey(&host.user, key)
            .await?
            .success()
        {
            return Ok(());
        }
    }
    Err(locked.map_or(SshError::Auth, SshError::KeyLocked))
}

/// Tries every identity the agent at `path` holds; false when none worked or there's no agent.
async fn agent_sign_in(
    handle: &mut Handle<Checker>,
    host: &Resolved,
    path: &std::path::Path,
    hash: Option<HashAlg>,
) -> bool {
    #[cfg(unix)]
    let agent = russh::keys::agent::client::AgentClient::connect_uds(path).await;
    #[cfg(windows)]
    let agent = russh::keys::agent::client::AgentClient::connect_named_pipe(path).await;
    // An agent that isn't running is not an error: the key files come next.
    let Ok(mut agent) = agent else {
        return false;
    };
    let Ok(identities) = agent.request_identities().await else {
        return false;
    };
    for id in identities {
        let key = id.public_key().into_owned();
        match handle
            .authenticate_publickey_with(&host.user, key, hash, &mut agent)
            .await
        {
            Ok(r) if r.success() => return true,
            _ => continue,
        }
    }
    false
}

/// What a shell sends back.
#[derive(Debug, Clone, PartialEq)]
pub enum ShellEvent {
    /// Output for the terminal (stdout and stderr share a PTY).
    Data(Vec<u8>),
    /// The shell ended with this status.
    Exit(u32),
}

/// A shell on a remote PTY.
pub struct Shell {
    channel: russh::Channel<client::Msg>,
}

impl Shell {
    /// Sends keystrokes or pasted text.
    pub async fn write(&self, bytes: &[u8]) -> Result<(), SshError> {
        self.channel.data(bytes).await?;
        Ok(())
    }

    /// Tells the remote PTY its new size.
    pub async fn resize(&self, cols: u32, rows: u32) -> Result<(), SshError> {
        self.channel.window_change(cols, rows, 0, 0).await?;
        Ok(())
    }

    /// The next output or the exit; None once the channel is closed.
    pub async fn read(&mut self) -> Option<ShellEvent> {
        loop {
            match self.channel.wait().await? {
                ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. } => {
                    return Some(ShellEvent::Data(data.to_vec()));
                }
                ChannelMsg::ExitStatus { exit_status } => {
                    return Some(ShellEvent::Exit(exit_status));
                }
                _ => {}
            }
        }
    }
}
