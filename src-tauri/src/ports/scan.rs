//! Lists listeners with each OS's own tools (Orca's platform scanners): macOS
//! `lsof` + `ps`, Linux `/proc`, Windows `netstat -ano` + a CIM process query.
//! Binaries by absolute path, fixed arguments, no shell; 4 s per command.
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

use super::{PortScan, Raw, Root, attribute, normalize};
use crate::commands::{ApiError, AppState};
use crate::storage::{Db, StorageError};
use std::collections::BTreeSet;
use std::time::Duration;
use tauri::State;

/// Orca's per-command timeout.
#[cfg_attr(target_os = "linux", allow(dead_code))] // Linux reads /proc instead of running tools.
const TIMEOUT: Duration = Duration::from_secs(4);
/// Output larger than this is refused (Orca's Windows cap).
#[cfg_attr(target_os = "linux", allow(dead_code))] // Linux reads /proc instead of running tools.
const MAX_OUTPUT: usize = 8 * 1024 * 1024;

/// Why a scan could not run; sent to the UI as `timeout` or `failed`.
#[cfg_attr(target_os = "linux", allow(dead_code))] // Linux reads /proc instead of running tools.
#[derive(Debug, PartialEq)]
enum Fail {
    Timeout,
    Failed,
}

/// Every listening TCP port, each with its project when it has one.
#[tauri::command]
pub async fn ports_scan(state: State<'_, AppState>) -> Result<PortScan, ApiError> {
    let roots = roots(&state.ready()?.db)?;
    Ok(match list().await {
        Ok(raws) => PortScan {
            ports: attribute(raws, &roots),
            unavailable: None,
        },
        Err(f) => PortScan {
            ports: Vec::new(),
            unavailable: Some(
                if f == Fail::Timeout {
                    "timeout"
                } else {
                    "failed"
                }
                .into(),
            ),
        },
    })
}

/// Every project folder and live worktree, each also under its real path
/// (macOS `/tmp` is `/private/tmp`; a symlinked repo).
fn roots(db: &Db) -> Result<Vec<Root>, StorageError> {
    let projects = crate::projects::list(db)?;
    let name = |id| projects.iter().find(|p| p.id == id).map(|p| p.name.clone());
    let mut found: Vec<(uuid::Uuid, String, std::path::PathBuf)> = projects
        .iter()
        .filter_map(|p| Some((p.id, p.name.clone(), p.path.clone()?)))
        .collect();
    for (id, path, branch) in crate::sessions::worktree_roots(db)? {
        if let Some(project) = name(id) {
            let label = branch.map_or(project.clone(), |b| format!("{project} · {b}"));
            found.push((id, label, path));
        }
    }
    let mut roots = Vec::new();
    for (project_id, label, path) in found {
        let real = std::fs::canonicalize(&path).ok().map(|r| normalize(&r));
        let path = normalize(&path);
        if let Some(real) = real.filter(|r| *r != path) {
            roots.push(Root {
                project_id,
                label: label.clone(),
                path: real,
            });
        }
        roots.push(Root {
            project_id,
            label,
            path,
        });
    }
    Ok(roots)
}

/// Runs a tool and returns what it printed; its exit code is not checked
/// (`lsof` exits 1 when nothing listens).
#[cfg_attr(target_os = "linux", allow(dead_code))] // Linux reads /proc instead of running tools.
async fn run(program: &str, args: &[&str]) -> Result<String, Fail> {
    let mut cmd = tokio::process::Command::new(program);
    cmd.args(args)
        .env("LC_ALL", "C")
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let out = tokio::time::timeout(TIMEOUT, cmd.output())
        .await
        .map_err(|_| Fail::Timeout)?
        .map_err(|_| Fail::Failed)?;
    if out.stdout.len() > MAX_OUTPUT {
        return Err(Fail::Failed);
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// The pids of `raws`, comma-joined.
#[cfg_attr(target_os = "linux", allow(dead_code))] // Linux reads /proc instead of running tools.
fn pid_list(raws: &[Raw]) -> String {
    let pids: BTreeSet<u32> = raws.iter().filter_map(|r| r.pid).collect();
    pids.iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(",")
}

/// macOS: `lsof` for listeners, then each process's folder and command line.
#[cfg(target_os = "macos")]
async fn list() -> Result<Vec<Raw>, Fail> {
    // -b -w: never block on a dead network mount (Orca's lsof arguments).
    let out = run(
        "/usr/sbin/lsof",
        &[
            "-O",
            "-b",
            "-w",
            "-nP",
            "-iTCP",
            "-sTCP:LISTEN",
            "-F",
            "pcn",
        ],
    )
    .await?;
    let mut raws = super::parse_lsof_listen(&out);
    let pids = pid_list(&raws);
    if pids.is_empty() {
        return Ok(raws);
    }
    // Names are enough when these fail: the rows stay, as external.
    let cwd = run(
        "/usr/sbin/lsof",
        &["-O", "-b", "-w", "-a", "-p", &pids, "-d", "cwd", "-Fn"],
    )
    .await
    .map(|o| super::parse_lsof_cwd(&o))
    .unwrap_or_default();
    let cmd = run("/bin/ps", &["-p", &pids, "-o", "pid=", "-o", "command="])
        .await
        .map(|o| super::parse_ps(&o))
        .unwrap_or_default();
    for r in &mut raws {
        let pid = r.pid.unwrap_or(0);
        r.cwd = cwd.get(&pid).cloned();
        r.command = cmd.get(&pid).cloned();
    }
    Ok(raws)
}

/// Linux: `/proc/net/tcp{,6}`, socket owners from `/proc/*/fd`, then
/// each owner's name, command line and folder.
#[cfg(target_os = "linux")]
async fn list() -> Result<Vec<Raw>, Fail> {
    tokio::task::spawn_blocking(linux_list)
        .await
        .map_err(|_| Fail::Failed)
}

/// The blocking part of the Linux scan.
// shortcut: other login users' listeners are shown too (Orca hides them by
// uid); add the uid filter if Nexum runs on shared machines.
#[cfg(target_os = "linux")]
fn linux_list() -> Vec<Raw> {
    use std::collections::HashMap;
    use std::fs;
    let mut socks = Vec::new();
    for f in ["/proc/net/tcp", "/proc/net/tcp6"] {
        if let Ok(text) = fs::read_to_string(f) {
            socks.extend(super::parse_proc_net(&text));
        }
    }
    let wanted: std::collections::HashSet<u64> = socks.iter().map(|s| s.2).collect();
    let mut owner: HashMap<u64, u32> = HashMap::new();
    for entry in fs::read_dir("/proc").into_iter().flatten().flatten() {
        let Some(pid) = entry
            .file_name()
            .to_str()
            .and_then(|n| n.parse::<u32>().ok())
        else {
            continue;
        };
        for fd in fs::read_dir(entry.path().join("fd"))
            .into_iter()
            .flatten()
            .flatten()
        {
            let link = fs::read_link(fd.path()).unwrap_or_default();
            let inode = link
                .to_str()
                .and_then(|l| l.strip_prefix("socket:["))
                .and_then(|l| l.strip_suffix(']'))
                .and_then(|i| i.parse().ok());
            if let Some(i) = inode.filter(|i| wanted.contains(i)) {
                owner.insert(i, pid);
            }
        }
    }
    socks
        .into_iter()
        .map(|(host, port, inode)| {
            let pid = owner.get(&inode).copied();
            let proc = |f: &str| pid.and_then(|p| fs::read(format!("/proc/{p}/{f}")).ok());
            Raw {
                host,
                port,
                pid,
                name: proc("comm").map(|b| String::from_utf8_lossy(&b).trim().to_string()),
                command: proc("cmdline").map(|b| {
                    String::from_utf8_lossy(&b)
                        .replace('\0', " ")
                        .trim()
                        .to_string()
                }),
                cwd: pid.and_then(|p| fs::read_link(format!("/proc/{p}/cwd")).ok()),
            }
        })
        .collect()
}

/// Windows: `netstat -ano` for listeners, then names and command lines from
/// one CIM query (Windows gives no working folder; Orca's fallback).
#[cfg(windows)]
async fn list() -> Result<Vec<Raw>, Fail> {
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    let out = run(&format!(r"{root}\System32\netstat.exe"), &["-ano"]).await?;
    let mut raws = super::parse_netstat_ano(&out);
    let pids = pid_list(&raws);
    if pids.is_empty() {
        return Ok(raws);
    }
    // Only digits and commas from `pid_list` go into the script.
    let filter = pids
        .split(',')
        .map(|p| format!("ProcessId={p}"))
        .collect::<Vec<_>>()
        .join(" OR ");
    let script = format!(
        "Get-CimInstance Win32_Process -Filter '{filter}' | ForEach-Object {{ \"$($_.ProcessId)`t$($_.Name)`t$($_.CommandLine)\" }}"
    );
    let ps = format!(r"{root}\System32\WindowsPowerShell\v1.0\powershell.exe");
    let info = run(&ps, &["-NoProfile", "-NonInteractive", "-Command", &script])
        .await
        .map(|o| super::parse_cim(&o))
        .unwrap_or_default();
    for r in &mut raws {
        if let Some((name, cmd)) = r.pid.and_then(|p| info.get(&p)) {
            r.name = Some(name.clone());
            r.command = Some(cmd.clone()).filter(|c| !c.is_empty());
        }
    }
    Ok(raws)
}

/// Other systems: no scanner.
#[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
async fn list() -> Result<Vec<Raw>, Fail> {
    Err(Fail::Failed)
}
