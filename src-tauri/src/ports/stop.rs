//! Stops a project's server from its row in the Ports list. Only what a scan made just now still
//! gives to one of the projects: a process number can be used again by another program.

use super::Port;
use super::scan::{roots, scan_now};
use crate::commands::{ApiError, AppState};
use tauri::State;

/// Ends process `pid`, which listens on `port`, with everything it started. Refused when that is
/// no longer so, or it belongs to no project.
#[tauri::command]
pub async fn ports_stop(state: State<'_, AppState>, port: u16, pid: u32) -> Result<(), ApiError> {
    let roots = roots(&state.ready()?.db)?;
    if !may_stop(&scan_now(&roots).await.ports, port, pid) {
        return Err(ApiError::new(
            "ports.changed",
            format!("{port} is not {pid}'s"),
        ));
    }
    stop_tree(pid).await;
    Ok(())
}

/// Whether `pid` still listens on `port` for one of the projects (and is not this app).
pub(super) fn may_stop(ports: &[Port], port: u16, pid: u32) -> bool {
    pid != std::process::id()
        && ports
            .iter()
            .any(|p| p.port == port && p.pid == Some(pid) && p.owner.is_some())
}

/// Every process as (its number, its parent's) from `ps -o pid=,ppid=,stat=`, without those that
/// ended and only wait to be cleared.
#[cfg(any(unix, test))]
pub(super) fn parse_tree(out: &str) -> Vec<(u32, u32)> {
    out.lines()
        .filter_map(|line| {
            let mut parts = line.split_whitespace();
            let row = (parts.next()?.parse().ok()?, parts.next()?.parse().ok()?);
            (!parts.next()?.starts_with('Z')).then_some(row)
        })
        .collect()
}

/// `pid` and everything below it; empty when it is not running.
#[cfg(any(unix, test))]
pub(super) fn tree_of(table: &[(u32, u32)], pid: u32) -> Vec<u32> {
    let mut tree: Vec<u32> = table.iter().filter(|r| r.0 == pid).map(|r| r.0).collect();
    let mut at = 0;
    while at < tree.len() {
        for (child, parent) in table {
            if *parent == tree[at] && !tree.contains(child) {
                tree.push(*child);
            }
        }
        at += 1;
    }
    tree
}

/// Every process of this computer.
#[cfg(unix)]
pub(super) async fn processes() -> Vec<(u32, u32)> {
    let out = tokio::process::Command::new("ps")
        .args(["-axo", "pid=,ppid=,stat="])
        .output()
        .await;
    out.map(|o| parse_tree(&String::from_utf8_lossy(&o.stdout)))
        .unwrap_or_default()
}

/// Asks `pid` and what it started to stop, and after two seconds ends what is left.
#[cfg(unix)]
pub(super) async fn stop_tree(pid: u32) {
    let mut left = tree_of(&processes().await, pid);
    signal("-TERM", &left).await;
    for _ in 0..20 {
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        let now = processes().await;
        left.retain(|p| now.iter().any(|r| r.0 == *p));
        if left.is_empty() {
            return;
        }
    }
    signal("-KILL", &left).await;
}

/// Sends a signal to `pids`; one that ended meanwhile is no matter.
#[cfg(unix)]
async fn signal(name: &str, pids: &[u32]) {
    let _ = tokio::process::Command::new("kill")
        .arg(name)
        .args(pids.iter().map(u32::to_string))
        .stderr(std::process::Stdio::null())
        .status()
        .await;
}

/// Ends `pid` and what it started: a program without a window can't be asked on Windows.
#[cfg(windows)]
pub(super) async fn stop_tree(pid: u32) {
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    let _ = tokio::process::Command::new(format!(r"{root}\System32\taskkill.exe"))
        .args(["/PID", &pid.to_string(), "/T", "/F"])
        .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
        .output()
        .await;
}
