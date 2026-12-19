//! Resolving a host the way OpenSSH does: `ssh -G <host>` prints the user's whole config
//! (Include, Match, wildcards and defaults applied), so Nexum never parses ssh_config itself.
//! Without an `ssh` program, a host resolves to OpenSSH's defaults.

use super::SshError;
use crate::process::output_within;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// A host as the connection will use it.
#[derive(Debug, Clone, PartialEq)]
pub struct Resolved {
    /// The name the user gave (an alias from their config, or a hostname): `known_hosts` and
    /// the system `ssh` both use it.
    pub host: String,
    /// The address to connect to.
    pub hostname: String,
    pub user: String,
    pub port: u16,
    /// Key files to try, in order; only ones that exist.
    pub identity_files: Vec<PathBuf>,
    /// The agent's socket (or Windows pipe); None = no agent.
    pub identity_agent: Option<PathBuf>,
    pub known_hosts_files: Vec<PathBuf>,
    /// `yes`, `ask`, `accept-new`, `no` or `off`.
    pub strict_host_key_checking: String,
    pub proxy_command: Option<String>,
    pub proxy_jump: Option<String>,
}

/// How long `ssh -G` may take (it reads files only, unless a `Match exec` runs).
const LIMIT: Duration = Duration::from_secs(10);

/// Resolves `host` through the user's OpenSSH config.
pub async fn resolve(host: &str) -> Result<Resolved, SshError> {
    let home = crate::commands::home_dir();
    let mut cmd = tokio::process::Command::new("ssh");
    // `--`: a host starting with `-` is a host, not an option.
    cmd.args(["-G", "--", host]);
    match output_within(cmd, None, LIMIT).await {
        Ok(out) if out.status.success() => Ok(parse(
            host,
            &String::from_utf8_lossy(&out.stdout),
            &home,
            agent_env(),
        )),
        Ok(out) => Err(SshError::Config(
            String::from_utf8_lossy(&out.stderr).trim().to_owned(),
        )),
        // No `ssh` here: OpenSSH's defaults, as `ssh -G` would print them for an empty config.
        Err(_) => Ok(parse(host, &defaults(host), &home, agent_env())),
    }
}

/// The agent OpenSSH uses when the config names none.
fn agent_env() -> Option<PathBuf> {
    match std::env::var_os("SSH_AUTH_SOCK") {
        Some(sock) if !sock.is_empty() => Some(sock.into()),
        // Windows' OpenSSH agent listens on a fixed pipe, without an environment variable.
        _ if cfg!(windows) => Some(PathBuf::from(r"\\.\pipe\openssh-ssh-agent")),
        _ => None,
    }
}

/// What `ssh -G` prints for a host with no config at all.
fn defaults(host: &str) -> String {
    let user = std::env::var("USER")
        .or_else(|_| std::env::var("USERNAME"))
        .unwrap_or_default();
    format!(
        "user {user}\nhostname {host}\nport 22\nstricthostkeychecking ask\n\
         identityfile ~/.ssh/id_rsa\nidentityfile ~/.ssh/id_ecdsa\nidentityfile ~/.ssh/id_ed25519\n\
         userknownhostsfile ~/.ssh/known_hosts ~/.ssh/known_hosts2\n"
    )
}

/// Reads `ssh -G` output (`key value` lines, keys lowercase). `agent` is the default agent,
/// used unless the config names one or says `none`.
pub fn parse(host: &str, text: &str, home: &Path, agent: Option<PathBuf>) -> Resolved {
    let expand = |p: &str| match p.strip_prefix("~/") {
        Some(rest) => home.join(rest),
        None if p == "~" => home.to_path_buf(),
        None => PathBuf::from(p),
    };
    // `none` turns an option off in OpenSSH's own output.
    let some = |v: &str| (!v.eq_ignore_ascii_case("none")).then(|| v.to_owned());
    let mut r = Resolved {
        host: host.to_owned(),
        hostname: host.to_owned(),
        user: String::new(),
        port: 22,
        identity_files: vec![],
        identity_agent: agent,
        known_hosts_files: vec![],
        strict_host_key_checking: "ask".into(),
        proxy_command: None,
        proxy_jump: None,
    };
    for line in text.lines() {
        let Some((key, value)) = line.trim().split_once(' ') else {
            continue;
        };
        let value = value.trim();
        match key {
            "hostname" => r.hostname = value.to_owned(),
            "user" => r.user = value.to_owned(),
            "port" => r.port = value.parse().unwrap_or(22),
            "identityfile" => r.identity_files.push(expand(value)),
            "identityagent" => {
                r.identity_agent = match value {
                    v if v.eq_ignore_ascii_case("none") => None,
                    // The literal name means "the variable", which `agent` already is.
                    "SSH_AUTH_SOCK" => r.identity_agent.take(),
                    v => Some(expand(v)),
                }
            }
            "userknownhostsfile" => {
                r.known_hosts_files = value.split_whitespace().map(expand).collect()
            }
            "stricthostkeychecking" => r.strict_host_key_checking = value.to_ascii_lowercase(),
            "proxycommand" => r.proxy_command = some(value),
            "proxyjump" => r.proxy_jump = some(value),
            _ => {}
        }
    }
    // OpenSSH lists its default key files whether or not they exist.
    r.identity_files.retain(|f| f.is_file());
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_ssh_g_output() {
        let home = tempfile::tempdir().unwrap();
        std::fs::create_dir(home.path().join(".ssh")).unwrap();
        std::fs::write(home.path().join(".ssh/id_ed25519"), "k").unwrap();
        let text = "user deploy\nhostname 10.0.0.5\nport 2222\nstricthostkeychecking accept-new\n\
                    identityfile ~/.ssh/id_rsa\nidentityfile ~/.ssh/id_ed25519\n\
                    userknownhostsfile ~/.ssh/known_hosts /etc/ssh/extra\n\
                    proxycommand none\nproxyjump bastion\n";
        let r = parse("web", text, home.path(), Some("/tmp/agent.sock".into()));
        assert_eq!((r.host.as_str(), r.hostname.as_str()), ("web", "10.0.0.5"));
        assert_eq!((r.user.as_str(), r.port), ("deploy", 2222));
        // id_rsa doesn't exist, so only id_ed25519 is kept.
        assert_eq!(r.identity_files, vec![home.path().join(".ssh/id_ed25519")]);
        assert_eq!(
            r.known_hosts_files,
            vec![
                home.path().join(".ssh/known_hosts"),
                PathBuf::from("/etc/ssh/extra")
            ]
        );
        assert_eq!(r.strict_host_key_checking, "accept-new");
        assert_eq!(
            (r.proxy_command, r.proxy_jump.as_deref()),
            (None, Some("bastion"))
        );
        assert_eq!(r.identity_agent, Some(PathBuf::from("/tmp/agent.sock")));
    }

    #[test]
    fn the_config_can_name_or_turn_off_the_agent() {
        let home = Path::new("/h");
        let env = Some(PathBuf::from("/env.sock"));
        let agent = |line: &str| parse("h", line, home, env.clone()).identity_agent;
        assert_eq!(agent("identityagent none"), None);
        assert_eq!(
            agent("identityagent ~/a.sock"),
            Some(PathBuf::from("/h/a.sock"))
        );
        assert_eq!(agent("identityagent SSH_AUTH_SOCK"), env);
        assert_eq!(agent(""), env);
    }
}
