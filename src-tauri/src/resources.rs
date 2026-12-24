//! What the app, each chat and each terminal use of this computer (Phase 4 §6.9.5, Orca's
//! `main/memory/`): every process with its parent, memory and processor time (macOS `ps`, Linux
//! `/proc`, Windows one CIM query), gathered into trees. Read-only: never a command line, a
//! folder or a process's memory. Chats on hosts run elsewhere and aren't measured.
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

use crate::adapters::pty::PtyService;
use crate::commands::{ApiError, AppState};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::State;
use uuid::Uuid;

/// Samples closer than this share the older one, or the processor share would jump about.
const MIN_BETWEEN: Duration = Duration::from_millis(500);
/// How long a tool may take to list the processes.
#[cfg_attr(target_os = "linux", allow(dead_code))] // Linux reads /proc instead of running tools.
const TIMEOUT: Duration = Duration::from_secs(5);

/// One process.
#[derive(Debug, Clone, Default, PartialEq)]
struct Proc {
    pid: u32,
    parent: u32,
    /// Bytes in memory.
    memory: u64,
    /// Processor time used so far, in ms.
    busy: u64,
    /// When it started, in any unit; 0 when unknown.
    started: u64,
    /// Works for a web view outside the app's own tree (macOS).
    web: bool,
}

/// What a tree of processes uses.
#[derive(Debug, Clone, Default, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Load {
    /// Percent of one core; above 100 when it keeps several busy.
    pub cpu: f32,
    /// Bytes.
    #[specta(type = f64)]
    pub memory: u64,
    pub programs: u32,
}

/// A chat's agent.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ChatLoad {
    pub session_id: Uuid,
    /// Minutes with nothing to do; none while it works or waits for an answer.
    pub idle: Option<u32>,
    pub load: Load,
}

/// A terminal, by the id its view knows it by.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TerminalLoad {
    pub id: String,
    /// The name of the folder it was opened in.
    pub folder: String,
    pub load: Load,
}

/// Everything Nexum runs on this computer.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Resources {
    pub app: Load,
    pub chats: Vec<ChatLoad>,
    pub terminals: Vec<TerminalLoad>,
}

/// The processor times a share is counted from: (process, start) -> ms.
struct Before {
    at: Instant,
    busy: HashMap<(u32, u64), u64>,
}

/// The last sample.
static BEFORE: Mutex<Option<Before>> = Mutex::new(None);

/// Every process, once.
struct Table {
    procs: HashMap<u32, Proc>,
    children: HashMap<u32, Vec<u32>>,
    /// Percent of one core, of those that used any since the last sample.
    cpu: HashMap<u32, f32>,
}

impl Table {
    /// Files `procs` by pid and parent; the shares come from what they used since `before`.
    fn new(procs: Vec<Proc>, before: Option<&Before>, now: Instant) -> Self {
        let mut cpu = HashMap::new();
        if let Some(b) = before {
            let gone = now.duration_since(b.at).as_millis().max(1) as f32;
            for p in &procs {
                // A pid that starts again, or a counter that went back, has no share yet.
                let then = b.busy.get(&(p.pid, p.started)).copied();
                if let Some(used) = then.and_then(|t| p.busy.checked_sub(t)) {
                    cpu.insert(p.pid, used as f32 * 100.0 / gone);
                }
            }
        }
        let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
        for p in &procs {
            children.entry(p.parent).or_default().push(p.pid);
        }
        let procs = procs.into_iter().map(|p| (p.pid, p)).collect();
        Self {
            procs,
            children,
            cpu,
        }
    }

    /// What the trees under `roots` use, without what `taken` holds, which then holds them too.
    fn load(&self, roots: Vec<u32>, taken: &mut HashSet<u32>) -> Load {
        let mut all = Load::default();
        let mut next = roots;
        while let Some(pid) = next.pop() {
            let Some(p) = self.procs.get(&pid) else {
                continue;
            };
            if !taken.insert(pid) {
                continue;
            }
            all.cpu += self.cpu.get(&p.pid).copied().unwrap_or(0.0);
            all.memory += real_memory(p);
            all.programs += 1;
            let kids = self.children.get(&p.pid).into_iter().flatten();
            // Older than its parent: it had another one, whose pid was used again (Windows).
            next.extend(kids.filter(|k| self.procs[k].started >= p.started));
        }
        all
    }
}

/// Lists what runs. An agent or terminal counts for itself, and the rest of the tree for the app.
#[tauri::command]
pub async fn resources_read(
    state: State<'_, AppState>,
    pty: State<'_, PtyService>,
) -> Result<Resources, ApiError> {
    let procs = list()
        .await
        .ok_or_else(|| ApiError::new("resources.failed", "could not list the processes"))?;
    let now = Instant::now();
    let table = {
        let mut before = BEFORE.lock().unwrap();
        let table = Table::new(procs, before.as_ref(), now);
        if before
            .as_ref()
            .is_none_or(|b| now.duration_since(b.at) >= MIN_BETWEEN)
        {
            let busy = table.procs.values();
            *before = Some(Before {
                at: now,
                busy: busy.map(|p| ((p.pid, p.started), p.busy)).collect(),
            });
        }
        table
    };
    let agents = state.ready()?.sessions.agents();
    Ok(gather(&table, std::process::id(), agents, pty.programs()))
}

/// Shares `table` out: `agents` are (chat, pid, minutes idle), `terminals` (id, pid, folder).
fn gather(
    table: &Table,
    app: u32,
    agents: Vec<(Uuid, u32, Option<u32>)>,
    terminals: Vec<(String, u32, String)>,
) -> Resources {
    let mut taken = HashSet::new();
    let chats = agents
        .into_iter()
        .map(|(session_id, pid, idle)| ChatLoad {
            session_id,
            idle,
            load: table.load(vec![pid], &mut taken),
        })
        .filter(|c| c.load.programs > 0)
        .collect();
    let terminals = terminals
        .into_iter()
        .map(|(id, pid, folder)| TerminalLoad {
            id,
            folder,
            load: table.load(vec![pid], &mut taken),
        })
        .filter(|t| t.load.programs > 0)
        .collect();
    let web = table.procs.values().filter(|p| p.web).map(|p| p.pid);
    let roots = web.chain([app]).collect();
    Resources {
        app: table.load(roots, &mut taken),
        chats,
        terminals,
    }
}

/// `ps -o pid=,ppid=,rss=,time=,comm=`: kilobytes, `minutes:seconds.hundredths`, the program.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn parse_ps(out: &str) -> Vec<(Proc, &str)> {
    out.lines()
        .filter_map(|line| {
            let mut rest = line;
            let mut word = || {
                let (word, after) = rest.trim_start().split_once(' ')?;
                rest = after;
                Some(word)
            };
            let (pid, parent) = (word()?.parse().ok()?, word()?.parse().ok()?);
            let memory = word()?.parse::<u64>().ok()? * 1024;
            let mut secs = 0.0;
            for part in word()?.split(':') {
                secs = secs * 60.0 + part.parse::<f64>().ok()?;
            }
            let p = Proc {
                pid,
                parent,
                memory,
                busy: (secs * 1000.0).round() as u64,
                ..Proc::default()
            };
            Some((p, rest.trim()))
        })
        .collect()
}

/// `/proc/<pid>/stat` with the `VmRSS` line of `/proc/<pid>/status`.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn parse_proc(stat: &str, status: &str) -> Option<Proc> {
    let pid = stat.split(' ').next()?.parse().ok()?;
    // The name is in brackets and may hold spaces and brackets itself.
    let f: Vec<&str> = stat.rsplit_once(") ")?.1.split(' ').collect();
    let number = |i: usize| f.get(i)?.parse::<u64>().ok();
    let rss = status.lines().find_map(|l| l.strip_prefix("VmRSS:"));
    let kb = rss.and_then(|l| l.trim().strip_suffix("kB")?.trim().parse::<u64>().ok());
    Some(Proc {
        pid,
        parent: number(1)? as u32,
        memory: kb.unwrap_or(0) * 1024,
        // In hundredths of a second, on every Linux.
        busy: (number(11)? + number(12)?) * 10,
        started: number(19)?,
        web: false,
    })
}

/// The CIM query's lines: pid, parent, bytes, kernel and user time in 100 ns, start.
#[cfg_attr(not(windows), allow(dead_code))]
fn parse_cim(out: &str) -> Vec<Proc> {
    out.lines()
        .filter_map(|line| {
            let f: Vec<u64> = line
                .trim()
                .split('\t')
                .map(|n| n.parse().ok())
                .collect::<Option<_>>()?;
            let [pid, parent, memory, kernel, user, started] = f[..] else {
                return None;
            };
            Some(Proc {
                pid: pid as u32,
                parent: parent as u32,
                memory,
                busy: (kernel + user) / 10_000,
                started,
                web: false,
            })
        })
        .collect()
}

/// A tool's output; none when it fails or takes too long.
#[cfg(any(target_os = "macos", windows))]
async fn run(program: &str, args: &[&str]) -> Option<String> {
    let mut cmd = tokio::process::Command::new(program);
    cmd.args(args).env("LC_ALL", "C");
    let out = crate::process::output_within(cmd, None, TIMEOUT)
        .await
        .ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// macOS: `ps`. A web view's helpers are started by the system, so they are told by whom they
/// work for.
#[cfg(target_os = "macos")]
async fn list() -> Option<Vec<Proc>> {
    let out = run("/bin/ps", &["-axo", "pid=,ppid=,rss=,time=,comm="]).await?;
    let me = works_for(std::process::id());
    let all = parse_ps(&out).into_iter().map(|(mut p, name)| {
        p.web = p.parent == 1
            && name.contains("/com.apple.WebKit.")
            && me.is_some()
            && works_for(p.pid) == me;
        p
    });
    Some(all.collect())
}

/// The app the system holds responsible for `pid` (what Activity Monitor groups by).
// shortcut: a call without a public header, looked up by name so a macOS without it only leaves
// the web view out; use a public one if Apple adds it.
#[cfg(target_os = "macos")]
fn works_for(pid: u32) -> Option<libc::pid_t> {
    type Ask = unsafe extern "C" fn(libc::pid_t) -> libc::pid_t;
    let name = c"responsibility_get_pid_responsible_for_pid";
    // SAFETY: the name is a C string; when found, it is this function, which only reads.
    let found = unsafe {
        let ask = libc::dlsym(libc::RTLD_DEFAULT, name.as_ptr());
        if ask.is_null() {
            return None;
        }
        std::mem::transmute::<*mut libc::c_void, Ask>(ask)(pid as libc::pid_t)
    };
    (found > 0).then_some(found)
}

/// The figure Activity Monitor shows: without the pages it shares with others, which would count
/// once per process.
#[cfg(target_os = "macos")]
fn real_memory(p: &Proc) -> u64 {
    // SAFETY: the buffer is the struct this flavor fills, and all its fields are plain numbers.
    unsafe {
        let mut info: libc::rusage_info_v2 = std::mem::zeroed();
        let to = (&raw mut info).cast();
        match libc::proc_pid_rusage(p.pid as i32, libc::RUSAGE_INFO_V2, to) {
            0 => info.ri_phys_footprint,
            _ => p.memory,
        }
    }
}

/// What the list says.
#[cfg(not(target_os = "macos"))]
fn real_memory(p: &Proc) -> u64 {
    p.memory
}

/// Linux: `/proc`.
#[cfg(target_os = "linux")]
async fn list() -> Option<Vec<Proc>> {
    tokio::task::spawn_blocking(|| {
        let all = std::fs::read_dir("/proc").ok()?.flatten().filter_map(|e| {
            e.file_name().to_str()?.parse::<u32>().ok()?;
            let read = |f| std::fs::read(e.path().join(f)).ok();
            let (stat, status) = (read("stat")?, read("status")?);
            parse_proc(
                &String::from_utf8_lossy(&stat),
                &String::from_utf8_lossy(&status),
            )
        });
        Some(all.collect())
    })
    .await
    .ok()?
}

/// Windows: one CIM query (Orca's).
#[cfg(windows)]
async fn list() -> Option<Vec<Proc>> {
    const SCRIPT: &str = "$ErrorActionPreference='Stop'; Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,WorkingSetSize,KernelModeTime,UserModeTime,CreationDate | ForEach-Object { try { [string]::Join([char]9, @($_.ProcessId, $_.ParentProcessId, $_.WorkingSetSize, [string]$_.KernelModeTime, [string]$_.UserModeTime, $_.CreationDate.ToUniversalTime().Ticks)) } catch {} }";
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    let shell = format!(r"{root}\System32\WindowsPowerShell\v1.0\powershell.exe");
    let args = ["-NoProfile", "-NonInteractive", "-Command", SCRIPT];
    Some(parse_cim(&run(&shell, &args).await?)).filter(|all| !all.is_empty())
}

#[cfg(test)]
mod tests {
    //! Shares made-up processes out, reads each system's list, and measures this very test.
    use super::*;

    /// A process that no system knows, so its memory is what is said here.
    fn proc(pid: u32, parent: u32, memory: u64, busy: u64) -> Proc {
        Proc {
            pid: pid + 900_000_000,
            parent: parent + 900_000_000,
            memory,
            busy,
            ..Proc::default()
        }
    }

    /// The pid `proc` gives.
    fn id(pid: u32) -> u32 {
        pid + 900_000_000
    }

    #[test]
    fn each_program_counts_once_for_the_nearest_thing_the_user_knows() {
        let start = Instant::now();
        let before = Before {
            at: start,
            busy: [((id(2), 0), 100), ((id(3), 0), 0)].into(),
        };
        let mut web = proc(9, 1, 50, 0);
        web.web = true;
        let procs = vec![
            proc(1, 0, 1000, 0),
            proc(5, 1, 10, 0), // the app
            proc(2, 5, 20, 600),
            proc(3, 2, 30, 1000),
            proc(4, 5, 40, 0),
            proc(6, 5, 5, 0), // git
            web,
        ];
        let table = Table::new(procs, Some(&before), start + Duration::from_secs(2));
        let chat = Uuid::now_v7();
        let r = gather(
            &table,
            id(5),
            vec![(chat, id(2), Some(3)), (Uuid::now_v7(), id(77), None)],
            vec![("t".into(), id(4), "demo".into())],
        );
        assert_eq!(r.chats.len(), 1, "an agent that ended is not listed");
        assert_eq!(r.chats[0].session_id, chat);
        assert_eq!(r.chats[0].idle, Some(3));
        assert_eq!(
            r.chats[0].load,
            Load {
                cpu: 75.0,
                memory: 50,
                programs: 2
            }
        );
        assert_eq!(r.terminals[0].load.memory, 40);
        assert_eq!(r.app.memory, 65);
        assert_eq!(r.app.programs, 3);
    }

    #[test]
    fn a_program_older_than_its_parent_is_not_its_child() {
        let mut parent = proc(2, 1, 1, 0);
        parent.started = 50;
        let (mut old, mut new) = (proc(3, 2, 1, 0), proc(4, 2, 1, 0));
        (old.started, new.started) = (10, 60);
        let table = Table::new(vec![parent, old, new], None, Instant::now());
        assert_eq!(table.load(vec![id(2)], &mut HashSet::new()).programs, 2);
    }

    #[test]
    fn each_systems_list_is_read() {
        let ps = "  501     1   2048  12:03.45 /A b/com.apple.WebKit.GPU\nnonsense\n";
        let rows = parse_ps(ps);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].1, "/A b/com.apple.WebKit.GPU");
        let p = &rows[0].0;
        assert_eq!(
            (p.pid, p.parent, p.memory, p.busy),
            (501, 1, 2_097_152, 723_450)
        );

        let stat = "42 (a) b) S 7 42 42 0 -1 0 0 0 0 0 150 50 0 0 20 0 1 0 9000 0 0";
        let p = parse_proc(stat, "Name:\ta\nVmRSS:\t  300 kB\n").unwrap();
        assert_eq!(
            (p.pid, p.parent, p.memory, p.busy, p.started),
            (42, 7, 307_200, 2000, 9000)
        );

        let p = &parse_cim("8\t4\t4096\t20000\t10000\t638\r\n\r\n")[0];
        assert_eq!(
            (p.pid, p.parent, p.memory, p.busy, p.started),
            (8, 4, 4096, 3, 638)
        );
    }

    #[tokio::test]
    async fn this_computer_lists_this_test() {
        // PowerShell may need longer than TIMEOUT while hundreds of tests start programs.
        let start = Instant::now();
        let rows = loop {
            if let Some(rows) = list().await {
                break rows;
            }
            let waited = start.elapsed();
            assert!(waited < Duration::from_secs(60), "no list in {waited:?}");
            tokio::time::sleep(Duration::from_millis(500)).await;
        };
        let table = Table::new(rows, None, Instant::now());
        let all = table.load(vec![std::process::id()], &mut HashSet::new());
        assert!(all.programs >= 1 && all.memory > 1_000_000, "{all:?}");
    }
}
