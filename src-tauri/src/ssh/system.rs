//! The user's own `ssh` program as the transport ("Use system SSH", or a host that needs it):
//! their config, agent, keys, proxies and passphrase prompts work as in their terminal. Nexum
//! passes the host as the user named it and lets `ssh` resolve it; it only tightens host-key
//! checking so that a changed key is refused whatever the config says (spec 2.18).

use super::config::{Resolved, program};
use super::{Output, SshError};
use crate::process::{output_within, spawn_tree};
use process_wrap::tokio::ChildWrapper;
use russh::keys::{HashAlg, PublicKey};
use std::process::Stdio;
use std::time::Duration;

/// `StrictHostKeyChecking` for this run, from the user's `configured` value. `no` and `off`
/// would let a changed key through, so they become `accept-new`, which never does. `ask` needs a
/// terminal to ask in; without one (`interactive` false) an unknown host is refused instead.
pub fn strict_host_key_checking(configured: &str, interactive: bool) -> &'static str {
    match configured {
        "yes" => "yes",
        "no" | "off" | "accept-new" => "accept-new",
        _ if interactive => "ask",
        _ => "yes",
    }
}

/// Arguments that run `command` on `host` with no terminal and no prompts.
pub fn exec_args(host: &str, configured_strict: &str, command: &str) -> Vec<String> {
    vec![
        // Nothing can be typed into a background command: fail instead of waiting for a prompt.
        "-o".into(),
        "BatchMode=yes".into(),
        // Notices a host that went away in under a minute.
        "-o".into(),
        "ServerAliveInterval=15".into(),
        "-o".into(),
        format!(
            "StrictHostKeyChecking={}",
            strict_host_key_checking(configured_strict, false)
        ),
        // `--`: a host starting with `-` is a host, not an option.
        "--".into(),
        host.into(),
        command.into(),
    ]
}

/// Arguments that open the user's login shell on `host`, for a local PTY to run.
pub fn shell_args(host: &str, configured_strict: &str) -> Vec<String> {
    vec![
        // A remote PTY even though ssh's own stdin is Nexum's PTY, not a terminal it recognises.
        "-tt".into(),
        "-o".into(),
        format!(
            "StrictHostKeyChecking={}",
            strict_host_key_checking(configured_strict, true)
        ),
        "--".into(),
        host.into(),
    ]
}

/// Runs `command` on `host` with the system `ssh`, for at most `limit`.
pub async fn exec(
    host: &str,
    configured_strict: &str,
    command: &str,
    limit: Duration,
) -> Result<Output, SshError> {
    let mut cmd = program();
    cmd.args(exec_args(host, configured_strict, command));
    let out = output_within(cmd, None, limit)
        .await
        .map_err(|e| std::io::Error::other(e.to_string()))?;
    Ok(Output {
        code: out.status.code().and_then(|c| u32::try_from(c).ok()),
        stdout: out.stdout,
        stderr: out.stderr,
    })
}

/// Starts `command` on `host` with pipes, for as long as it runs.
pub fn open(host: &Resolved, command: &str) -> std::io::Result<Box<dyn ChildWrapper>> {
    let mut cmd = program();
    cmd.args(exec_args(
        &host.host,
        &host.strict_host_key_checking,
        command,
    ))
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::null());
    spawn_tree(cmd)
}

/// Signs in on `host` and out again. A host `known_hosts` doesn't have is refused with its
/// fingerprint, as the built-in client does; `trust` is the one the user confirmed.
pub async fn check(host: &Resolved, trust: Option<&str>) -> Result<(), SshError> {
    let strict = &host.strict_host_key_checking;
    let mut out = exec(&host.host, strict, "exit 0", CONNECT_LIMIT).await?;
    if unknown(&out) {
        let (line, fingerprint) = offered(host).await?;
        let file = host.known_hosts_files.first();
        // `yes` in the config: only the user's own file may say a host is known.
        let (Some(file), true, true) = (file, trust == Some(&fingerprint), strict != "yes") else {
            return Err(SshError::UnknownHost { fingerprint });
        };
        remember(file, &line)?;
        // The key it shows now has to be the one just written.
        out = exec(&host.host, "yes", "exit 0", CONNECT_LIMIT).await?;
    }
    let said = String::from_utf8_lossy(&out.stderr).trim().to_owned();
    match out.code {
        Some(0) => Ok(()),
        // 255 is `ssh`'s own; anything else came from the host, so it was reached.
        Some(code) if code != 255 => Ok(()),
        _ if said.contains("IDENTIFICATION HAS CHANGED") => Err(SshError::HostKeyChanged {
            fingerprint: said
                .split_whitespace()
                .find(|w| w.starts_with("SHA256:"))
                .map(|w| w.trim_end_matches('.').to_owned())
                .unwrap_or_default(),
        }),
        _ if said.contains("Permission denied") => Err(SshError::Auth),
        _ => Err(SshError::Unreachable(said)),
    }
}

/// How long reaching a host and signing in may take.
const CONNECT_LIMIT: Duration = Duration::from_secs(30);

/// Whether `ssh` stopped because `known_hosts` has no key for the host.
fn unknown(out: &Output) -> bool {
    let said = String::from_utf8_lossy(&out.stderr);
    out.code == Some(255)
        && said.contains("Host key verification failed")
        && !said.contains("IDENTIFICATION HAS CHANGED")
}

/// The key a new host shows, as a `known_hosts` line, and its fingerprint. `ssh` writes it to a
/// file of our own, without signing in, so it works through proxies too.
async fn offered(host: &Resolved) -> Result<(String, String), SshError> {
    let dir = tempfile::tempdir()?;
    let file = dir.path().join("known_hosts");
    let mut cmd = program();
    for option in [
        "BatchMode=yes",
        "StrictHostKeyChecking=accept-new",
        "PreferredAuthentications=none",
        "GlobalKnownHostsFile=none",
        "HashKnownHosts=no",
        // One already open would not show the key again.
        "ControlPath=none",
    ] {
        cmd.args(["-o", option]);
    }
    cmd.arg("-o")
        .arg(format!("UserKnownHostsFile=\"{}\"", file.display()))
        .args(["--", &host.host, "exit 0"]);
    let out = output_within(cmd, None, CONNECT_LIMIT)
        .await
        .map_err(|e| std::io::Error::other(e.to_string()))?;
    let text = std::fs::read_to_string(&file).unwrap_or_default();
    let line = text.lines().next().unwrap_or_default().to_owned();
    let key = line
        .split_once(' ')
        .map(|(_, key)| key.parse::<PublicKey>());
    match key {
        Some(Ok(key)) => Ok((line, key.fingerprint(HashAlg::Sha256).to_string())),
        _ => Err(SshError::Unreachable(
            String::from_utf8_lossy(&out.stderr).trim().to_owned(),
        )),
    }
}

/// Adds a line to the user's `known_hosts`.
fn remember(file: &std::path::Path, line: &str) -> std::io::Result<()> {
    use std::io::Write;
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    // A last line without its end would swallow this one.
    let ended = std::fs::read(file).map_or(true, |b| b.is_empty() || b.ends_with(b"\n"));
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(file)?;
    writeln!(f, "{}{line}", if ended { "" } else { "\n" })
}

/// The command a local PTY runs for a shell on `host`.
pub fn shell_command(host: &str, configured_strict: &str) -> portable_pty::CommandBuilder {
    let mut cmd = portable_pty::CommandBuilder::new("ssh");
    cmd.args(shell_args(host, configured_strict));
    cmd
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_changed_key_is_never_let_through() {
        for configured in ["no", "off", "accept-new"] {
            assert_eq!(strict_host_key_checking(configured, true), "accept-new");
            assert_eq!(strict_host_key_checking(configured, false), "accept-new");
        }
        assert_eq!(strict_host_key_checking("yes", true), "yes");
    }

    #[test]
    fn ask_needs_a_terminal() {
        assert_eq!(strict_host_key_checking("ask", true), "ask");
        assert_eq!(strict_host_key_checking("ask", false), "yes");
    }

    #[test]
    fn the_host_can_never_be_read_as_an_option() {
        let args = exec_args("-oProxyCommand=evil", "ask", "uname");
        let dash = args.iter().position(|a| a == "--").unwrap();
        assert_eq!(&args[dash + 1..], ["-oProxyCommand=evil", "uname"]);
        assert!(args.contains(&"BatchMode=yes".to_owned()));
        let shell = shell_args("box", "no");
        assert_eq!(
            shell,
            ["-tt", "-o", "StrictHostKeyChecking=accept-new", "--", "box"]
        );
    }
}
