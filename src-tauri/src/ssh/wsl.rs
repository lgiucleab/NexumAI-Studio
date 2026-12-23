//! Linux distributions of WSL as hosts (Phase 4 §6.8.8), on Windows only: `wsl.exe` in the place
//! of `ssh`, and the same helper inside. A stopped distribution is started only when the user
//! asks for it.
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

use super::link::Link;
use super::{Output, SshError};
use crate::process::{output_within, spawn_tree};
use process_wrap::tokio::ChildWrapper;
use serde::Serialize;
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;
use tokio::process::Command;

/// Stands before the name of a distribution where a host has its address. No address starts so:
/// what follows would have to be a port.
const PREFIX: &str = "wsl:";
/// How long listing them may take.
const LIST_LIMIT: Duration = Duration::from_secs(15);
/// How long a distribution may take to start.
const START_LIMIT: Duration = Duration::from_secs(60);

/// The distribution `host` is, when it is one.
pub fn name_of(host: &str) -> Option<&str> {
    host.strip_prefix(PREFIX)
}

/// A distribution of this computer, as the window shows it.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WslDistro {
    pub name: String,
    /// What it is as a host.
    pub host: String,
    pub running: bool,
}

/// One distribution, and the `wsl.exe` that reaches it.
#[derive(Debug, Clone)]
pub struct Distro {
    program: PathBuf,
    name: String,
}

/// A program of Windows, by its full path.
fn windows(program: &str) -> PathBuf {
    let root = std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
    PathBuf::from(root).join("System32").join(program)
}

/// The distributions of this computer; none where there is no WSL. Starts nothing.
pub async fn list() -> Vec<WslDistro> {
    if !cfg!(windows) {
        return vec![];
    }
    // From the registry: without WSL, `wsl.exe` offers to install it.
    let mut cmd = Command::new(windows("reg.exe"));
    cmd.args([
        "query",
        r"HKCU\Software\Microsoft\Windows\CurrentVersion\Lxss",
        "/s",
        "/v",
        "DistributionName",
    ]);
    let Ok(out) = output_within(cmd, None, LIST_LIMIT).await else {
        return vec![];
    };
    let names = registered(&String::from_utf8_lossy(&out.stdout));
    if names.is_empty() {
        return vec![];
    }
    let running = running(&windows("wsl.exe")).await.unwrap_or_default();
    let distro = |name: String| WslDistro {
        host: format!("{PREFIX}{name}"),
        running: running.contains(&name),
        name,
    };
    names.into_iter().map(distro).collect()
}

/// The names in what `reg query` printed, without Docker's own.
fn registered(said: &str) -> Vec<String> {
    said.lines()
        .filter_map(|l| l.trim().strip_prefix("DistributionName"))
        .filter_map(|l| l.trim_start().strip_prefix("REG_SZ"))
        .map(|name| name.trim().to_owned())
        .filter(|name| !name.is_empty() && !name.to_lowercase().starts_with("docker-desktop"))
        .collect()
}

/// The distributions that run now.
async fn running(program: &std::path::Path) -> Result<Vec<String>, SshError> {
    let mut cmd = Command::new(program);
    cmd.args(["--list", "--running", "--quiet"])
        .env("WSL_UTF8", "1");
    let out = output_within(cmd, None, LIST_LIMIT)
        .await
        .map_err(|e| std::io::Error::other(e.to_string()))?;
    Ok(names(&out.stdout))
}

/// The names `wsl.exe` printed. An old one prints UTF-16 whatever it is told.
fn names(said: &[u8]) -> Vec<String> {
    let said: Vec<u8> = said.iter().copied().filter(|b| *b != 0).collect();
    let said = String::from_utf8_lossy(&said).into_owned();
    let lines = said.lines().map(|l| l.trim().to_owned());
    lines.filter(|l| !l.is_empty()).collect()
}

impl Distro {
    /// The distribution `name`, reached by `program`.
    pub fn new(program: PathBuf, name: &str) -> Self {
        let name = name.to_owned();
        Self { program, name }
    }

    /// The distribution `name` of this computer.
    pub fn here(name: &str) -> Self {
        Self::new(windows("wsl.exe"), name)
    }

    /// Reaches it. One that is stopped is started when the user asked (`start`), and refused
    /// otherwise.
    pub async fn open(self, start: bool) -> Result<Link, SshError> {
        if !start && !running(&self.program).await?.contains(&self.name) {
            return Err(SshError::Stopped);
        }
        let out = self.exec("exit 0", START_LIMIT).await?;
        if out.code == Some(0) {
            return Ok(Link::Wsl(self));
        }
        // It says what is wrong on stdout.
        let said = names(&[out.stdout, out.stderr].concat()).join(" ");
        Err(SshError::Unreachable(said))
    }

    /// `command` in it, given to `sh` whole: no shell of the user's reads it first.
    fn command(&self, command: &str) -> Command {
        let mut cmd = Command::new(&self.program);
        cmd.args(["-d", &self.name, "--exec", "sh", "-c", command])
            .env("WSL_UTF8", "1");
        cmd
    }

    /// Runs a short command in it.
    pub async fn exec(&self, command: &str, limit: Duration) -> Result<Output, SshError> {
        let out = output_within(self.command(command), None, limit)
            .await
            .map_err(|e| std::io::Error::other(e.to_string()))?;
        Ok(Output {
            code: out.status.code().and_then(|c| u32::try_from(c).ok()),
            stdout: out.stdout,
            stderr: out.stderr,
        })
    }

    /// Starts `command` in it with pipes, for as long as it runs.
    pub fn start(&self, command: &str) -> std::io::Result<Box<dyn ChildWrapper>> {
        let mut cmd = self.command(command);
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        spawn_tree(cmd)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ssh::config;

    #[test]
    fn the_registry_names_the_distributions() {
        let said = "\r\nHKEY_CURRENT_USER\\Software\\Lxss\\{1}\r\n    DistributionName    REG_SZ    \
            Ubuntu-24.04\r\n\r\nHKEY_CURRENT_USER\\Software\\Lxss\\{2}\r\n    DistributionName    \
            REG_SZ    docker-desktop\r\n\r\nHKEY_CURRENT_USER\\Software\\Lxss\\{3}\r\n    \
            DistributionName    REG_SZ    My Debian\r\n\r\nEnd of search: 3 match(es) found.\r\n";
        assert_eq!(registered(said), ["Ubuntu-24.04", "My Debian"]);
        assert!(registered("ERROR: The system was unable to find the key.").is_empty());
    }

    #[test]
    fn names_are_read_in_utf_16_too() {
        assert_eq!(names(b"Ubuntu\r\nDebian\r\n\r\n"), ["Ubuntu", "Debian"]);
        let wide: Vec<u8> = "Ubuntu\r\n"
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect();
        assert_eq!(names(&wide), ["Ubuntu"]);
    }

    #[test]
    fn no_typed_address_is_taken_for_a_distribution() {
        assert_eq!(name_of("wsl:My Debian"), Some("My Debian"));
        assert_eq!(name_of("me@wsl"), None);
        assert_eq!(config::typed("wsl:Ubuntu"), None);
        assert_eq!(config::typed("wsl:22").as_deref(), Some("ssh://wsl:22"));
    }
}
