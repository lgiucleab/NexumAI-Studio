//! The port scan behind the status bar's Ports segment (Orca's
//! `main/ports/`, Phase 3 item 3): every listening TCP port on this computer,
//! each given to the project whose folder (or a worktree's) its process runs
//! in, else whose folder its command line names; the rest are external.
//! Read-only: socket tables and process names, folders and command lines;
//! never process memory, environment or any credential file.
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

pub mod scan;

use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::net::{Ipv4Addr, Ipv6Addr};
use std::path::{Path, PathBuf};
use uuid::Uuid;

/// Orca's cap on rows.
const MAX_PORTS: usize = 200;

/// One listening socket as the OS reports it, with what is known of its process.
#[derive(Debug, Clone, PartialEq)]
pub struct Raw {
    pub host: String,
    pub port: u16,
    pub pid: Option<u32>,
    pub name: Option<String>,
    pub cwd: Option<PathBuf>,
    pub command: Option<String>,
}

/// A folder that owns ports: a project, or one of its worktrees.
#[derive(Debug, Clone)]
pub struct Root {
    pub project_id: Uuid,
    /// "web", or "web · dark-mode" for a worktree.
    pub label: String,
    /// Normalized (see `normalize`).
    pub path: String,
}

/// The project a port belongs to.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PortOwner {
    pub project_id: Uuid,
    pub label: String,
}

/// A listening port; `owner` None = external.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Port {
    pub id: String,
    pub port: u16,
    pub pid: Option<u32>,
    pub process: Option<String>,
    /// Where to open it: `http(s)://host:port`.
    pub url: String,
    pub owner: Option<PortOwner>,
}

/// A scan's ports, or why it could not run (`timeout` or `failed`).
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PortScan {
    pub ports: Vec<Port>,
    pub unavailable: Option<String>,
}

/// A path as compared: forward slashes, no trailing slash; lowercase on Windows.
pub fn normalize(p: &Path) -> String {
    let s = p.to_string_lossy().replace('\\', "/");
    let s = s.trim_end_matches('/').to_string();
    if cfg!(windows) { s.to_lowercase() } else { s }
}

/// macOS `lsof -F pcn` output: `p<pid>`, `c<name>`, then one `n<host:port>` per listener.
pub fn parse_lsof_listen(out: &str) -> Vec<Raw> {
    let (mut pid, mut name) = (None, None);
    let mut rows = Vec::new();
    for line in out.lines() {
        let (tag, rest) = line.split_at(line.len().min(1));
        match tag {
            "p" => {
                pid = rest.parse().ok();
                name = None;
            }
            "c" => name = Some(rest.to_string()),
            "n" => {
                if let Some((host, port)) = split_host_port(rest.trim_end_matches(" (LISTEN)")) {
                    rows.push(Raw {
                        host,
                        port,
                        pid,
                        name: name.clone(),
                        cwd: None,
                        command: None,
                    });
                }
            }
            _ => {}
        }
    }
    rows
}

/// `host:port` or `[v6]:port`.
fn split_host_port(s: &str) -> Option<(String, u16)> {
    let (host, port) = s.rsplit_once(':')?;
    let port = port.parse().ok().filter(|p| *p > 0)?;
    Some((
        host.trim_start_matches('[')
            .trim_end_matches(']')
            .to_string(),
        port,
    ))
}

/// macOS `lsof -d cwd -Fn` output: each pid's working folder.
pub fn parse_lsof_cwd(out: &str) -> HashMap<u32, PathBuf> {
    let mut map = HashMap::new();
    let mut pid = None;
    for line in out.lines() {
        if let Some(p) = line.strip_prefix('p') {
            pid = p.parse().ok();
        } else if let (Some(path), Some(p)) = (line.strip_prefix('n'), pid) {
            map.insert(p, PathBuf::from(path));
        }
    }
    map
}

/// `ps -o pid= -o command=` output: each pid's command line.
pub fn parse_ps(out: &str) -> HashMap<u32, String> {
    out.lines()
        .filter_map(|l| {
            let (pid, cmd) = l.trim_start().split_once(char::is_whitespace)?;
            Some((pid.parse().ok()?, cmd.trim().to_string()))
        })
        .collect()
}

/// Linux `/proc/net/tcp` or `tcp6`: (host, port, socket inode) of each listener.
pub fn parse_proc_net(text: &str) -> Vec<(String, u16, u64)> {
    text.lines()
        .skip(1)
        .filter_map(|l| {
            let f: Vec<&str> = l.split_whitespace().collect();
            // [1] local ADDR:PORT, [3] state (0A = LISTEN), [9] inode.
            if f.len() < 10 || f[3] != "0A" {
                return None;
            }
            let (addr, port) = f[1].split_once(':')?;
            let port = u16::from_str_radix(port, 16).ok().filter(|p| *p > 0)?;
            let inode = f[9].parse().ok().filter(|i| *i > 0)?;
            Some((decode_addr(addr)?, port, inode))
        })
        .collect()
}

/// A `/proc/net` address: little-endian 32-bit words, 1 for v4, 4 for v6.
fn decode_addr(hex: &str) -> Option<String> {
    let words: Vec<[u8; 4]> = (0..hex.len() / 8)
        .map(|i| u32::from_str_radix(&hex[i * 8..i * 8 + 8], 16).map(u32::to_le_bytes))
        .collect::<Result<_, _>>()
        .ok()?;
    match words.as_slice() {
        [w] => Some(Ipv4Addr::from(*w).to_string()),
        [a, b, c, d] => {
            let bytes: Vec<u8> = [a, b, c, d]
                .iter()
                .flat_map(|w| w.iter().copied())
                .collect();
            let v6 = Ipv6Addr::from(<[u8; 16]>::try_from(bytes).ok()?);
            Some(
                v6.to_ipv4_mapped()
                    .map_or(v6.to_string(), |v4| v4.to_string()),
            )
        }
        _ => None,
    }
}

/// Windows `netstat -ano`: listeners are TCP rows whose foreign address is
/// all zeros (the State column is translated). A v6 row is dropped when the
/// same pid:port also listens on v4.
pub fn parse_netstat_ano(out: &str) -> Vec<Raw> {
    let rows: Vec<Raw> = out
        .lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.split_whitespace().collect();
            let foreign = *f.get(2)?;
            if !f[0].eq_ignore_ascii_case("TCP") || !matches!(foreign, "0.0.0.0:0" | "[::]:0") {
                return None;
            }
            let (host, port) = split_host_port(f[1])?;
            Some(Raw {
                host,
                port,
                pid: f.last()?.parse().ok(),
                name: None,
                cwd: None,
                command: None,
            })
        })
        .collect();
    let v4: HashSet<(Option<u32>, u16)> = rows
        .iter()
        .filter(|r| !r.host.contains(':'))
        .map(|r| (r.pid, r.port))
        .collect();
    rows.into_iter()
        .filter(|r| !r.host.contains(':') || !v4.contains(&(r.pid, r.port)))
        .collect()
}

/// The CIM query's `pid<TAB>name<TAB>command line` lines (Windows).
pub fn parse_cim(out: &str) -> HashMap<u32, (String, String)> {
    out.lines()
        .filter_map(|l| {
            let mut f = l.trim_end_matches('\r').splitn(3, '\t');
            let pid = f.next()?.trim().parse().ok()?;
            Some((
                pid,
                (f.next()?.to_string(), f.next().unwrap_or("").to_string()),
            ))
        })
        .collect()
}

/// Where a browser reaches a bound host: wildcards become `localhost`.
fn connect_host(host: &str) -> &str {
    match host {
        "*" | "0.0.0.0" | "::" => "localhost",
        h => h,
    }
}

/// The deepest root `path` is in (at a `/` boundary).
fn root_of_cwd<'a>(cwd: &str, roots: &'a [Root]) -> Option<&'a Root> {
    roots
        .iter()
        .filter(|r| cwd == r.path || cwd.starts_with(&format!("{}/", r.path)))
        .max_by_key(|r| r.path.len())
}

/// The longest root the command line names as a whole path: starting the
/// line or after whitespace, `"`, `'` or `=`; ending it or before whitespace,
/// `"`, `'`, `/` or `:` (Orca's rule).
fn root_in_command<'a>(command: &str, roots: &'a [Root]) -> Option<&'a Root> {
    let cmd = if cfg!(windows) {
        command.replace('\\', "/").to_lowercase()
    } else {
        command.to_string()
    };
    roots
        .iter()
        .filter(|r| {
            !r.path.is_empty()
                && cmd.match_indices(r.path.as_str()).any(|(i, m)| {
                    let before = cmd[..i].chars().next_back();
                    let after = cmd[i + m.len()..].chars().next();
                    before.is_none_or(|c| c.is_whitespace() || "\"'=".contains(c))
                        && after.is_none_or(|c| c.is_whitespace() || "\"'/:".contains(c))
                })
        })
        .max_by_key(|r| r.path.len())
}

/// Turns raw listeners into rows: one per reachable host, port and process,
/// each with its owner; projects first, then by port; at most 200.
pub fn attribute(raws: Vec<Raw>, roots: &[Root]) -> Vec<Port> {
    let mut seen = HashSet::new();
    let mut ports: Vec<Port> = raws
        .into_iter()
        .filter(|r| seen.insert((connect_host(&r.host).to_string(), r.port, r.pid)))
        .map(|r| {
            let owner = r
                .cwd
                .as_deref()
                .and_then(|c| root_of_cwd(&normalize(c), roots))
                .or_else(|| r.command.as_deref().and_then(|c| root_in_command(c, roots)))
                .map(|o| PortOwner {
                    project_id: o.project_id,
                    label: o.label.clone(),
                });
            let host = connect_host(&r.host);
            let shown = if host.contains(':') {
                format!("[{host}]")
            } else {
                host.to_string()
            };
            let scheme = if matches!(r.port, 443 | 8443) {
                "https"
            } else {
                "http"
            };
            Port {
                id: format!(
                    "{}:{}:{}",
                    r.host,
                    r.port,
                    r.pid.map_or("unknown".into(), |p| p.to_string())
                ),
                port: r.port,
                pid: r.pid,
                process: r.name,
                url: format!("{scheme}://{shown}:{}", r.port),
                owner,
            }
        })
        .collect();
    ports.sort_by_key(|p| (p.owner.is_none(), p.port));
    ports.truncate(MAX_PORTS);
    ports
}

#[cfg(test)]
mod tests;
