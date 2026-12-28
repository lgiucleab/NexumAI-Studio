//! The port scan behind the status bar's Ports segment (Orca's
//! `main/ports/`, Phase 3 item 3): every listening TCP port on this computer,
//! each given to the project whose folder (or a worktree's) its process runs
//! in, else whose folder its command line names; the rest are external.
//! The scan is read-only: socket tables and process names, folders and command lines;
//! never process memory, environment or any credential file.
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

pub mod scan;
pub mod stop;

pub use nexum_helper::ports::*;
use serde::Serialize;
use std::collections::HashSet;
use std::path::Path;
use uuid::Uuid;

/// Orca's cap on rows.
const MAX_PORTS: usize = 200;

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
