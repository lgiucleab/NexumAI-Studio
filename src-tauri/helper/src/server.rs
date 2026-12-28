//! The helper at work: one for each user of a host, and one for the app on this computer, reached
//! through its own folder (`way.rs`), which only that user can open. A connection first shows the
//! key that lies there too.

use crate::program::{Frame, Kept, Program, State, Watcher};
use crate::proto::{self, Ask, LONGEST, Listed, Numbered, Say, VERSION};
use crate::screen::Screen;
use crate::way::{self, Way};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{Read, Result, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::sync::{Notify, mpsc};

/// The helper ends by itself this long after its last program did, with nobody connected.
pub const IDLE: Duration = Duration::from_secs(30 * 60);
/// How long what a program printed waits for the app, once the helper has ended.
const WAITS: Duration = Duration::from_secs(30 * 24 * 60 * 60);

/// How often what terminals show is written down, for when the computer goes.
const SAVES: Duration = Duration::from_secs(30);

/// How long the key is.
const KEY: usize = 32;
/// How long a connection may take to show it.
const KEY_LIMIT: Duration = Duration::from_secs(5);

/// The helper's folder in the user's home, on a host.
pub fn folder(home: &Path) -> PathBuf {
    home.join(".nexum-helper")
}

/// Where the key lies.
fn key_file(dir: &Path) -> PathBuf {
    dir.join("key")
}

/// Every program, and what new ones start with.
pub struct Server {
    dir: PathBuf,
    env: HashMap<String, String>,
    programs: Mutex<HashMap<String, Arc<Program>>>,
    /// What lost terminals showed, by their tag, until a new program takes the place of each.
    lost: Mutex<HashMap<String, Shown>>,
    connections: AtomicU64,
    open: AtomicU64,
    quit: Notify,
}

impl Server {
    /// A server that keeps its things in `dir` and starts programs with the variables `env`.
    pub fn new(dir: &Path, env: HashMap<String, String>) -> Arc<Self> {
        let server = Self {
            dir: dir.into(),
            env,
            programs: Mutex::default(),
            lost: Mutex::default(),
            connections: AtomicU64::new(0),
            open: AtomicU64::new(0),
            quit: Notify::new(),
        };
        server.read_kept();
        Arc::new(server)
    }

    /// One of the programs.
    fn program(&self, id: &str) -> Option<Arc<Program>> {
        self.programs.lock().unwrap().get(id).cloned()
    }

    /// Whether a program runs.
    fn busy(&self) -> bool {
        let all = self.programs.lock().unwrap();
        all.values().any(|p| p.state.lock().unwrap().exit.is_none())
    }

    /// Talks with one app until it goes.
    pub async fn talk(
        self: Arc<Self>,
        mut from: impl AsyncRead + Unpin,
        mut to: impl AsyncWrite + Unpin + Send + 'static,
    ) {
        let me = self.connections.fetch_add(1, Ordering::Relaxed);
        self.open.fetch_add(1, Ordering::SeqCst);
        let (say, mut said) = mpsc::unbounded_channel::<Frame>();
        let home = self.env.get("HOME").cloned().unwrap_or_default();
        let _ = say.send((
            Say::Hello {
                version: VERSION,
                home,
            },
            vec![],
        ));
        let writer = tokio::spawn(async move {
            while let Some((message, bytes)) = said.recv().await {
                if proto::write(&mut to, &message, &bytes).await.is_err() {
                    return;
                }
            }
        });
        let mut last = false;
        while !last && let Ok(Some((Numbered { n, ask }, bytes))) = proto::read(&mut from).await {
            last = ask == Ask::Quit;
            self.answer(me, n, ask, &bytes, &say).await;
        }
        for p in self.programs.lock().unwrap().values() {
            p.detach(me);
        }
        drop(say);
        // What was said last still goes out, unless nobody reads it any more.
        let _ = tokio::time::timeout(Duration::from_secs(1), writer).await;
        self.open.fetch_sub(1, Ordering::SeqCst);
        // Only now: the helper's end cuts off what is still on its way out. The app may still speak
        // until it has read the answer; an end that nobody reads any more would cut that off too.
        if last {
            let mut nowhere = tokio::io::sink();
            let rest = tokio::io::copy(&mut from, &mut nowhere);
            let _ = tokio::time::timeout(Duration::from_secs(1), rest).await;
            self.quit.notify_one();
        }
    }

    /// Does what the app asks. Only what can fail or tells something is answered.
    async fn answer(
        &self,
        me: u64,
        re: u64,
        ask: Ask,
        bytes: &[u8],
        say: &mpsc::UnboundedSender<Frame>,
    ) {
        let tell = |s: Say| {
            let _ = say.send((s, vec![]));
        };
        let watcher = || Watcher {
            connection: me,
            to: say.clone(),
        };
        let missing = |id: &str| {
            tell(Say::Failed {
                re,
                missing: true,
                why: format!("no program {id}"),
            });
        };
        match ask {
            Ask::Start { id, start } => {
                // Asked again after a drop: it runs already.
                if let Some(p) = self.program(&id) {
                    return tell(Say::Started { re, pid: p.pid });
                }
                let tag = start.tag.as_ref().filter(|_| start.terminal.is_some());
                let before = tag.and_then(|t| self.lost.lock().unwrap().remove(t));
                let before = before.map(|(size, text)| Screen::again(size, &text, true));
                match Program::start(id.clone(), start, &self.env, watcher(), before) {
                    Ok(p) => {
                        let pid = p.pid;
                        self.programs.lock().unwrap().insert(id, p);
                        tell(Say::Started { re, pid });
                    }
                    Err(e) => tell(Say::Failed {
                        re,
                        missing: e.kind() == std::io::ErrorKind::NotFound,
                        why: e.to_string(),
                    }),
                }
            }
            Ask::Attach { id, out, err } => match self.program(&id) {
                Some(p) => {
                    let input = p.attach(watcher(), out, err);
                    tell(Say::Attached { re, input });
                }
                None => missing(&id),
            },
            Ask::Rejoin { id } => match self.program(&id) {
                Some(p) => p.rejoin(watcher(), re),
                None => missing(&id),
            },
            Ask::Input { id, at } => {
                if let Some(p) = self.program(&id) {
                    let input = p.input(at, bytes);
                    tell(Say::Got { id, input });
                }
            }
            Ask::EndInput { id } => {
                if let Some(p) = self.program(&id) {
                    p.end_input();
                }
            }
            Ask::Resize { id, cols, rows } => {
                if let Some(p) = self.program(&id) {
                    p.resize(cols, rows);
                }
            }
            Ask::Seen { id, pipe, to } => {
                if let Some(p) = self.program(&id) {
                    p.seen(pipe, to);
                }
            }
            Ask::Kill { id } => {
                if let Some(p) = self.program(&id) {
                    // Not waited for: the next ask must not wait for a slow end.
                    tokio::spawn(async move { p.kill().await });
                }
            }
            Ask::Forget { id } => {
                self.programs.lock().unwrap().remove(&id);
                let _ = std::fs::remove_file(self.kept_file(&id));
            }
            Ask::List => {
                let all = self.programs.lock().unwrap();
                let listed = |p: &Arc<Program>| {
                    let exit = p.state.lock().unwrap().exit;
                    let running = exit.is_none();
                    Listed {
                        id: p.id.clone(),
                        running,
                        tag: p.tag.clone(),
                        pid: p.pid.filter(|_| running),
                        lost: p.terminal && exit == Some(None),
                    }
                };
                tell(Say::Programs {
                    re,
                    all: all.values().map(listed).collect(),
                });
            }
            Ask::Quit => {
                let all = std::mem::take(&mut *self.programs.lock().unwrap());
                for p in all.into_values() {
                    p.kill().await;
                    let _ = std::fs::remove_file(self.kept_file(&p.id));
                }
                tell(Say::Done { re });
            }
        }
    }

    /// Where the output of the ended program `id` is written down. Ids come from the app; only
    /// letters, digits and dashes of one make it into the name.
    fn kept_file(&self, id: &str) -> PathBuf {
        let name: String = id
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
            .collect();
        self.dir.join("kept").join(name)
    }

    /// Writes down what each terminal shows, if that changed since the last time: when the
    /// computer goes, the text is still there.
    pub fn save(&self) {
        // Removed with the app's data: it is not made again.
        if !self.dir.is_dir() {
            return;
        }
        let dir = self.dir.join("kept");
        let all: Vec<_> = self.programs.lock().unwrap().values().cloned().collect();
        for p in all {
            let (about, text, now) = {
                let mut s = p.state.lock().unwrap();
                let now = s.now();
                if now.is_none() || now == s.saved {
                    continue;
                }
                let (about, text) = about(&p, &mut s, false);
                (about, text, now)
            };
            let file = self.kept_file(&p.id);
            let new = file.with_extension("new");
            let written = private_folder(&dir).and_then(|()| {
                let mut f = private_file(&new)?;
                writeln!(f, "{}", serde_json::to_string(&about)?)?;
                f.write_all(&text)?;
                f.sync_all()
            });
            // Held, so that it is not forgotten between the look and the file.
            let programs = self.programs.lock().unwrap();
            if written.is_ok()
                && programs.contains_key(&p.id)
                && std::fs::rename(&new, &file).is_ok()
            {
                p.state.lock().unwrap().saved = now;
            } else {
                let _ = std::fs::remove_file(&new);
            }
        }
    }

    /// Writes down what the app did not get yet of the programs that ended.
    fn write_kept(&self) -> Result<()> {
        let dir = self.dir.join("kept");
        private_folder(&dir)?;
        for p in self.programs.lock().unwrap().values() {
            let mut s = p.state.lock().unwrap();
            let (about, text) = about(p, &mut s, true);
            let mut f = private_file(&self.kept_file(&p.id))?;
            writeln!(f, "{}", serde_json::to_string(&about)?)?;
            for part in [&s.out.bytes, &s.err.bytes, &text] {
                f.write_all(part)?;
            }
        }
        Ok(())
    }

    /// Reads what an earlier helper wrote down; what waited too long goes.
    fn read_kept(&self) {
        let files = std::fs::read_dir(self.dir.join("kept"));
        for file in files.into_iter().flatten().flatten() {
            let old = file
                .metadata()
                .and_then(|m| m.modified())
                .is_ok_and(|t| SystemTime::now().duration_since(t).is_ok_and(|d| d > WAITS));
            // One that `save` was in the middle of.
            let half = file.path().extension().is_some();
            if old || half {
                let _ = std::fs::remove_file(file.path());
            } else if let Some((p, lost)) = read_program(&file.path()) {
                self.lost.lock().unwrap().extend(p.tag.clone().zip(lost));
                self.programs
                    .lock()
                    .unwrap()
                    .insert(p.id.clone(), Arc::new(p));
            }
        }
    }
}

/// The first line of the file of an ended program; its outputs and its screen follow.
#[derive(Serialize, Deserialize)]
struct About {
    id: String,
    tag: Option<String>,
    code: Option<i32>,
    /// Where what is kept of each output starts, and how long it is.
    out: (u64, usize),
    err: (u64, usize),
    terminal: Option<(u16, u16)>,
}

/// How `p` stands, and what its terminal shows. Without `outputs`, only the terminal counts.
fn about(p: &Program, s: &mut State, outputs: bool) -> (About, Vec<u8>) {
    let screen = s.screen.as_mut();
    let screen = screen.map(|x| (x.size(), x.text_within(LONGEST as usize)));
    let (terminal, text) = screen.unzip();
    let kept = |k: &Kept| match outputs {
        true => (k.from, k.bytes.len()),
        false => (k.from + k.bytes.len() as u64, 0),
    };
    let about = About {
        id: p.id.clone(),
        tag: p.tag.clone(),
        code: s.exit.flatten(),
        out: kept(&s.out),
        err: kept(&s.err),
        terminal,
    };
    (about, text.unwrap_or_default())
}

/// What a lost terminal showed, and its size.
type Shown = ((u16, u16), Vec<u8>);

/// Reads one ended program, with what it showed when it is a lost terminal; None when the file is
/// not whole.
fn read_program(file: &Path) -> Option<(Program, Option<Shown>)> {
    let mut all = vec![];
    std::fs::File::open(file).ok()?.read_to_end(&mut all).ok()?;
    let line = all.iter().position(|b| *b == b'\n')?;
    let about: About = serde_json::from_slice(&all[..line]).ok()?;
    let (out, rest) = all[line + 1..].split_at_checked(about.out.1)?;
    let (err, text) = rest.split_at_checked(about.err.1)?;
    let kept = |from, bytes: &[u8]| Kept {
        from,
        bytes: bytes.into(),
        ended: true,
    };
    let lost = about.code.is_none();
    let shown = about.terminal.filter(|_| lost).map(|s| (s, text.into()));
    let screen = about.terminal.map(|s| Screen::again(s, text, lost));
    let program = Program::ended(
        about.id,
        about.tag,
        kept(about.out.0, out),
        kept(about.err.0, err),
        screen,
        about.code,
    );
    Some((program, shown))
}

/// A new file only the user can read. On Windows it is as private as the user's own folder.
fn private_file(path: &Path) -> Result<std::fs::File> {
    let mut how = std::fs::OpenOptions::new();
    how.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut how, 0o600);
    how.open(path)
}

/// Makes the folder `dir`, which only the user can open.
fn private_folder(dir: &Path) -> Result<()> {
    let mut how = std::fs::DirBuilder::new();
    how.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut how, 0o700);
    how.create(dir)?;
    #[cfg(unix)]
    std::fs::set_permissions(dir, std::os::unix::fs::PermissionsExt::from_mode(0o700))?;
    Ok(())
}

/// Runs the helper in `dir` until it is told to quit or had nothing to do for `idle`. A second
/// one ends right away.
pub async fn serve(dir: &Path, env: HashMap<String, String>, idle: Duration) -> Result<()> {
    private_folder(dir)?;
    let lock = private_file(&dir.join("lock"))?;
    if lock.try_lock().is_err() {
        return Ok(());
    }
    let mut key = [0; KEY];
    getrandom::fill(&mut key).map_err(std::io::Error::other)?;
    // Before the way in: whoever can connect finds the key of this helper.
    private_file(&key_file(dir))?.write_all(&key)?;
    let mut way = Way::open(dir)?;
    let server = Server::new(dir, env);
    let mut since = Instant::now();
    let mut look = tokio::time::interval(idle.min(Duration::from_secs(20)));
    let mut save = tokio::time::interval(SAVES);
    save.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let mut told = ended()?;
    loop {
        tokio::select! {
            Ok((mut from, to)) = way.next() => {
                let server = server.clone();
                tokio::spawn(async move {
                    let mut shown = [0; KEY];
                    let read = tokio::time::timeout(KEY_LIMIT, from.read_exact(&mut shown)).await;
                    if matches!(read, Ok(Ok(_))) && shown == key {
                        server.talk(from, to).await;
                    }
                });
            }
            _ = server.quit.notified() => break,
            _ = save.tick() => {
                let server = server.clone();
                let _ = tokio::task::spawn_blocking(move || server.save()).await;
            }
            // The computer shuts down. Agents are cut off then, and nothing is written of them.
            () = told.recv() => {
                server.save();
                return Ok(());
            }
            _ = look.tick() => {
                if server.open.load(Ordering::SeqCst) > 0 || server.busy() {
                    since = Instant::now();
                } else if since.elapsed() >= idle {
                    break;
                }
            }
        }
    }
    drop(way);
    server.write_kept()
}

/// Hears that the system wants this program to end.
#[cfg(unix)]
struct Told(tokio::signal::unix::Signal);

#[cfg(unix)]
impl Told {
    /// Waits for it.
    async fn recv(&mut self) {
        self.0.recv().await;
    }
}

/// Listens for it from now on.
#[cfg(unix)]
fn ended() -> Result<Told> {
    use tokio::signal::unix::{SignalKind, signal};
    signal(SignalKind::terminate()).map(Told)
}

/// Windows tells a program without a window nothing: what `SAVES` wrote down last counts there.
#[cfg(windows)]
struct Told;

#[cfg(windows)]
impl Told {
    /// Never comes.
    async fn recv(&mut self) {
        std::future::pending().await
    }
}

/// Listens for nothing.
#[cfg(windows)]
fn ended() -> Result<Told> {
    Ok(Told)
}

/// Connects to the helper in `dir` and shows it the key.
async fn reach(
    dir: &Path,
) -> Result<(
    impl AsyncRead + Unpin + use<>,
    impl AsyncWrite + Unpin + use<>,
)> {
    let (from, mut to) = way::reach(dir).await?;
    to.write_all(&std::fs::read(key_file(dir))?).await?;
    Ok((from, to))
}

/// Joins stdin and stdout to the helper in `dir`; `start` starts one when none is there.
pub async fn connect(dir: &Path, start: impl FnOnce() -> Result<()>) -> Result<()> {
    let (mut from, mut to) = match reach(dir).await {
        Ok(s) => s,
        Err(_) => {
            start()?;
            let mut tries = 0;
            loop {
                tokio::time::sleep(Duration::from_millis(50)).await;
                match reach(dir).await {
                    Ok(s) => break s,
                    // It reads the user's shell files first, which can take seconds.
                    Err(e) if tries == 300 => return Err(e),
                    Err(_) => tries += 1,
                }
            }
        }
    };
    let (mut stdin, mut stdout) = (tokio::io::stdin(), tokio::io::stdout());
    stdout.write_all(proto::GREETING).await?;
    stdout.flush().await?;
    tokio::select! {
        r = tokio::io::copy(&mut stdin, &mut to) => r?,
        r = tokio::io::copy(&mut from, &mut stdout) => r?,
    };
    Ok(())
}

/// Ends the helper in `dir` and all it runs, if there is one.
pub async fn stop(dir: &Path) -> Result<()> {
    let Ok((mut from, mut to)) = reach(dir).await else {
        return Ok(());
    };
    proto::write(
        &mut to,
        &Numbered {
            n: 1,
            ask: Ask::Quit,
        },
        b"",
    )
    .await?;
    // It closes the line when it is done.
    let _ = tokio::io::copy(&mut from, &mut tokio::io::sink()).await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn the_answer_to_quit_goes_out_before_the_helper_ends() {
        let dir = tempfile::tempdir().unwrap();
        let server = Server::new(dir.path(), HashMap::new());
        // So small that nothing goes out until the app reads.
        let (mut app, line) = tokio::io::duplex(1);
        let (from, to) = tokio::io::split(line);
        let talk = tokio::spawn(server.clone().talk(from, to));
        let quit = Numbered {
            n: 1,
            ask: Ask::Quit,
        };
        proto::write(&mut app, &quit, b"").await.unwrap();
        let early = tokio::time::timeout(Duration::from_millis(200), server.quit.notified());
        assert!(early.await.is_err(), "it ended without an answer");
        let _hello = proto::read::<Say>(&mut app).await.unwrap();
        let (done, _) = proto::read::<Say>(&mut app).await.unwrap().unwrap();
        assert_eq!(done, Say::Done { re: 1 });
        // The app speaks until it has read the answer, as it does when a program ended.
        let forget = Numbered {
            n: 2,
            ask: Ask::Forget { id: "gone".into() },
        };
        proto::write(&mut app, &forget, b"").await.unwrap();
        drop(app);
        server.quit.notified().await;
        talk.await.unwrap();
    }
}
