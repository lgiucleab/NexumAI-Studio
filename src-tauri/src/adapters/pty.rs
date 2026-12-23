//! PTY service: runs a program (a shell, or a CLI in terminal mode) inside a
//! pseudo-terminal and streams its output. portable-pty uses ConPTY on
//! Windows and openpty on macOS/Linux, so the same code works on all three.
//! The service is independent of Tauri: output goes to a caller-provided sink,
//! which the Tauri layer turns into events and tests turn into channels.

use super::AdapterError;
use crate::background::Tag;
use crate::ssh::SshError;
use crate::ssh::helper::{Helper, Program};
use crate::ssh::place;
use nexum_helper::proto::Start;
use portable_pty::{Child, CommandBuilder, MasterPty, PtySize, native_pty_system};
use std::collections::HashMap;
use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock, mpsc};
use std::time::Duration;

/// Something a PTY produced.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PtyEvent {
    /// Raw bytes from the terminal (may split UTF-8 sequences; xterm.js handles that).
    Data(Vec<u8>),
    /// The program ended, with its exit code when known.
    Exit(Option<u32>),
    /// The last event this view gets: the terminal is going to another window (`hold`).
    Moved,
}

/// Receives the events of one PTY. Called from a background thread.
pub type PtySink = Box<dyn Fn(PtyEvent) + Send + Sync>;

/// Where a PTY's events go now.
struct Output {
    /// The sink it was opened with. It hears of the exit whoever shows the terminal by then:
    /// what has to happen after the program ends hangs on it.
    first: PtySink,
    /// Another window's view, once the terminal moved there.
    moved_to: Option<PtySink>,
    /// Events kept while the terminal is between two windows; None while a view shows it.
    held: Option<Vec<PtyEvent>>,
}

impl Output {
    /// Hands `e` to the view, or keeps it until there is one.
    fn send(&mut self, e: PtyEvent) {
        if let Some(held) = &mut self.held {
            held.push(e.clone());
        } else if let Some(view) = &self.moved_to {
            view(e.clone());
        } else {
            return (self.first)(e);
        }
        if matches!(e, PtyEvent::Exit(_)) {
            (self.first)(e);
        }
    }
}

/// Every PTY's output, by id. One stays after its exit only while held.
type Outputs = Arc<Mutex<HashMap<String, Arc<Mutex<Output>>>>>;

/// Called when a terminal is over.
type OnOver = Box<dyn Fn() + Send + Sync>;

/// Owns every open PTY, keyed by id.
#[derive(Default)]
pub struct PtyService {
    outputs: Outputs,
    // Shared with each PTY's waiter thread, which removes the entry on exit.
    ptys: Arc<Mutex<HashMap<String, PtyHandle>>>,
    /// What to call when a terminal of the background program is over ([`Self::when_over`]).
    over: Arc<Mutex<HashMap<String, OnOver>>>,
}

/// The parts of one PTY that later calls need. Dropping it closes the PTY.
struct PtyHandle {
    screen: Screen,
    /// The folder it was started in.
    cwd: std::path::PathBuf,
}

/// Where a PTY's program runs.
enum Screen {
    Here(Local),
    /// On a host: told what to do there, now or as soon as it started.
    There(tokio::sync::mpsc::UnboundedSender<Act>),
    /// In the background program on this computer: the same, and it goes on without the app.
    Kept(tokio::sync::mpsc::UnboundedSender<Act>, Kept),
}

/// What is known of a program that goes on without the app, once it started: its id in the
/// background program, and its process.
type Kept = Arc<OnceLock<(String, Option<i32>)>>;

/// A terminal an earlier run of the app left, as it is now.
#[derive(Debug, Clone, PartialEq, serde::Serialize, specta::Type)]
pub struct KeptTerminal {
    pub id: String,
    /// The tab that showed it, as the interface wrote it down.
    pub tab: String,
    /// What it shows.
    pub text: String,
    pub cols: u16,
    pub rows: u16,
    /// The computer restarted meanwhile: only the text is left, and nothing runs.
    pub lost: bool,
}

/// What the user does to a terminal on a host.
enum Act {
    Write(Vec<u8>),
    Resize(u16, u16),
    Kill,
}

/// A PTY on this computer.
struct Local {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    // Shared with the waiter thread. A cloned killer handle is not used
    // because killing through it fails on Windows ("The handle is invalid").
    child: SharedChild,
}

/// The child process, shared between the waiter thread and `kill`.
type SharedChild = Arc<Mutex<Box<dyn Child + Send + Sync>>>;

/// Turns any displayable error into an adapter error.
fn pty_err(e: impl std::fmt::Display) -> AdapterError {
    AdapterError::Spawn(format!("pty: {e}"))
}

/// No PTY has this id (any more).
fn gone(id: &str) -> AdapterError {
    AdapterError::Protocol(format!("no PTY {id}"))
}

/// Takes a PTY whose program is over off the lists and tells its view.
fn end(
    ptys: &Mutex<HashMap<String, PtyHandle>>,
    outputs: &Outputs,
    output: &Mutex<Output>,
    id: &str,
    code: Option<u32>,
) {
    ptys.lock().unwrap().remove(id);
    // The map first, as `attach` does, so the two can't wait for each other.
    let mut all = outputs.lock().unwrap();
    let mut out = output.lock().unwrap();
    if out.held.is_none() {
        all.remove(id);
    }
    drop(all);
    out.send(PtyEvent::Exit(code));
}

/// How long a terminal on a host waits for its program's end after a kill; without a connection
/// it would wait for good.
const LAST_WORDS: Duration = Duration::from_secs(2);

/// Joins a terminal program on a host to its view until it is over; its exit code. One that is
/// `kept` ends only when the user says so, not when the app lets go of it.
async fn follow(
    mut p: Program,
    kept: bool,
    acts: &mut tokio::sync::mpsc::UnboundedReceiver<Act>,
    output: &Mutex<Output>,
) -> Option<i32> {
    let mut end_by = None;
    loop {
        let late = async {
            match end_by {
                Some(at) => tokio::time::sleep_until(at).await,
                None => std::future::pending().await,
            }
        };
        tokio::select! {
            piece = p.out.read() => match piece {
                Some(bytes) => output.lock().unwrap().send(PtyEvent::Data(bytes)),
                None => return p.control.wait().await,
            },
            act = acts.recv(), if end_by.is_none() => match act {
                Some(Act::Write(bytes)) => p.control.write(&bytes),
                Some(Act::Resize(cols, rows)) => p.control.resize(cols, rows),
                None if kept => return None,
                Some(Act::Kill) | None => {
                    p.control.kill();
                    end_by = Some(tokio::time::Instant::now() + LAST_WORDS);
                }
            },
            () = late => return None,
        }
    }
}

impl PtyService {
    /// Starts `program` in a new PTY of `cols`×`rows` and returns its id.
    #[allow(clippy::too_many_arguments)]
    pub fn open(
        &self,
        program: &Path,
        args: &[OsString],
        cwd: &Path,
        env: &[(OsString, OsString)],
        cols: u16,
        rows: u16,
        sink: PtySink,
    ) -> Result<String, AdapterError> {
        if let Some(at) = place::split(cwd) {
            return Ok(self.open_there(at, program, args, cwd, env, (cols, rows), sink));
        }
        let pair = native_pty_system()
            .openpty(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(pty_err)?;
        let mut cmd = CommandBuilder::new(program);
        cmd.args(args);
        cmd.cwd(cwd);
        for (k, v) in env {
            cmd.env(k, v);
        }
        let child: SharedChild =
            Arc::new(Mutex::new(pair.slave.spawn_command(cmd).map_err(pty_err)?));
        // On Unix, closing the last slave handle hangs up the terminal, and
        // macOS then discards output the reader has not read yet. So our copy
        // stays open until the child has exited and the reader had a moment
        // to drain; closing it then gives the reader its end-of-file.
        // Windows (ConPTY) does not need this.
        let slave = if cfg!(windows) {
            drop(pair.slave);
            None
        } else {
            Some(pair.slave)
        };
        let mut reader = pair.master.try_clone_reader().map_err(pty_err)?;
        let writer = pair.master.take_writer().map_err(pty_err)?;
        let id = uuid::Uuid::now_v7().to_string();
        self.ptys.lock().unwrap().insert(
            id.clone(),
            PtyHandle {
                screen: Screen::Here(Local {
                    master: pair.master,
                    writer,
                    child: child.clone(),
                }),
                cwd: cwd.into(),
            },
        );
        let output = self.show(&id, sink);

        // Waiter: learns the exit code. On Windows, ConPTY keeps the reader
        // open until the pseudo-console itself is closed, so after the child
        // exits we give the reader a moment to drain and then drop the handle.
        let (code_tx, code_rx) = mpsc::channel();
        let (ptys, waiter_id) = (self.ptys.clone(), id.clone());
        std::thread::spawn(move || {
            // Poll instead of a blocking wait so `kill` can lock the child meanwhile.
            let code = loop {
                match child.lock().unwrap().try_wait() {
                    Ok(Some(status)) => break Some(status.exit_code()),
                    Ok(None) => {}
                    Err(_) => break None,
                }
                std::thread::sleep(Duration::from_millis(50));
            };
            let _ = code_tx.send(code);
            if let Some(slave) = slave {
                std::thread::sleep(Duration::from_millis(100));
                drop(slave);
            }
            if cfg!(windows) {
                std::thread::sleep(Duration::from_millis(250));
                ptys.lock().unwrap().remove(&waiter_id);
            }
        });

        // Reader: forwards output until end-of-file, then reports the exit.
        let (ptys, outputs, reader_id) = (self.ptys.clone(), self.outputs.clone(), id.clone());
        std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => output
                        .lock()
                        .unwrap()
                        .send(PtyEvent::Data(buf[..n].to_vec())),
                }
            }
            let code = code_rx.recv_timeout(Duration::from_secs(5)).ok().flatten();
            end(&ptys, &outputs, &output, &reader_id, code);
        });
        Ok(id)
    }

    /// Keeps where the events of `id` go: to `sink` first.
    fn show(&self, id: &str, sink: PtySink) -> Arc<Mutex<Output>> {
        let output = Arc::new(Mutex::new(Output {
            first: sink,
            moved_to: None,
            held: None,
        }));
        let mut all = self.outputs.lock().unwrap();
        all.insert(id.into(), output.clone());
        output
    }

    /// [`Self::open`] on a host. A failed start is told in the terminal itself.
    #[allow(clippy::too_many_arguments)]
    fn open_there(
        &self,
        (host, there): (uuid::Uuid, String),
        program: &Path,
        args: &[OsString],
        cwd: &Path,
        env: &[(OsString, OsString)],
        size: (u16, u16),
        sink: PtySink,
    ) -> String {
        let id = uuid::Uuid::now_v7().to_string();
        let (to, mut acts) = tokio::sync::mpsc::unbounded_channel();
        let handle = PtyHandle {
            screen: Screen::There(to),
            cwd: cwd.into(),
        };
        self.ptys.lock().unwrap().insert(id.clone(), handle);
        let output = self.show(&id, sink);
        let (ptys, outputs, its) = (self.ptys.clone(), self.outputs.clone(), id.clone());
        let (program, args, env) = (program.to_path_buf(), args.to_vec(), env.to_vec());
        tauri::async_runtime::spawn(async move {
            let args = args.iter().map(AsRef::as_ref);
            let vars = env.iter().map(|(k, v)| (k.as_ref(), Some(v.as_ref())));
            let program = program.as_os_str();
            let code = match place::start(host, program, args, vars, &there, Some(size)).await {
                Ok(p) => follow(p, false, &mut acts, &output).await,
                Err(e) => {
                    let said = format!("{e}\r\n").into_bytes();
                    output.lock().unwrap().send(PtyEvent::Data(said));
                    None
                }
            };
            let code = code.map(|c| c as u32);
            end(&ptys, &outputs, &output, &its, code);
        });
        id
    }

    /// [`Self::open`] in the background program or on a host, where it goes on without the app. `tab` is what
    /// the interface wants to know when it comes back ([`Self::kept`]).
    #[allow(clippy::too_many_arguments)]
    pub fn open_kept(
        &self,
        helper: Arc<Helper>,
        tab: String,
        program: &Path,
        args: &[OsString],
        cwd: &Path,
        env: &[(OsString, OsString)],
        cols: u16,
        rows: u16,
        sink: PtySink,
    ) -> String {
        let text = |s: &std::ffi::OsStr| s.to_string_lossy().into_owned();
        let tag = Tag {
            cwd: cwd.into(),
            tab,
        };
        let tag = serde_json::to_string(&tag).ok();
        let start = match place::split(cwd) {
            Some((host, there)) => {
                let args = args.iter().map(AsRef::as_ref);
                let vars = env.iter().map(|(k, v)| (k.as_ref(), Some(v.as_ref())));
                let size = Some((cols, rows));
                Start {
                    tag,
                    ..place::asks(host, program.as_os_str(), args, vars, &there, size)
                }
            }
            None => {
                // The background program may be older than this app's variables: it gets them all.
                let own = std::env::vars_os().chain(env.iter().cloned());
                Start {
                    program: text(program.as_os_str()),
                    args: args.iter().map(|a| text(a)).collect(),
                    cwd: Some(text(cwd.as_os_str())),
                    env: own.map(|(k, v)| (text(&k), Some(text(&v)))).collect(),
                    terminal: Some((cols, rows)),
                    tag,
                }
            }
        };
        let kept = Kept::default();
        let (id, output, acts) = self.keep(cwd, kept.clone(), sink);
        self.go_on(id.clone(), output, acts, async move {
            let p = helper.start(start).await?;
            let _ = kept.set((p.control.id.clone(), p.control.pid));
            Ok(p)
        });
        id
    }

    /// Files a terminal of the background program: its new id, its output, what it is told.
    #[allow(clippy::type_complexity)]
    fn keep(
        &self,
        cwd: &Path,
        kept: Kept,
        sink: PtySink,
    ) -> (
        String,
        Arc<Mutex<Output>>,
        tokio::sync::mpsc::UnboundedReceiver<Act>,
    ) {
        let id = uuid::Uuid::now_v7().to_string();
        let (to, acts) = tokio::sync::mpsc::unbounded_channel();
        let handle = PtyHandle {
            screen: Screen::Kept(to, kept),
            cwd: cwd.into(),
        };
        self.ptys.lock().unwrap().insert(id.clone(), handle);
        let output = self.show(&id, sink);
        (id, output, acts)
    }

    /// Joins the terminal `id` to the program that `starting` gives, until that is over. A
    /// failed start is told in the terminal itself.
    fn go_on(
        &self,
        id: String,
        output: Arc<Mutex<Output>>,
        mut acts: tokio::sync::mpsc::UnboundedReceiver<Act>,
        starting: impl Future<Output = Result<Program, SshError>> + Send + 'static,
    ) {
        let (ptys, outputs) = (self.ptys.clone(), self.outputs.clone());
        let over = self.over.clone();
        tauri::async_runtime::spawn(async move {
            let code = match starting.await {
                Ok(p) => follow(p, true, &mut acts, &output).await,
                Err(e) => {
                    let said = format!("{e}\r\n").into_bytes();
                    output.lock().unwrap().send(PtyEvent::Data(said));
                    None
                }
            };
            end(&ptys, &outputs, &output, &id, code.map(|c| c as u32));
            // After `end`: `when_over` looks for the terminal there.
            let hook = over.lock().unwrap().remove(&id);
            if let Some(hook) = hook {
                hook();
            }
        });
    }

    /// How many terminals are open, and the ids of those that go on without the app.
    pub fn open_now(&self) -> (usize, Vec<String>) {
        let ptys = self.ptys.lock().unwrap();
        let kept = ptys
            .iter()
            .filter(|(_, p)| matches!(p.screen, Screen::Kept(..)))
            .map(|(id, _)| id.clone());
        (ptys.len(), kept.collect())
    }

    /// Calls `hook` when the terminal `id` of the background program is over.
    pub fn when_over(&self, id: &str, hook: OnOver) {
        let mut over = self.over.lock().unwrap();
        if self.ptys.lock().unwrap().contains_key(id) {
            over.insert(id.into(), hook);
        } else {
            drop(over);
            hook();
        }
    }

    /// The terminals that went on without the app. What each prints from now on waits for
    /// [`Self::attach`].
    pub async fn kept(&self, helper: &Arc<Helper>) -> Result<Vec<KeptTerminal>, SshError> {
        let mut all = vec![];
        for it in helper.ours().await? {
            let tag = it.tag.as_deref().map(serde_json::from_str::<Tag>);
            let Some(Ok(tag)) = tag else {
                continue;
            };
            // The interface started over: its views of it are gone.
            self.ptys.lock().unwrap().retain(
                |_, p| !matches!(&p.screen, Screen::Kept(_, k) if k.get().is_some_and(|k| k.0 == it.id)),
            );
            let Ok(back) = helper.rejoin(&it).await else {
                continue; // It went this very moment.
            };
            let Some((cols, rows)) = back.terminal else {
                continue;
            };
            let kept = Kept::new(OnceLock::from((it.id.clone(), it.pid)));
            let (id, output, acts) = self.keep(&tag.cwd, kept, Box::new(|_| {}));
            // A character that is not whole yet waits for its rest.
            let whole = match std::str::from_utf8(&back.screen) {
                Ok(text) => text.len(),
                Err(e) => e.valid_up_to(),
            };
            let (text, rest) = back.screen.split_at(whole);
            output.lock().unwrap().held = Some(match rest {
                [] => vec![],
                rest => vec![PtyEvent::Data(rest.into())],
            });
            self.go_on(id.clone(), output, acts, async { Ok(back.program) });
            all.push(KeptTerminal {
                id,
                tab: tag.tab,
                text: String::from_utf8_lossy(text).into_owned(),
                cols,
                rows,
                lost: it.lost,
            });
        }
        Ok(all)
    }

    /// Stops the view that shows `id`, which gets `Moved` last, and keeps what the program
    /// writes from now on for the next one (`attach`).
    pub fn hold(&self, id: &str) -> Result<(), AdapterError> {
        let all = self.outputs.lock().unwrap();
        let mut out = all.get(id).ok_or_else(|| gone(id))?.lock().unwrap();
        if out.held.is_none() {
            out.moved_to.as_ref().unwrap_or(&out.first)(PtyEvent::Moved);
            out.held = Some(Vec::new());
        }
        Ok(())
    }

    /// Shows `id` in another view, which first gets what was kept since `hold`.
    pub fn attach(&self, id: &str, sink: PtySink) -> Result<(), AdapterError> {
        let mut all = self.outputs.lock().unwrap();
        let output = all.get(id).cloned().ok_or_else(|| gone(id))?;
        let mut out = output.lock().unwrap();
        for e in out.held.take().unwrap_or_default() {
            // It ended while between two windows: nothing more will come.
            if matches!(e, PtyEvent::Exit(_)) {
                all.remove(id);
            }
            sink(e);
        }
        out.moved_to = Some(sink);
        Ok(())
    }

    /// Whether a program is open that was started in `dir` or below it.
    pub fn any_in(&self, dir: &Path) -> bool {
        let ptys = self.ptys.lock().unwrap();
        ptys.values().any(|p| p.cwd.starts_with(dir))
    }

    /// Each program on this computer: its terminal's id, its process, its folder's name.
    pub fn programs(&self) -> Vec<(String, u32, String)> {
        let ptys = self.ptys.lock().unwrap();
        ptys.iter()
            .filter_map(|(id, p)| {
                let pid = match &p.screen {
                    Screen::Here(here) => here.child.lock().unwrap().process_id()?,
                    Screen::Kept(_, kept) => kept.get()?.1? as u32,
                    Screen::There(_) => return None,
                };
                let folder = p.cwd.file_name().unwrap_or_default();
                Some((id.clone(), pid, folder.to_string_lossy().into_owned()))
            })
            .collect()
    }

    /// Runs `f` on the PTY `id`, or fails if it does not exist (any more).
    fn with<T>(
        &self,
        id: &str,
        f: impl FnOnce(&mut PtyHandle) -> Result<T, AdapterError>,
    ) -> Result<T, AdapterError> {
        let mut ptys = self.ptys.lock().unwrap();
        let handle = ptys.get_mut(id).ok_or_else(|| gone(id))?;
        f(handle)
    }

    /// Sends keystrokes / bytes to the program.
    pub fn write(&self, id: &str, bytes: &[u8]) -> Result<(), AdapterError> {
        self.with(id, |h| match &mut h.screen {
            Screen::Here(h) => {
                h.writer.write_all(bytes)?;
                h.writer.flush()?;
                Ok(())
            }
            Screen::There(to) | Screen::Kept(to, _) => {
                to.send(Act::Write(bytes.into())).map_err(pty_err)
            }
        })
    }

    /// Changes the terminal size (the program gets SIGWINCH / a ConPTY resize).
    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), AdapterError> {
        self.with(id, |h| match &h.screen {
            Screen::Here(h) => {
                let size = PtySize {
                    rows,
                    cols,
                    pixel_width: 0,
                    pixel_height: 0,
                };
                h.master.resize(size).map_err(pty_err)
            }
            Screen::There(to) | Screen::Kept(to, _) => {
                to.send(Act::Resize(cols, rows)).map_err(pty_err)
            }
        })
    }

    /// Kills the program; the sink then receives `Exit`.
    pub fn kill(&self, id: &str) -> Result<(), AdapterError> {
        let handle = self
            .ptys
            .lock()
            .unwrap()
            .remove(id)
            .ok_or_else(|| gone(id))?;
        let handle = match handle.screen {
            Screen::Here(h) => h,
            Screen::There(to) | Screen::Kept(to, _) => {
                // Its program may have ended this very moment.
                let _ = to.send(Act::Kill);
                return Ok(());
            }
        };
        let mut child = handle.child.lock().unwrap();
        // First the hang-up a closed terminal window sends: a shell saves its history on it.
        #[cfg(unix)]
        if let Some(pid) = child.process_id() {
            signal(pid, "-HUP");
            let end = std::time::Instant::now() + HANG_UP_GRACE;
            while matches!(child.try_wait(), Ok(None)) && std::time::Instant::now() < end {
                std::thread::sleep(Duration::from_millis(5));
            }
        }
        // The PTY's program leads its own session and process group (setsid),
        // so killing the group also ends what it started, even a child that
        // ignores the terminal's hang-up. On Windows, closing the pseudo
        // console (dropping `handle`) ends the processes attached to it.
        #[cfg(unix)]
        if let Some(pid) = child.process_id() {
            signal(pid, "-KILL");
        }
        match child.kill() {
            Ok(()) => Ok(()),
            // Already exited on its own: nothing left to kill.
            Err(_) if matches!(child.try_wait(), Ok(Some(_))) => Ok(()),
            Err(e) => Err(e.into()),
        }
    }

    /// Kills every open PTY but those of the background program. Called when the app quits.
    pub fn kill_all(&self) {
        let ends = |(id, p): (&String, &PtyHandle)| {
            (!matches!(p.screen, Screen::Kept(..))).then(|| id.clone())
        };
        let ids: Vec<String> = self.ptys.lock().unwrap().iter().filter_map(ends).collect();
        // All at once, so the ones that need their time to end take it together.
        #[cfg(unix)]
        for handle in self.ptys.lock().unwrap().values() {
            if let Screen::Here(h) = &handle.screen
                && let Some(pid) = h.child.lock().unwrap().process_id()
            {
                signal(pid, "-HUP");
            }
        }
        for id in ids {
            // Best effort: a PTY that exited meanwhile is already gone.
            let _ = self.kill(&id);
        }
    }
}

/// How long a program gets to end by itself once its terminal closed.
#[cfg(unix)]
const HANG_UP_GRACE: Duration = Duration::from_millis(250);

/// Sends a signal to the process group `pid` leads.
// shortcut: runs `kill` instead of adding a libc dependency for killpg.
#[cfg(unix)]
fn signal(pid: u32, name: &str) {
    let _ = std::process::Command::new("kill")
        .args([name, "--", &format!("-{pid}")])
        .stderr(std::process::Stdio::null())
        .status();
}

/// Arguments that make `shell` run one command line and exit: `/C` for
/// cmd.exe, `-Command` for PowerShell, `-c` for every POSIX-style shell.
pub fn shell_args(shell: &Path, command: &str) -> Vec<OsString> {
    // Split on both separators: a Windows path must parse on any host (tests).
    let text = shell.to_string_lossy().to_lowercase();
    let name = text.rsplit(['/', '\\']).next().unwrap_or("");
    let name = name.strip_suffix(".exe").unwrap_or(name);
    let flags: &[&str] = match name {
        "cmd" => &["/C"],
        "powershell" | "pwsh" => &["-NoLogo", "-Command"],
        _ => &["-c"],
    };
    flags
        .iter()
        .map(OsString::from)
        .chain([command.into()])
        .collect()
}

/// Arguments that make `shell` run a saved command. cmd.exe cannot take a
/// quoted command line safely (the PTY quotes `"` as `\"`, which cmd does not
/// understand), so for cmd the command is written to a `.cmd` file in
/// `script_dir` and that file is run instead.
pub fn command_args(
    shell: &Path,
    command: &str,
    script_dir: &Path,
) -> std::io::Result<Vec<OsString>> {
    let text = shell.to_string_lossy().to_lowercase();
    let name = text.rsplit(['/', '\\']).next().unwrap_or("");
    if name.strip_suffix(".exe").unwrap_or(name) != "cmd" {
        return Ok(shell_args(shell, command));
    }
    // shortcut: one file per run, left in the temp folder; clean up if it ever matters.
    let file = script_dir.join(format!("nexum-{}.cmd", uuid::Uuid::now_v7()));
    std::fs::write(&file, format!("@echo off\r\n{command}\r\n"))?;
    Ok(vec!["/C".into(), file.into_os_string()])
}

#[cfg(test)]
mod tests {

    #[test]
    fn cmd_runs_commands_from_a_script_file() {
        let dir = tempfile::tempdir().unwrap();
        let cmd = r#"npm run x -- --name "a b""#;
        let args =
            command_args(Path::new("C:\\Windows\\System32\\cmd.exe"), cmd, dir.path()).unwrap();
        assert_eq!(args[0], "/C");
        let script = std::fs::read_to_string(Path::new(&args[1])).unwrap();
        assert!(script.contains(cmd), "{script}");
        // Other shells take the line as one argument.
        let sh = command_args(Path::new("/bin/zsh"), cmd, dir.path()).unwrap();
        assert_eq!(sh, shell_args(Path::new("/bin/zsh"), cmd));
    }

    #[test]
    fn shell_args_per_shell() {
        let text = |shell: &str| -> Vec<String> {
            shell_args(std::path::Path::new(shell), "echo 'a b'")
                .iter()
                .map(|a| a.to_string_lossy().into_owned())
                .collect()
        };
        assert_eq!(text("/bin/zsh"), ["-c", "echo 'a b'"]);
        assert_eq!(text("C:\\Windows\\System32\\cmd.exe"), ["/C", "echo 'a b'"]);
        assert_eq!(text("pwsh.exe"), ["-NoLogo", "-Command", "echo 'a b'"]);
        assert_eq!(text("powershell"), ["-NoLogo", "-Command", "echo 'a b'"]);
    }
    use super::*;
    use std::path::PathBuf;
    use std::sync::mpsc;
    use std::time::Duration;

    /// Opens `program args` and returns the service, id and event receiver.
    fn open(program: &str, args: &[&str]) -> (PtyService, String, mpsc::Receiver<PtyEvent>) {
        let svc = PtyService::default();
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let id = svc
            .open(
                &PathBuf::from(program),
                &args.iter().map(OsString::from).collect::<Vec<_>>(),
                &std::env::temp_dir(),
                &[],
                80,
                24,
                Box::new(move |e| {
                    let _ = tx.lock().unwrap().send(e);
                }),
            )
            .unwrap();
        (svc, id, rx)
    }

    /// Collects output until `Exit` or the timeout; returns (text, exited).
    /// Like xterm.js does in the app, it answers the cursor-position query
    /// (`ESC[6n`) that Windows ConPTY sends before it releases any output.
    fn drain(
        svc: &PtyService,
        id: &str,
        rx: &mpsc::Receiver<PtyEvent>,
        timeout: Duration,
    ) -> (String, bool) {
        let deadline = std::time::Instant::now() + timeout;
        let mut out = Vec::new();
        while let Some(left) = deadline.checked_duration_since(std::time::Instant::now()) {
            match rx.recv_timeout(left) {
                Ok(PtyEvent::Moved) => {}
                Ok(PtyEvent::Data(d)) => {
                    if d.windows(4).any(|w| w == b"\x1b[6n") {
                        let _ = svc.write(id, b"\x1b[1;1R");
                    }
                    out.extend(d)
                }
                Ok(PtyEvent::Exit(_)) => return (String::from_utf8_lossy(&out).into(), true),
                Err(_) => break,
            }
        }
        (String::from_utf8_lossy(&out).into(), false)
    }

    /// A program that prints "hi" and exits, on each OS.
    fn echo_hi() -> (&'static str, Vec<&'static str>) {
        if cfg!(windows) {
            ("cmd.exe", vec!["/c", "echo hi"])
        } else {
            ("/bin/echo", vec!["hi"])
        }
    }

    /// A program that runs for ~30 s, on each OS.
    fn long_running() -> (&'static str, Vec<&'static str>) {
        if cfg!(windows) {
            ("cmd.exe", vec!["/c", "ping -n 30 127.0.0.1"])
        } else {
            ("/bin/sleep", vec!["30"])
        }
    }

    #[test]
    fn pty_echo_round_trip() {
        let (prog, args) = echo_hi();
        let (svc, id, rx) = open(prog, &args);
        let (text, exited) = drain(&svc, &id, &rx, Duration::from_secs(10));
        assert!(text.contains("hi"), "output was {text:?}");
        assert!(exited);
    }

    #[test]
    fn pty_resize_ok() {
        let (prog, args) = long_running();
        let (svc, id, _rx) = open(prog, &args);
        svc.resize(&id, 120, 40).unwrap();
        assert!(svc.resize("missing", 10, 10).is_err());
        svc.kill(&id).unwrap();
    }

    #[test]
    fn pty_write_reaches_program() {
        // `cat` (or `more` on Windows) echoes what it reads.
        let (prog, args): (&str, Vec<&str>) = if cfg!(windows) {
            ("cmd.exe", vec!["/q", "/k", "echo ready"])
        } else {
            ("/bin/cat", vec![])
        };
        let (svc, id, rx) = open(prog, &args);
        // Let the program start (and answer ConPTY's startup query) before typing.
        let (mut text, _) = drain(&svc, &id, &rx, Duration::from_millis(1500));
        let typed: &[u8] = if cfg!(windows) {
            b"echo typed\r\n"
        } else {
            b"typed\n"
        };
        svc.write(&id, typed).unwrap();
        text += &drain(&svc, &id, &rx, Duration::from_millis(1500)).0;
        svc.kill(&id).unwrap();
        assert!(text.contains("typed"), "output was {text:?}");
    }

    #[test]
    fn pty_kill_ends_process() {
        let (prog, args) = long_running();
        let (svc, id, rx) = open(prog, &args);
        let start = std::time::Instant::now();
        svc.kill(&id).unwrap();
        let (_, exited) = drain(&svc, &id, &rx, Duration::from_secs(3));
        assert!(exited, "no Exit event within 3 s");
        assert!(start.elapsed() < Duration::from_secs(3));
        assert!(
            svc.write(&id, b"x").is_err(),
            "killed PTY should be forgotten"
        );
    }

    /// Stop on a saved command ends everything it started, even a child that
    /// ignores the hang-up the terminal sends when the shell dies.
    #[cfg(unix)]
    #[test]
    fn pty_kill_ends_the_whole_tree() {
        let (svc, id, rx) = open(
            "/bin/sh",
            &["-c", "trap '' HUP; sleep 30 & echo pid=$!; wait"],
        );
        let mut text = String::new();
        let pid = loop {
            let (more, exited) = drain(&svc, &id, &rx, Duration::from_millis(200));
            text += &more;
            assert!(!exited, "ended early: {text:?}");
            if let Some(pid) = text
                .split("pid=")
                .nth(1)
                .and_then(|r| r.split_whitespace().next())
                .and_then(|p| p.parse::<u32>().ok())
            {
                break pid;
            }
        };
        svc.kill(&id).unwrap();
        let _ = drain(&svc, &id, &rx, Duration::from_secs(3));
        std::thread::sleep(Duration::from_millis(300));
        let alive = std::process::Command::new("kill")
            .args(["-0", &pid.to_string()])
            .stderr(std::process::Stdio::null())
            .status()
            .unwrap()
            .success();
        assert!(!alive, "child {pid} survived the kill");
    }

    #[test]
    fn kill_all_ends_every_pty() {
        let (prog, args) = long_running();
        let (svc, id1, rx1) = open(prog, &args);
        let (tx2, rx2) = mpsc::channel();
        let tx2 = Mutex::new(tx2);
        let id2 = svc
            .open(
                &PathBuf::from(prog),
                &args.iter().map(OsString::from).collect::<Vec<_>>(),
                &std::env::temp_dir(),
                &[],
                80,
                24,
                Box::new(move |e| {
                    let _ = tx2.lock().unwrap().send(e);
                }),
            )
            .unwrap();
        svc.kill_all();
        assert!(
            drain(&svc, &id1, &rx1, Duration::from_secs(3)).1,
            "first PTY still running"
        );
        assert!(
            drain(&svc, &id2, &rx2, Duration::from_secs(3)).1,
            "second PTY still running"
        );
        assert!(svc.ptys.lock().unwrap().is_empty());
    }

    /// A terminal that moves to another window loses nothing, and its exit reaches both sinks.
    #[cfg(unix)]
    #[test]
    fn a_moved_terminal_goes_on_in_its_new_view() {
        let (svc, id, first) = open("/bin/sh", &["-c", "read a; echo one-$a; read b; exit 3"]);
        svc.hold(&id).unwrap();
        svc.write(&id, b"x\n").unwrap();
        std::thread::sleep(Duration::from_millis(300));
        // Everything up to the hand-over, `Moved` last, and nothing after it.
        assert_eq!(first.try_iter().last(), Some(PtyEvent::Moved));
        let (tx, second) = mpsc::channel();
        let tx = Mutex::new(tx);
        svc.attach(
            &id,
            Box::new(move |e| {
                let _ = tx.lock().unwrap().send(e);
            }),
        )
        .unwrap();
        svc.write(&id, b"y\n").unwrap();
        let (text, exited) = drain(&svc, &id, &second, Duration::from_secs(10));
        assert!(text.contains("one-x"), "{text}");
        assert!(exited);
        assert_eq!(
            first.recv_timeout(Duration::from_secs(5)),
            Ok(PtyEvent::Exit(Some(3)))
        );
        assert!(svc.attach(&id, Box::new(|_| {})).is_err());
    }

    /// One that ends between two windows still tells the new one.
    #[cfg(unix)]
    #[test]
    fn an_exit_while_held_is_kept() {
        let (svc, id, _first) = open("/bin/sh", &["-c", "read a; exit 4"]);
        svc.hold(&id).unwrap();
        svc.write(&id, b"\n").unwrap();
        std::thread::sleep(Duration::from_millis(600));
        let (tx, second) = mpsc::channel();
        let tx = Mutex::new(tx);
        svc.attach(
            &id,
            Box::new(move |e| {
                let _ = tx.lock().unwrap().send(e);
            }),
        )
        .unwrap();
        assert_eq!(second.try_iter().last(), Some(PtyEvent::Exit(Some(4))));
    }
}
