//! One program: its output, kept until the app has it, and its input.

use crate::proto::{LONGEST, Pipe, Say, Start};
use crate::screen::Screen;
use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;
use tokio::sync::{Notify, mpsc};

/// A frame on its way to the app.
pub type Frame = (Say, Vec<u8>);

/// How far a program may run ahead of the app that watches it.
const AHEAD: usize = 1024 * 1024;
/// How much is kept of a program nobody watches. Past it, one with pipes waits, so an agent
/// loses nothing; a terminal goes on and loses its oldest lines, as any terminal does.
const KEPT: usize = 64 * 1024 * 1024;
const KEPT_TERMINAL: usize = 4 * 1024 * 1024;
/// How long a program gets to end by itself once its terminal closed.
const HANG_UP_GRACE: Duration = Duration::from_millis(250);

/// What is kept of one output.
#[derive(Default)]
pub struct Kept {
    /// Where `bytes` starts in the whole output.
    pub from: u64,
    pub bytes: Vec<u8>,
    pub ended: bool,
}

/// Who watches a program.
pub struct Watcher {
    pub connection: u64,
    pub to: mpsc::UnboundedSender<Frame>,
}

/// What changes while it runs.
#[derive(Default)]
pub struct State {
    pub out: Kept,
    pub err: Kept,
    /// How much input arrived.
    pub input: u64,
    /// The way to its input; None once it was ended.
    stdin: Option<mpsc::UnboundedSender<Vec<u8>>>,
    pub watcher: Option<Watcher>,
    pub exit: Option<Option<i32>>,
    master: Option<Box<dyn MasterPty + Send>>,
    /// Ends the program its terminal runs, but nothing that one started.
    killer: Option<Box<dyn ChildKiller + Send + Sync>>,
    /// What its terminal shows.
    pub screen: Option<Screen>,
    /// How much it had printed, its size and whether it had ended, when `Server::save` wrote it
    /// down last.
    pub saved: Option<(u64, (u16, u16), bool)>,
}

impl State {
    /// What `saved` would be now; None without a terminal.
    pub fn now(&self) -> Option<(u64, (u16, u16), bool)> {
        let printed = self.out.from + self.out.bytes.len() as u64;
        let size = self.screen.as_ref()?.size();
        Some((printed, size, self.exit.is_some()))
    }

    /// One of the outputs.
    pub fn kept(&mut self, pipe: Pipe) -> &mut Kept {
        match pipe {
            Pipe::Out => &mut self.out,
            Pipe::Err => &mut self.err,
        }
    }

    /// Tells the watcher, if there is one.
    fn say(&self, say: Say, bytes: Vec<u8>) {
        if let Some(w) = &self.watcher {
            let _ = w.to.send((say, bytes));
        }
    }
}

/// A program the helper started.
pub struct Program {
    pub id: String,
    pub pid: Option<i32>,
    pub tag: Option<String>,
    pub terminal: bool,
    pub state: Mutex<State>,
    /// Told when there may be room for more output.
    room: Notify,
    /// Told when one with pipes shall end, with all it started.
    end: Notify,
}

impl Program {
    /// One that ended before the helper did, as it was written down.
    pub fn ended(
        id: String,
        tag: Option<String>,
        out: Kept,
        err: Kept,
        screen: Option<Screen>,
        code: Option<i32>,
    ) -> Self {
        let terminal = screen.is_some();
        let mut state = State {
            out,
            err,
            screen,
            exit: Some(code),
            ..State::default()
        };
        // It is in a file already.
        state.saved = state.now();
        Self {
            id,
            pid: None,
            tag,
            terminal,
            state: Mutex::new(state),
            room: Notify::new(),
            end: Notify::new(),
        }
    }

    /// Starts a program with the user's variables `env`, shown to `watcher`. In a terminal it
    /// prints under what `before` shows.
    pub fn start(
        id: String,
        start: Start,
        env: &HashMap<String, String>,
        watcher: Watcher,
        before: Option<Screen>,
    ) -> std::io::Result<Arc<Self>> {
        let mut env = env.clone();
        for (name, value) in start.env {
            if cfg!(windows) {
                // There `Path` and `PATH` are one.
                env.retain(|known, _| !known.eq_ignore_ascii_case(&name));
            }
            match value {
                Some(v) => env.insert(name, v),
                None => env.remove(&name),
            };
        }
        let home = env.get("HOME").cloned().unwrap_or_else(|| "/".into());
        let cwd = match start.cwd {
            Some(dir) => dir,
            None => home,
        };
        // Said plainly: the system's own error for this names the program instead.
        if !std::path::Path::new(&cwd).is_dir() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::NotADirectory,
                format!("no folder {cwd}"),
            ));
        }
        let (stdin, typed) = mpsc::unbounded_channel();
        let state = State {
            watcher: Some(watcher),
            stdin: Some(stdin),
            screen: before,
            ..State::default()
        };
        let tag = start.tag;
        match start.terminal {
            Some(size) => Self::in_terminal(
                id,
                tag,
                &start.program,
                &start.args,
                &cwd,
                &env,
                size,
                state,
                typed,
            ),
            None => Self::with_pipes(
                id,
                tag,
                &start.program,
                &start.args,
                &cwd,
                &env,
                state,
                typed,
            ),
        }
    }

    /// Starts it with pipes; it ends with all it started.
    #[allow(clippy::too_many_arguments)]
    fn with_pipes(
        id: String,
        tag: Option<String>,
        program: &str,
        args: &[String],
        cwd: &str,
        env: &HashMap<String, String>,
        state: State,
        mut typed: mpsc::UnboundedReceiver<Vec<u8>>,
    ) -> std::io::Result<Arc<Self>> {
        let mut cmd = Command::new(program);
        cmd.args(args)
            .current_dir(cwd)
            .env_clear()
            .envs(env)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = tree::spawn(cmd)?;
        let it = Arc::new(Self {
            id,
            pid: child.id().map(|p| p as i32),
            tag,
            terminal: false,
            state: Mutex::new(state),
            room: Notify::new(),
            end: Notify::new(),
        });
        let mut stdin = tree::stdin(&mut child).take().expect("piped");
        tokio::spawn(async move {
            while let Some(bytes) = typed.recv().await {
                // One that stopped reading still runs: its exit says how it ended.
                if stdin.write_all(&bytes).await.is_err() || stdin.flush().await.is_err() {
                    return;
                }
            }
        });
        tokio::spawn(
            it.clone()
                .read(tree::stdout(&mut child).take().expect("piped"), Pipe::Out),
        );
        tokio::spawn(
            it.clone()
                .read(tree::stderr(&mut child).take().expect("piped"), Pipe::Err),
        );
        let its = it.clone();
        tokio::spawn(async move {
            let status = tokio::select! {
                status = child.wait() => status,
                () = its.end.notified() => {
                    tree::kill(&mut child);
                    child.wait().await
                }
            };
            its.exited(status.ok().and_then(|s| s.code()));
        });
        Ok(it)
    }

    /// Starts it in a terminal.
    #[allow(clippy::too_many_arguments)]
    fn in_terminal(
        id: String,
        tag: Option<String>,
        program: &str,
        args: &[String],
        cwd: &str,
        env: &HashMap<String, String>,
        (cols, rows): (u16, u16),
        mut state: State,
        mut typed: mpsc::UnboundedReceiver<Vec<u8>>,
    ) -> std::io::Result<Arc<Self>> {
        let failed = |e: Box<dyn std::error::Error + Send + Sync>| std::io::Error::other(e);
        let size = PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        };
        let pair = native_pty_system()
            .openpty(size)
            .map_err(|e| failed(e.into()))?;
        let mut cmd = CommandBuilder::new(program);
        cmd.args(args);
        cmd.cwd(cwd);
        cmd.env_clear();
        for (name, value) in env {
            cmd.env(name, value);
        }
        let mut child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| failed(e.into()))?;
        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| failed(e.into()))?;
        let mut writer = pair.master.take_writer().map_err(|e| failed(e.into()))?;
        state.master = Some(pair.master);
        state.killer = Some(child.clone_killer());
        match &mut state.screen {
            Some(before) => before.resize(cols, rows),
            None => state.screen = Some(Screen::new(cols, rows)),
        }
        state.err.ended = true;
        let it = Arc::new(Self {
            id,
            pid: child.process_id().map(|p| p as i32),
            tag,
            terminal: true,
            state: Mutex::new(state),
            room: Notify::new(),
            end: Notify::new(),
        });
        std::thread::spawn(move || {
            while let Some(bytes) = typed.blocking_recv() {
                if writer.write_all(&bytes).is_err() || writer.flush().is_err() {
                    return;
                }
            }
        });
        let (its, handle) = (it.clone(), tokio::runtime::Handle::current());
        std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            while let Ok(n @ 1..) = reader.read(&mut buf) {
                handle.block_on(its.printed(Pipe::Out, &buf[..n]));
            }
            its.end(Pipe::Out);
        });
        // On Windows it would keep the terminal open.
        let slave = (!cfg!(windows)).then_some(pair.slave);
        let its = it.clone();
        std::thread::spawn(move || {
            let code = child.wait().ok().map(|s| s.exit_code() as i32);
            // macOS drops what was not read yet once the last end of a terminal closes.
            std::thread::sleep(Duration::from_millis(100));
            drop(slave);
            if cfg!(windows) {
                its.close_terminal();
            }
            its.exited(code);
        });
        Ok(it)
    }

    /// Reads an output to its end.
    async fn read(self: Arc<Self>, mut from: impl AsyncRead + Unpin, pipe: Pipe) {
        let mut buf = vec![0; 32 * 1024];
        while let Ok(n @ 1..) = from.read(&mut buf).await {
            self.printed(pipe, &buf[..n]).await;
        }
        self.end(pipe);
    }

    /// Keeps output and shows it; waits first while there is no room.
    async fn printed(&self, pipe: Pipe, bytes: &[u8]) {
        loop {
            // Made before the look, so a word that comes between the two is not missed.
            let room = self.room.notified();
            {
                let mut s = self.state.lock().unwrap();
                let watched = s.watcher.is_some();
                let limit = if watched { AHEAD } else { KEPT };
                let kept = s.kept(pipe);
                if kept.bytes.len() < limit || (self.terminal && !watched) {
                    let at = kept.from + kept.bytes.len() as u64;
                    kept.bytes.extend_from_slice(bytes);
                    let over = kept.bytes.len().saturating_sub(KEPT_TERMINAL);
                    // A good part at once: moving the rest for each line would be slow.
                    if self.terminal && over > KEPT_TERMINAL / 4 {
                        kept.bytes.drain(..over);
                        kept.from += over as u64;
                    }
                    s.say(
                        Say::Output {
                            id: self.id.clone(),
                            pipe,
                            at,
                        },
                        bytes.to_vec(),
                    );
                    let answer = s.screen.as_mut().map(|x| x.print(bytes));
                    // The app's terminal answers for itself while there is one.
                    if let (false, Some(answer), Some(stdin)) = (watched, answer, &s.stdin)
                        && !answer.is_empty()
                    {
                        let _ = stdin.send(answer.into_bytes());
                    }
                    return;
                }
            }
            room.await;
        }
    }

    /// Nothing more comes from an output.
    fn end(&self, pipe: Pipe) {
        let mut s = self.state.lock().unwrap();
        s.kept(pipe).ended = true;
        s.say(
            Say::End {
                id: self.id.clone(),
                pipe,
            },
            vec![],
        );
    }

    /// It ended.
    fn exited(&self, code: Option<i32>) {
        let mut s = self.state.lock().unwrap();
        s.exit = Some(code);
        s.stdin = None;
        s.say(
            Say::Exit {
                id: self.id.clone(),
                code,
            },
            vec![],
        );
    }

    /// Shows it to `watcher` instead of whoever had it: first what is kept from `out` and `err`
    /// on. Returns how much input arrived.
    pub fn attach(&self, watcher: Watcher, out: u64, err: u64) -> u64 {
        let mut s = self.state.lock().unwrap();
        s.watcher = Some(watcher);
        for (pipe, from) in [(Pipe::Out, out), (Pipe::Err, err)] {
            let kept = s.kept(pipe);
            let ended = kept.ended;
            let skip = (from.saturating_sub(kept.from) as usize).min(kept.bytes.len());
            let mut at = kept.from + skip as u64;
            let parts: Vec<Vec<u8>> = kept.bytes[skip..].chunks(AHEAD).map(Into::into).collect();
            for bytes in parts {
                let id = self.id.clone();
                let len = bytes.len() as u64;
                s.say(Say::Output { id, pipe, at }, bytes);
                at += len;
            }
            if ended && !(self.terminal && pipe == Pipe::Err) {
                s.say(
                    Say::End {
                        id: self.id.clone(),
                        pipe,
                    },
                    vec![],
                );
            }
        }
        if let Some(code) = s.exit {
            s.say(
                Say::Exit {
                    id: self.id.clone(),
                    code,
                },
                vec![],
            );
        }
        s.input
    }

    /// Shows it to `watcher`, which knows nothing of it. A terminal's screen stands for all it
    /// printed; other outputs follow from where they are kept. The answer goes first.
    pub fn rejoin(&self, watcher: Watcher, re: u64) {
        let (out, err) = {
            let mut s = self.state.lock().unwrap();
            let screen = s.screen.as_mut();
            let shown = screen.map(|x| (x.size(), x.text_within(LONGEST as usize)));
            if shown.is_some() {
                let kept = &mut s.out;
                kept.from += kept.bytes.len() as u64;
                kept.bytes.clear();
            }
            let (out, err) = (s.out.from, s.err.from);
            let (terminal, text) = shown.unzip();
            let input = s.input;
            let said = Say::Rejoined {
                re,
                id: self.id.clone(),
                input,
                out,
                err,
                terminal,
            };
            let _ = watcher.to.send((said, text.unwrap_or_default()));
            (out, err)
        };
        self.attach(watcher, out, err);
        self.room.notify_waiters();
    }

    /// The connection `gone` ended: the program goes on, watched by nobody.
    pub fn detach(&self, gone: u64) {
        let mut s = self.state.lock().unwrap();
        if s.watcher.as_ref().is_some_and(|w| w.connection == gone) {
            s.watcher = None;
            self.room.notify_waiters();
        }
    }

    /// The app has an output up to `to`.
    pub fn seen(&self, pipe: Pipe, to: u64) {
        let mut s = self.state.lock().unwrap();
        let kept = s.kept(pipe);
        let n = (to.saturating_sub(kept.from) as usize).min(kept.bytes.len());
        kept.bytes.drain(..n);
        kept.from += n as u64;
        self.room.notify_waiters();
    }

    /// Input that starts at `at`: what arrived before is skipped, so none is typed twice.
    /// Returns how much has arrived.
    pub fn input(&self, at: u64, bytes: &[u8]) -> u64 {
        let mut s = self.state.lock().unwrap();
        // With a gap before it, something is missing: the app sends it all again after a drop.
        if let Some(skip) = s.input.checked_sub(at).map(|n| n as usize)
            && skip < bytes.len()
        {
            if let Some(stdin) = &s.stdin {
                let _ = stdin.send(bytes[skip..].to_vec());
            }
            s.input = at + bytes.len() as u64;
        }
        s.input
    }

    /// No more input comes.
    pub fn end_input(&self) {
        self.state.lock().unwrap().stdin = None;
    }

    /// Gives its terminal another size.
    pub fn resize(&self, cols: u16, rows: u16) {
        let mut s = self.state.lock().unwrap();
        if let Some(screen) = &mut s.screen {
            screen.resize(cols, rows);
        }
        if let Some(master) = &s.master {
            let _ = master.resize(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            });
        }
    }

    /// Closes its terminal, which on Windows ends every program in it and its output.
    fn close_terminal(&self) {
        let master = self.state.lock().unwrap().master.take();
        // Not under the lock: Windows may wait here until the output was read.
        drop(master);
    }

    /// Ends it and all it started.
    pub async fn kill(self: &Arc<Self>) {
        // Its number may belong to another program once it has ended.
        let running = || self.state.lock().unwrap().exit.is_none();
        if !running() {
            return;
        }
        if !self.terminal {
            self.end.notify_one();
            return;
        }
        // The hang-up a closed terminal window sends: a shell saves its history on it.
        #[cfg(unix)]
        tree::signal(self.pid, libc::SIGHUP);
        #[cfg(windows)]
        {
            let its = self.clone();
            std::thread::spawn(move || its.close_terminal());
        }
        let end = tokio::time::Instant::now() + HANG_UP_GRACE;
        while running() && tokio::time::Instant::now() < end {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        if running() {
            #[cfg(unix)]
            tree::signal(self.pid, libc::SIGKILL);
            if let Some(killer) = &mut self.state.lock().unwrap().killer {
                let _ = killer.kill();
            }
        }
    }
}

/// A program and all it starts: a process group.
#[cfg(unix)]
mod tree {
    use tokio::process::{Child, ChildStderr, ChildStdin, ChildStdout, Command};

    /// Starts `cmd` at the head of a group of its own.
    pub fn spawn(mut cmd: Command) -> std::io::Result<Child> {
        cmd.process_group(0).spawn()
    }

    /// Its input, until taken.
    pub fn stdin(child: &mut Child) -> &mut Option<ChildStdin> {
        &mut child.stdin
    }

    /// Its output, until taken.
    pub fn stdout(child: &mut Child) -> &mut Option<ChildStdout> {
        &mut child.stdout
    }

    /// Its other output, until taken.
    pub fn stderr(child: &mut Child) -> &mut Option<ChildStderr> {
        &mut child.stderr
    }

    /// Ends all of it.
    pub fn kill(child: &mut Child) {
        signal(child.id().map(|p| p as i32), libc::SIGKILL);
    }

    /// Sends a signal to the process group `pid` leads.
    pub fn signal(pid: Option<i32>, signal: i32) {
        if let Some(pid) = pid {
            // SAFETY: takes two numbers and touches no memory of ours.
            unsafe { libc::killpg(pid, signal) };
        }
    }
}

/// A program and all it starts: a job, without a window.
#[cfg(windows)]
mod tree {
    use process_wrap::tokio::{ChildWrapper, CommandWrap, CreationFlags, JobObject};
    use tokio::process::{ChildStderr, ChildStdin, ChildStdout, Command};

    /// A started one.
    type Child = Box<dyn ChildWrapper>;

    /// Starts `cmd` in a job of its own.
    pub fn spawn(cmd: Command) -> std::io::Result<Child> {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut cmd = CommandWrap::from(cmd);
        cmd.wrap(CreationFlags(CREATE_NO_WINDOW)).wrap(JobObject);
        cmd.spawn()
    }

    /// Its input, until taken.
    pub fn stdin(child: &mut Child) -> &mut Option<ChildStdin> {
        child.stdin()
    }

    /// Its output, until taken.
    pub fn stdout(child: &mut Child) -> &mut Option<ChildStdout> {
        child.stdout()
    }

    /// Its other output, until taken.
    pub fn stderr(child: &mut Child) -> &mut Option<ChildStderr> {
        child.stderr()
    }

    /// Ends all of it.
    pub fn kill(child: &mut Child) {
        let _ = child.start_kill();
    }
}
