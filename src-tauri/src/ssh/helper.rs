//! Talking to the helper on a host (Phase 4 §6.8.3), or to the one on this computer
//! (`crate::background`). One [`Helper`] lives as long as the app wants
//! the host, over one line after another: when a line drops, programs go on there, and the next
//! line continues exactly where the last one stopped.

use super::SshError;
use super::link::Line;
use nexum_helper::proto::{self, Ask, Listed, Numbered, OLDEST, Pipe, Say, Start, VERSION};
use std::collections::HashMap;
use std::pin::Pin;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll, ready};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::sync::{mpsc, oneshot, watch};
use uuid::Uuid;

/// How long the helper may take to say hello: it may have to start first.
const HELLO_LIMIT: Duration = Duration::from_secs(30);

/// How long a line is still read once nothing can be said over it.
const LAST_WORDS: Duration = Duration::from_secs(1);

/// A piece of output, and where in the whole it ends.
type Piece = (u64, Vec<u8>);

/// One output of a program, as far as the app has it.
struct Tail {
    at: u64,
    /// The program's owner; None once the output ended.
    to: Option<mpsc::UnboundedSender<Piece>>,
}

/// A program on the host, on this side of the line.
struct Remote {
    out: Tail,
    err: Tail,
    exit: watch::Sender<Option<Option<i32>>>,
    /// Input the helper has not confirmed yet, and where it starts.
    typed_from: u64,
    typed: Vec<u8>,
    input_ended: bool,
}

/// What changes from line to line.
#[derive(Default)]
struct State {
    line: Option<mpsc::UnboundedSender<(Numbered, Vec<u8>)>>,
    n: u64,
    waiting: HashMap<u64, oneshot::Sender<(Say, Vec<u8>)>>,
    programs: HashMap<String, Remote>,
    /// To end when there is a line again.
    strays: Vec<String>,
}

impl State {
    /// Puts an ask on the line and returns its number; None without a line.
    fn ask(&mut self, ask: Ask, bytes: Vec<u8>) -> Option<u64> {
        self.n += 1;
        let ask = Numbered { n: self.n, ask };
        self.line.as_ref()?.send((ask, bytes)).ok()?;
        Some(self.n)
    }

    /// Everything of a program that ended is here: it goes, on both sides.
    fn settle(&mut self, id: &str) {
        let whole =
            |p: &Remote| p.out.to.is_none() && p.err.to.is_none() && p.exit.borrow().is_some();
        if self.programs.get(id).is_some_and(whole) {
            self.programs.remove(id);
            self.ask(Ask::Forget { id: id.into() }, vec![]);
        }
    }
}

/// The helper on one host.
#[derive(Default)]
pub struct Helper {
    state: Mutex<State>,
    home: Mutex<String>,
    /// The version it said it has.
    version: AtomicU32,
    /// Begins the id of every program of this app on this host: another computer of the user may
    /// have programs there too.
    owner: Uuid,
    /// It is the one on this computer: programs an earlier run of the app left there go on.
    here: bool,
}

/// What a program that went on without the app looks like when it is back.
pub struct Rejoined {
    pub program: Program,
    /// What its terminal shows, and its size.
    pub screen: Vec<u8>,
    pub terminal: Option<(u16, u16)>,
}

/// Takes a line back when its future ends or is dropped, so that no answer is waited for in vain.
struct End(Arc<Helper>, mpsc::UnboundedSender<(Numbered, Vec<u8>)>);

impl Drop for End {
    fn drop(&mut self) {
        let mut s = self.0.state.lock().unwrap();
        // Another line may have taken over already.
        if s.line.as_ref().is_some_and(|l| l.same_channel(&self.1)) {
            s.line = None;
            s.waiting.clear();
        }
    }
}

/// The line to the helper dropped, or was not there.
fn lost() -> SshError {
    SshError::Helper("not connected".into())
}

impl Helper {
    /// The helper of the host the app knows as `owner`.
    pub fn of(owner: Uuid) -> Self {
        Self {
            owner,
            ..Self::default()
        }
    }

    /// The one on this computer.
    pub fn here() -> Self {
        Self {
            here: true,
            ..Self::default()
        }
    }

    /// Whether there is a line to it now.
    pub fn connected(&self) -> bool {
        let s = self.state.lock().unwrap();
        s.line.as_ref().is_some_and(|l| !l.is_closed())
    }

    /// The version of the helper last spoken to.
    pub fn version(&self) -> u32 {
        self.version.load(Ordering::Relaxed)
    }

    /// The user's home folder on the host.
    pub fn home(&self) -> String {
        self.home.lock().unwrap().clone()
    }

    /// Goes on over `line`, until it drops: the returned future ends then, and has to run all
    /// the while. An error when what is at the other end is not this version of the helper.
    pub async fn join(
        self: &Arc<Self>,
        mut line: Line,
    ) -> Result<impl Future<Output = ()> + Send + use<>, SshError> {
        let hello = async {
            proto::greeting(&mut line.from).await?;
            proto::read::<Say>(&mut line.from).await
        };
        match tokio::time::timeout(HELLO_LIMIT, hello).await {
            Ok(Ok(Some((Say::Hello { version, home }, _))))
                if version == VERSION || (self.here && (OLDEST..VERSION).contains(&version)) =>
            {
                *self.home.lock().unwrap() = home;
                self.version.store(version, Ordering::Relaxed);
            }
            Ok(Ok(Some((Say::Hello { version, .. }, _)))) => {
                return Err(SshError::Version(version));
            }
            Ok(Err(e)) => return Err(SshError::Helper(e.to_string())),
            _ => return Err(SshError::Helper("no answer".into())),
        }
        let (put, mut queue) = mpsc::unbounded_channel::<(Numbered, Vec<u8>)>();
        self.go_on(put.clone());
        let (me, mut to, mut from) = (self.clone(), line.to, line.from);
        Ok(async move {
            let _ssh = line.ssh;
            let _end = End(me.clone(), put);
            let write = async {
                while let Some((ask, bytes)) = queue.recv().await {
                    if proto::write(&mut to, &ask, &bytes).await.is_err() {
                        // The other side ended: what it said last may still be on its way here.
                        return tokio::time::sleep(LAST_WORDS).await;
                    }
                }
            };
            let read = async {
                while let Ok(Some((say, bytes))) = proto::read(&mut from).await {
                    me.hear(say, bytes);
                }
            };
            tokio::select! { () = write => {}, () = read => {} }
        })
    }

    /// Takes up every program over a new line.
    fn go_on(&self, line: mpsc::UnboundedSender<(Numbered, Vec<u8>)>) {
        let mut s = self.state.lock().unwrap();
        s.waiting.clear();
        s.line = Some(line);
        for id in std::mem::take(&mut s.strays) {
            s.ask(Ask::Kill { id: id.clone() }, vec![]);
            s.ask(Ask::Forget { id }, vec![]);
        }
        let all: Vec<_> = s
            .programs
            .iter()
            .map(|(id, p)| (id.clone(), p.out.at, p.err.at))
            .collect();
        for (id, out, err) in all {
            s.ask(
                Ask::Attach {
                    id: id.clone(),
                    out,
                    err,
                },
                vec![],
            );
            let Some(p) = s.programs.get(&id) else {
                continue;
            };
            // All that was not confirmed; the helper skips what did arrive.
            let (at, typed, ended) = (p.typed_from, p.typed.clone(), p.input_ended);
            if !typed.is_empty() {
                s.ask(Ask::Input { id: id.clone(), at }, typed);
            }
            if ended {
                s.ask(Ask::EndInput { id }, vec![]);
            }
        }
        // Not waited for: what the answer names and nobody here knows is ended (`end_left`).
        s.ask(Ask::List, vec![]);
    }

    /// Ends the programs an earlier run of the app left there, when it crashed or closed without
    /// a line: their chats go on with a program of their own, and two would get in each other's way.
    /// Those meant to go on without the app wait to be taken up, while the user wants that.
    fn end_left(&self, s: &mut State, all: Vec<Listed>) {
        if self.here {
            return;
        }
        let keeps = super::place::keeps();
        for Listed { id, tag, .. } in all {
            let left = self.is_ours(&id) && !s.programs.contains_key(&id);
            if left && !(keeps && tag.is_some()) {
                s.ask(Ask::Kill { id: id.clone() }, vec![]);
                s.ask(Ask::Forget { id }, vec![]);
            }
        }
    }

    /// Ends what an earlier run of the app left there, once the user wants nothing to go on.
    pub fn sweep(&self) {
        // Not waited for, so `end_left` hears the answer.
        self.state.lock().unwrap().ask(Ask::List, vec![]);
    }

    /// Whether this app started the program `id`, now or in an earlier run.
    fn is_ours(&self, id: &str) -> bool {
        id.strip_prefix(&self.owner.to_string())
            .is_some_and(|rest| rest.starts_with('-'))
    }

    /// Takes in what the helper says.
    fn hear(&self, say: Say, bytes: Vec<u8>) {
        let mut s = self.state.lock().unwrap();
        // Before what follows it: that starts where this says.
        if let Say::Rejoined {
            id,
            input,
            out,
            err,
            terminal,
            ..
        } = &say
            && let Some(p) = s.programs.get_mut(id)
        {
            (p.typed_from, p.out.at, p.err.at) = (*input, *out, *err);
            if terminal.is_some() {
                p.err.to = None;
            }
        }
        match say {
            Say::Hello { .. } | Say::Attached { .. } => {}
            Say::Done { re }
            | Say::Programs { re, .. }
            | Say::Started { re, .. }
            | Say::Rejoined { re, .. } => match (s.waiting.remove(&re), say) {
                (Some(w), say) => drop(w.send((say, bytes))),
                (None, Say::Programs { all, .. }) => self.end_left(&mut s, all),
                _ => {}
            },
            Say::Failed {
                re,
                missing,
                ref why,
            } => {
                if let Some(w) = s.waiting.remove(&re) {
                    let _ = w.send((say, bytes));
                } else if missing && let Some(id) = why.strip_prefix("no program ") {
                    // Gone while the line was down: the host started again, or the helper ended.
                    if let Some(p) = s.programs.remove(id) {
                        p.exit.send_replace(Some(None));
                    }
                }
            }
            Say::Got { id, input } => {
                if let Some(p) = s.programs.get_mut(&id) {
                    let n = (input.saturating_sub(p.typed_from) as usize).min(p.typed.len());
                    p.typed.drain(..n);
                    p.typed_from += n as u64;
                }
            }
            Say::Output { id, pipe, at } => {
                let Some(p) = s.programs.get_mut(&id) else {
                    return;
                };
                let tail = p.tail(pipe);
                let end = at + bytes.len() as u64;
                // A piece that came again after a drop, whole or in part.
                let known = (tail.at.saturating_sub(at) as usize).min(bytes.len());
                if known == bytes.len() {
                    return;
                }
                tail.at = end;
                let new = if known == 0 {
                    bytes
                } else {
                    bytes[known..].to_vec()
                };
                let taken = tail.to.as_ref().is_some_and(|t| t.send((end, new)).is_ok());
                if !taken {
                    // Nobody reads it: the program must not wait for that.
                    s.ask(Ask::Seen { id, pipe, to: end }, vec![]);
                }
            }
            Say::End { id, pipe } => {
                if let Some(p) = s.programs.get_mut(&id) {
                    p.tail(pipe).to = None;
                }
                s.settle(&id);
            }
            Say::Exit { id, code } => {
                if let Some(p) = s.programs.get(&id) {
                    p.exit.send_replace(Some(code));
                }
                s.settle(&id);
            }
        }
    }

    /// Asks something that has an answer.
    async fn answer(&self, ask: Ask) -> Result<(Say, Vec<u8>), SshError> {
        let (tx, rx) = oneshot::channel();
        {
            let mut s = self.state.lock().unwrap();
            let n = s.ask(ask, vec![]).ok_or_else(lost)?;
            s.waiting.insert(n, tx);
        }
        rx.await.map_err(|_| lost())
    }

    /// Starts a program on the host.
    pub async fn start(self: &Arc<Self>, start: Start) -> Result<Program, SshError> {
        let id = format!("{}-{}", self.owner, Uuid::now_v7());
        let mut program = self.follow(&id, start.terminal.is_some());
        let ask = Ask::Start {
            id: id.clone(),
            start,
        };
        match self.answer_about(&id, ask).await {
            Ok((Say::Started { pid, .. }, _)) => {
                program.control.pid = pid.filter(|_| self.here);
                Ok(program)
            }
            Ok(_) => Err(SshError::Helper("another answer".into())),
            Err(e) => {
                // It may have started all the same.
                if !matches!(e, SshError::Io(_)) {
                    self.state.lock().unwrap().strays.push(id);
                }
                Err(e)
            }
        }
    }

    /// Takes up a program an earlier run of the app started.
    pub async fn rejoin(self: &Arc<Self>, it: &Listed) -> Result<Rejoined, SshError> {
        let id = it.id.clone();
        let mut program = self.follow(&id, false);
        program.control.pid = it.pid.filter(|_| self.here);
        let ask = Ask::Rejoin { id: id.clone() };
        match self.answer_about(&id, ask).await? {
            (
                Say::Rejoined {
                    terminal, out, err, ..
                },
                screen,
            ) => {
                (program.out.at, program.err.at) = (out, err);
                Ok(Rejoined {
                    program,
                    screen,
                    terminal,
                })
            }
            _ => Err(SshError::Helper("another answer".into())),
        }
    }

    /// Hears what the program `id` says from now on: its first output may come right behind the
    /// answer to what is asked next. A terminal has one output.
    fn follow(self: &Arc<Self>, id: &str, terminal: bool) -> Program {
        let ((out_to, out), (err_to, err)) = (mpsc::unbounded_channel(), mpsc::unbounded_channel());
        let (exit, ended) = watch::channel(None);
        let remote = Remote {
            out: Tail {
                at: 0,
                to: Some(out_to),
            },
            err: Tail {
                at: 0,
                to: (!terminal).then_some(err_to),
            },
            exit,
            typed_from: 0,
            typed: vec![],
            input_ended: false,
        };
        let mut s = self.state.lock().unwrap();
        s.programs.insert(id.into(), remote);
        let control = Control {
            id: id.into(),
            pid: None,
            helper: self.clone(),
            ended,
        };
        let output = |pipe, from| Output {
            control: control.clone(),
            pipe,
            from,
            at: 0,
        };
        Program {
            out: output(Pipe::Out, out),
            err: output(Pipe::Err, err),
            control,
        }
    }

    /// Asks something about the program `id`, which is not followed any more when that fails.
    async fn answer_about(&self, id: &str, ask: Ask) -> Result<(Say, Vec<u8>), SshError> {
        let failed = match self.answer(ask).await {
            Ok((
                Say::Failed {
                    missing: true, why, ..
                },
                _,
            )) => SshError::Io(std::io::Error::new(std::io::ErrorKind::NotFound, why)),
            Ok((Say::Failed { why, .. }, _)) => SshError::Io(std::io::Error::other(why)),
            Ok(said) => return Ok(said),
            Err(e) => e,
        };
        self.state.lock().unwrap().programs.remove(id);
        Err(failed)
    }

    /// Ends a program of an earlier run of the app that nobody wants any more.
    pub fn discard(&self, id: &str) {
        let mut s = self.state.lock().unwrap();
        s.ask(Ask::Kill { id: id.into() }, vec![]);
        s.ask(Ask::Forget { id: id.into() }, vec![]);
    }

    /// Ends it, with all it runs.
    pub async fn quit(&self) -> Result<(), SshError> {
        self.answer(Ask::Quit).await.map(|_| ())
    }

    /// Every program on the host, also those of an earlier run of the app.
    pub async fn list(&self) -> Result<Vec<Listed>, SshError> {
        match self.answer(Ask::List).await?.0 {
            Say::Programs { all, .. } => Ok(all),
            _ => Err(SshError::Helper("another answer".into())),
        }
    }
}

impl Helper {
    /// The programs this app started there, also in an earlier run.
    pub async fn ours(&self) -> Result<Vec<Listed>, SshError> {
        let mut all = self.list().await?;
        all.retain(|it| self.is_ours(&it.id));
        Ok(all)
    }
}

impl Remote {
    /// One of its outputs.
    fn tail(&mut self, pipe: Pipe) -> &mut Tail {
        match pipe {
            Pipe::Out => &mut self.out,
            Pipe::Err => &mut self.err,
        }
    }
}

/// A program on a host. It goes on when this is dropped.
pub struct Program {
    pub control: Control,
    pub out: Output,
    pub err: Output,
}

/// One output of a program on a host.
pub struct Output {
    control: Control,
    pipe: Pipe,
    from: mpsc::UnboundedReceiver<Piece>,
    /// Where in the whole it starts.
    pub at: u64,
}

impl Output {
    /// The next piece; None at its end. The program waits when it is far ahead.
    pub async fn read(&mut self) -> Option<Vec<u8>> {
        let (to, bytes) = self.from.recv().await?;
        let (id, pipe) = (self.control.id.clone(), self.pipe);
        self.control.ask(Ask::Seen { id, pipe, to });
        Some(bytes)
    }

    /// All of it, for a reader that says itself what it has [`Control::seen`].
    pub fn into_reader(self) -> impl AsyncRead + Send + Unpin {
        Pieces {
            from: self.from,
            rest: std::io::Cursor::default(),
        }
    }
}

/// The pieces of an output as one stream.
struct Pieces {
    from: mpsc::UnboundedReceiver<Piece>,
    rest: std::io::Cursor<Vec<u8>>,
}

impl AsyncRead for Pieces {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        while self.rest.position() == self.rest.get_ref().len() as u64 {
            match ready!(self.from.poll_recv(cx)) {
                Some((_, bytes)) => self.rest = std::io::Cursor::new(bytes),
                None => return Poll::Ready(Ok(())),
            }
        }
        Pin::new(&mut self.rest).poll_read(cx, buf)
    }
}

/// The hold on a program on a host.
#[derive(Clone)]
pub struct Control {
    pub id: String,
    /// Its process, when it runs on this computer.
    pub pid: Option<i32>,
    helper: Arc<Helper>,
    ended: watch::Receiver<Option<Option<i32>>>,
}

impl std::fmt::Debug for Control {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "program {}", self.id)
    }
}

impl Control {
    /// Asks something without an answer; false without a line.
    fn ask(&self, ask: Ask) -> bool {
        self.helper.state.lock().unwrap().ask(ask, vec![]).is_some()
    }

    /// Sends input, now or when the line is back.
    pub fn write(&self, bytes: &[u8]) {
        let mut s = self.helper.state.lock().unwrap();
        let Some(p) = s.programs.get_mut(&self.id) else {
            return;
        };
        let at = p.typed_from + p.typed.len() as u64;
        p.typed.extend_from_slice(bytes);
        let id = self.id.clone();
        s.ask(Ask::Input { id, at }, bytes.into());
    }

    /// Its output was dealt with up to `to`: the next run of the app gets what follows.
    pub fn seen(&self, pipe: Pipe, to: u64) {
        let id = self.id.clone();
        self.ask(Ask::Seen { id, pipe, to });
    }

    /// No more input comes.
    pub fn end_input(&self) {
        let mut s = self.helper.state.lock().unwrap();
        // One that is over needs no telling.
        let Some(p) = s.programs.get_mut(&self.id) else {
            return;
        };
        p.input_ended = true;
        let id = self.id.clone();
        s.ask(Ask::EndInput { id }, vec![]);
    }

    /// Gives its terminal another size.
    pub fn resize(&self, cols: u16, rows: u16) {
        let id = self.id.clone();
        self.ask(Ask::Resize { id, cols, rows });
    }

    /// Ends it and all it started, now or when the line is back.
    pub fn kill(&self) {
        let id = self.id.clone();
        if !self.ask(Ask::Kill { id: id.clone() }) {
            self.helper.state.lock().unwrap().strays.push(id);
        }
    }

    /// How it ended; None while it runs. The code is None when a signal ended it, or the host did.
    pub fn exit(&self) -> Option<Option<i32>> {
        *self.ended.borrow()
    }

    /// Waits for its end.
    pub async fn wait(&self) -> Option<i32> {
        let mut ended = self.ended.clone();
        let ended = ended.wait_for(Option::is_some).await;
        ended.ok().and_then(|code| (*code).flatten())
    }
}

/// Its input. Only shutting it down ends it there; dropped, it stays open.
impl AsyncWrite for Control {
    fn poll_write(
        self: Pin<&mut Self>,
        _: &mut Context<'_>,
        bytes: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        self.write(bytes);
        Poll::Ready(Ok(bytes.len()))
    }
    fn poll_flush(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Poll::Ready(Ok(()))
    }
    fn poll_shutdown(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        self.end_input();
        Poll::Ready(Ok(()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::AsyncWriteExt;

    #[tokio::test]
    async fn an_answer_is_heard_when_the_other_side_stopped_listening() {
        let (from, mut say) = tokio::io::duplex(1024);
        let (to, mut asked) = tokio::io::duplex(1024);
        say.write_all(proto::GREETING).await.unwrap();
        let hello = Say::Hello {
            version: VERSION,
            home: String::new(),
        };
        proto::write(&mut say, &hello, b"").await.unwrap();
        let helper = Arc::new(Helper::here());
        let line = Line {
            from: Box::new(from),
            to: Box::new(to),
            ssh: None,
        };
        tokio::spawn(helper.join(line).await.unwrap());
        let quit = tokio::spawn({
            let helper = helper.clone();
            async move { helper.quit().await }
        });
        let re = loop {
            let (Numbered { n, ask }, _) = proto::read(&mut asked).await.unwrap().unwrap();
            if ask == Ask::Quit {
                break n;
            }
        };
        // It ends: what the app still asks fails, and its answer comes a moment later.
        drop(asked);
        helper.discard("gone");
        tokio::time::sleep(Duration::from_millis(50)).await;
        proto::write(&mut say, &Say::Done { re }, b"")
            .await
            .unwrap();
        quit.await.unwrap().unwrap();
    }
}
