//! SSH (spec step 2.18): the foundation Phase 4's "SSH workspaces" build on.
//!
//! A host resolves through the user's own OpenSSH config (`ssh -G`, see [`config`]); its key
//! is checked against their `known_hosts` and a changed key is never accepted ([`host_keys`]);
//! Nexum signs in with their ssh-agent or a key file from their config, read into memory and
//! never copied. Two transports: the built-in russh client ([`builtin`]) and the user's own
//! `ssh` program ([`system`]), which the "Use system SSH" setting or the host itself picks.

pub mod builtin;
pub mod commands;
pub mod config;
pub mod helper;
pub mod host_keys;
pub mod hosts;
pub mod install;
pub mod link;
pub mod machines;
pub mod place;
pub mod ports;
pub mod system;
pub mod wsl;

use config::Resolved;

/// What can go wrong reaching a host.
#[derive(Debug, thiserror::Error)]
pub enum SshError {
    /// `known_hosts` has no key for this host; the user may trust this fingerprint.
    #[error("unknown host key {fingerprint}")]
    UnknownHost { fingerprint: String },
    /// `known_hosts` has another key for this host: refused, whatever the settings say.
    #[error("the host key changed: {fingerprint}")]
    HostKeyChanged { fingerprint: String },
    /// No key from the agent or the config was accepted.
    #[error("no key was accepted")]
    Auth,
    /// The only usable key file is passphrase-protected; the system `ssh` can ask for it.
    #[error("{0} needs its passphrase")]
    KeyLocked(String),
    /// `ssh -G` refused the host (a bad alias or config).
    #[error("ssh config: {0}")]
    Config(String),
    /// The user's `ssh` could not get there; what it said.
    #[error("{0}")]
    Unreachable(String),
    /// A WSL distribution that is not running, and nobody asked to start.
    #[error("the distribution is stopped")]
    Stopped,
    /// The helper there failed; what it said.
    #[error("helper: {0}")]
    Helper(String),
    /// It is of another version, which this app can not talk to.
    #[error("helper: version {0}")]
    Version(u32),
    /// No helper for this system.
    #[error("no helper for {0}")]
    Unsupported(String),
    /// The helper could not be fetched, or its signature is wrong.
    #[error("helper download: {0}")]
    Download(String),
    #[error(transparent)]
    Ssh(#[from] russh::Error),
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

impl SshError {
    /// Whether trying again is of no use before the user does something.
    pub fn needs_user(&self) -> bool {
        matches!(
            self,
            Self::UnknownHost { .. }
                | Self::HostKeyChanged { .. }
                | Self::Auth
                | Self::KeyLocked(_)
                | Self::Config(_)
                | Self::Stopped
        )
    }

    /// The code the window has a text for.
    pub fn code(&self) -> &'static str {
        match self {
            Self::UnknownHost { .. } => "ssh.unknown",
            Self::HostKeyChanged { .. } => "ssh.changed",
            Self::Auth => "ssh.auth",
            Self::KeyLocked(_) => "ssh.locked",
            Self::Config(_) => "ssh.config",
            Self::Stopped => "ssh.stopped",
            Self::Helper(_) | Self::Version(_) => "ssh.helper",
            Self::Unsupported(_) => "ssh.unsupported",
            Self::Download(_) => "ssh.download",
            Self::Io(e) if e.kind() == std::io::ErrorKind::ConnectionRefused => "ssh.refused",
            Self::Unreachable(said) if said.contains("Connection refused") => "ssh.refused",
            Self::Unreachable(_) | Self::Ssh(_) | Self::Io(_) => "ssh.unreachable",
        }
    }
}

/// What a command printed and how it ended.
#[derive(Debug, Clone, PartialEq)]
pub struct Output {
    /// The exit status; None when the command didn't report one (killed by a signal).
    pub code: Option<u32>,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

/// Which client connects to a host.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Transport {
    /// Nexum's russh client.
    Builtin,
    /// The user's own `ssh` program.
    System,
}

/// The transport for `host`: the system `ssh` when the user turned on "Use system SSH", and,
/// as in Orca, for hosts that need what only OpenSSH does (a proxy command, a jump host, or a
/// FIDO security key, whose `_sk` key files russh can't sign with).
pub fn transport(use_system_ssh: bool, host: &Resolved) -> Transport {
    let security_key = host.identity_files.iter().any(|f| {
        f.file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.ends_with("_sk"))
    });
    if use_system_ssh || host.proxy_command.is_some() || host.proxy_jump.is_some() || security_key {
        Transport::System
    } else {
        Transport::Builtin
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    /// A plain host with no proxy and an ordinary key.
    fn plain() -> Resolved {
        Resolved {
            host: "box".into(),
            hostname: "box.example".into(),
            user: "me".into(),
            port: 22,
            identity_files: vec![PathBuf::from("/k/id_ed25519")],
            identity_agent: None,
            host_key_alias: None,
            known_hosts_files: vec![],
            strict_host_key_checking: "ask".into(),
            proxy_command: None,
            proxy_jump: None,
        }
    }

    #[test]
    fn plain_hosts_use_the_builtin_client_unless_the_setting_says_otherwise() {
        assert_eq!(transport(false, &plain()), Transport::Builtin);
        assert_eq!(transport(true, &plain()), Transport::System);
    }

    #[test]
    fn proxies_jump_hosts_and_security_keys_need_the_system_ssh() {
        let mut h = plain();
        h.proxy_jump = Some("bastion".into());
        assert_eq!(transport(false, &h), Transport::System);
        let mut h = plain();
        h.proxy_command = Some("nc %h %p".into());
        assert_eq!(transport(false, &h), Transport::System);
        let mut h = plain();
        h.identity_files.push(PathBuf::from("/k/id_ed25519_sk"));
        assert_eq!(transport(false, &h), Transport::System);
    }
}
