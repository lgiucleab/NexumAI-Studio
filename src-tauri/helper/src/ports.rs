//! The listening TCP ports of the computer this runs on, with what is known of each one's process:
//! macOS `lsof` + `ps`, Linux `/proc`, Windows `netstat -ano` + a CIM process query. Binaries by
//! absolute path, fixed arguments, no shell; 4 s per command. And the way to one of them, for a
//! port the app forwards (Phase 4 §6.8.7).
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::net::{Ipv4Addr, Ipv6Addr};
use std::path::PathBuf;
use std::time::Duration;

/// Orca's per-command timeout.
#[cfg_attr(target_os = "linux", allow(dead_code))] // Linux reads /proc instead of running tools.
const TIMEOUT: Duration = Duration::from_secs(4);
/// Output larger than this is refused (Orca's Windows cap).
#[cfg_attr(target_os = "linux", allow(dead_code))] // Linux reads /proc instead of running tools.
const MAX_OUTPUT: usize = 8 * 1024 * 1024;

/// Why a scan could not run.
#[cfg_attr(target_os = "linux", allow(dead_code))] // Linux reads /proc instead of running tools.
#[derive(Debug, PartialEq)]
pub enum Fail {
    Timeout,
    Failed,
}

/// One listening socket as the OS reports it, with what is known of its process.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Raw {
    pub host: String,
    pub port: u16,
    pub pid: Option<u32>,
    pub name: Option<String>,
    pub cwd: Option<PathBuf>,
    pub command: Option<String>,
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
pub async fn list() -> Result<Vec<Raw>, Fail> {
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
    let mut raws = parse_lsof_listen(&out);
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
    .map(|o| parse_lsof_cwd(&o))
    .unwrap_or_default();
    let cmd = run("/bin/ps", &["-p", &pids, "-o", "pid=", "-o", "command="])
        .await
        .map(|o| parse_ps(&o))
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
pub async fn list() -> Result<Vec<Raw>, Fail> {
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
            socks.extend(parse_proc_net(&text));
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
pub async fn list() -> Result<Vec<Raw>, Fail> {
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    let out = run(&format!(r"{root}\System32\netstat.exe"), &["-ano"]).await?;
    let mut raws = parse_netstat_ano(&out);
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
        .map(|o| parse_cim(&o))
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
pub async fn list() -> Result<Vec<Raw>, Fail> {
    Err(Fail::Failed)
}

/// Joins stdin and stdout to `port` of this computer, until the other side is done.
#[cfg(unix)]
pub fn reach(port: u16) -> std::io::Result<()> {
    use std::io::{Read, Write};
    // Tries both of localhost's addresses: a program may listen on one only.
    let mut from = std::net::TcpStream::connect(("localhost", port))?;
    let mut to = from.try_clone()?;
    std::thread::spawn(move || {
        let _ = std::io::copy(&mut std::io::stdin().lock(), &mut to);
        let _ = to.shutdown(std::net::Shutdown::Write);
    });
    // Each piece at once: a page that streams must not wait for a full buffer.
    let mut out = std::io::stdout().lock();
    let mut piece = [0; 32 * 1024];
    loop {
        match from.read(&mut piece)? {
            0 => return Ok(()),
            n => {
                out.write_all(&piece[..n])?;
                out.flush()?;
            }
        }
    }
}
