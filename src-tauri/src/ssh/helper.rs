//! Talking to the helper on a host (Phase 4 §6.8.3). One [`Helper`] lives as long as the app wants
//! the host, over one line after another: when a line drops, programs go on there, and the next
//! line continues exactly where the last one stopped.

use super::SshError;
use super::link::Line;
use nexum_helper::proto::{self, Ask, Listed, Numbered, Pipe, Say, Start, VERSION};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot, watch};
use uuid::Uuid;

/// How long the helper may take to say hello: it may have to start first.
const HELLO_LIMIT: Duration = Duration::from_secs(30);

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
    waiting: HashMap<u64, oneshot::Sender<Say>>,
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
            Ok(Ok(Some((Say::Hello { version, home }, _)))) if version == VERSION => {
                *self.home.lock().unwrap() = home;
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
                        return;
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
    }

    /// Takes in what the helper says.
    fn hear(&self, say: Say, bytes: Vec<u8>) {
        let mut s = self.state.lock().unwrap();
        match say {
            Say::Hello { .. } | Say::Attached { .. } => {}
            Say::Done { re } | Say::Programs { re, .. } => {
                if let Some(w) = s.waiting.remove(&re) {
                    let _ = w.send(say);
                }
            }
            Say::Failed {
                re,
                missing,
                ref why,
            } => {
                if let Some(w) = s.waiting.remove(&re) {
                    let _ = w.send(say);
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
    async fn answer(&self, ask: Ask) -> Result<Say, SshError> {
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
        let id = Uuid::now_v7().to_string();
        let ((out_to, out), (err_to, err)) = (mpsc::unbounded_channel(), mpsc::unbounded_channel());
        let (exit, ended) = watch::channel(None);
        let remote = Remote {
            out: Tail {
                at: 0,
                to: Some(out_to),
            },
            // A terminal has one output.
            err: Tail {
                at: 0,
                to: start.terminal.is_none().then_some(err_to),
            },
            exit,
            typed_from: 0,
            typed: vec![],
            input_ended: false,
        };
        // Before the ask: its first output may come right behind the answer.
        self.state
            .lock()
            .unwrap()
            .programs
            .insert(id.clone(), remote);
        let said = self
            .answer(Ask::Start {
                id: id.clone(),
                start,
            })
            .await;
        let failed = match said {
            Ok(Say::Done { .. }) => {
                return Ok(Program {
                    id,
                    helper: self.clone(),
                    out,
                    err,
                    ended,
                });
            }
            Ok(Say::Failed {
                missing: true, why, ..
            }) => SshError::Io(std::io::Error::new(std::io::ErrorKind::NotFound, why)),
            Ok(Say::Failed { why, .. }) => SshError::Helper(why),
            Ok(_) => SshError::Helper("another answer".into()),
            Err(e) => {
                self.state.lock().unwrap().strays.push(id.clone());
                e
            }
        };
        self.state.lock().unwrap().programs.remove(&id);
        Err(failed)
    }

    /// Every program on the host, also those of an earlier run of the app.
    pub async fn list(&self) -> Result<Vec<Listed>, SshError> {
        match self.answer(Ask::List).await? {
            Say::Programs { all, .. } => Ok(all),
            _ => Err(SshError::Helper("another answer".into())),
        }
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
    pub id: String,
    helper: Arc<Helper>,
    out: mpsc::UnboundedReceiver<Piece>,
    err: mpsc::UnboundedReceiver<Piece>,
    ended: watch::Receiver<Option<Option<i32>>>,
}

impl Program {
    /// The next output of `pipe`; None at its end. The program waits when it is far ahead.
    pub async fn read(&mut self, pipe: Pipe) -> Option<Vec<u8>> {
        let from = match pipe {
            Pipe::Out => &mut self.out,
            Pipe::Err => &mut self.err,
        };
        let (to, bytes) = from.recv().await?;
        let id = self.id.clone();
        self.helper
            .state
            .lock()
            .unwrap()
            .ask(Ask::Seen { id, pipe, to }, vec![]);
        Some(bytes)
    }

    /// Sends input, now or when the line is back.
    pub fn write(&self, bytes: &[u8]) {
        let mut s = self.helper.state.lock().unwrap();
        let Some(p) = s.programs.get_mut(&self.id) else {
            return;
        };
        let at = p.typed_from + p.typed.len() as u64;
        p.typed.extend_from_slice(bytes);
        s.ask(
            Ask::Input {
                id: self.id.clone(),
                at,
            },
            bytes.into(),
        );
    }

    /// No more input comes.
    pub fn end_input(&self) {
        let mut s = self.helper.state.lock().unwrap();
        if let Some(p) = s.programs.get_mut(&self.id) {
            p.input_ended = true;
        }
        s.ask(
            Ask::EndInput {
                id: self.id.clone(),
            },
            vec![],
        );
    }

    /// Gives its terminal another size.
    pub fn resize(&self, cols: u16, rows: u16) {
        let ask = Ask::Resize {
            id: self.id.clone(),
            cols,
            rows,
        };
        self.helper.state.lock().unwrap().ask(ask, vec![]);
    }

    /// Ends it and all it started, now or when the line is back.
    pub fn kill(&self) {
        let id = self.id.clone();
        let mut s = self.helper.state.lock().unwrap();
        if s.ask(Ask::Kill { id: id.clone() }, vec![]).is_none() {
            s.strays.push(id);
        }
    }

    /// Waits for its end; None when a signal ended it, or the host did.
    pub async fn wait(&mut self) -> Option<i32> {
        let ended = self.ended.wait_for(Option::is_some).await;
        ended.ok().and_then(|code| (*code).flatten())
    }
}
