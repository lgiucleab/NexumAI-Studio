//! The user's own `ssh` program as the transport ("Use system SSH", or a host that needs it):
//! their config, agent, keys, proxies and passphrase prompts work as in their terminal. Nexum
//! passes the host as the user named it and lets `ssh` resolve it; it only tightens host-key
//! checking so that a changed key is refused whatever the config says (spec 2.18).

use super::{Output, SshError};
use crate::process::output_within;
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
    let mut cmd = tokio::process::Command::new("ssh");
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
