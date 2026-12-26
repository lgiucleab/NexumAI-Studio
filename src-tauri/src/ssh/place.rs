//! Folders on a host (Phase 4 §6.8.4). One is a path like any other in the app,
//! `/nexum-ssh/<host>/home/me/code`, and a program started in it runs on that host. Nothing is
//! ever at such a path on this computer, so code that does not know about hosts finds nothing
//! there, instead of a file of this computer's with the same name.

use super::SshError;
use super::helper::{Control, Helper, Output, Program};
use nexum_helper::proto::Start;
use process_wrap::tokio::ChildWrapper;
use std::collections::HashMap;
use std::ffi::OsStr;
use std::io::{Error, ErrorKind, PipeReader, PipeWriter, Result};
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::process::ExitStatus;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, RwLock};
use tokio::fs::File;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::{ChildStderr, ChildStdin, ChildStdout};
use tokio::sync::watch;
use uuid::Uuid;

/// Above every host's folder. (Windows takes only a path with a drive or a share for absolute.)
pub const ROOT: &str = if cfg!(windows) {
    "//nexum-ssh/"
} else {
    "/nexum-ssh/"
};

/// A host's own folder: the user's home there, for a program started in it.
pub fn root(host: Uuid) -> PathBuf {
    PathBuf::from(format!("{ROOT}{host}"))
}

/// The absolute path `there` on `host`.
pub fn at(host: Uuid, there: &str) -> PathBuf {
    PathBuf::from(format!("{ROOT}{host}{there}"))
}

/// Which host `path` is on, and its path there; None for a path on this computer.
pub fn split(path: &Path) -> Option<(Uuid, String)> {
    let text = path.to_str()?;
    let text = if cfg!(windows) {
        text.replace('\\', "/")
    } else {
        text.into()
    };
    let (host, there) = text.strip_prefix(ROOT)?.split_at_checked(36)?;
    let host = Uuid::parse_str(host).ok()?;
    (there.is_empty() || there.starts_with('/')).then(|| (host, there.into()))
}

/// The host `path` is on.
pub fn host(path: &Path) -> Option<Uuid> {
    split(path).map(|(host, _)| host)
}

/// `path` as a program that runs beside it knows it.
pub fn own(path: &Path) -> PathBuf {
    split(path).map_or_else(|| path.into(), |(_, there)| there.into())
}

/// The path `said` by a program that ran in `dir`, as the app knows it.
pub fn heard(dir: &Path, said: &str) -> PathBuf {
    match host(dir) {
        Some(h) if said.starts_with('/') => at(h, said),
        _ => said.into(),
    }
}

/// Whether there is something at `path`, wherever it is.
pub async fn exists(path: &Path) -> Result<bool> {
    match split(path) {
        None => Ok(path.exists()),
        Some((host, there)) => run(host, "test", &["-e", &there]).await,
    }
}

/// Deletes a folder and all in it, wherever it is.
pub async fn remove_dir_all(path: &Path) -> Result<()> {
    match split(path) {
        None => std::fs::remove_dir_all(path),
        // Never the home folder itself, nor the root.
        Some((_, there)) if there.trim_matches('/').is_empty() => {
            Err(ErrorKind::InvalidInput.into())
        }
        Some((host, there)) => match run(host, "rm", &["-rf", "--", &there]).await? {
            true => Ok(()),
            false => Err(Error::other(format!("could not delete {there}"))),
        },
    }
}

/// Runs a small program in the home folder of `host`: whether it said yes.
async fn run(host: Uuid, program: &str, args: &[&str]) -> Result<bool> {
    let args = args.iter().map(AsRef::as_ref);
    let program = start(host, program.as_ref(), args, [], "", None).await?;
    Ok(program.control.wait().await == Some(0))
}

/// The user's shell on a host: running `command`, or for typing in.
pub fn shell(command: Option<&str>) -> (PathBuf, Vec<std::ffi::OsString>) {
    let mut args = vec!["-c".into()];
    match command {
        None => args.push("exec \"${SHELL:-/bin/sh}\" -l".into()),
        Some(command) => args.extend([
            "exec \"${SHELL:-/bin/sh}\" -l -c \"$1\"".into(),
            "sh".into(),
            command.into(),
        ]),
    }
    ("sh".into(), args)
}

/// Whether agents and terminals on hosts go on while the app is closed. Until the interface has
/// said it, they do: what an earlier run left must not end by mistake.
static KEEPS: AtomicBool = AtomicBool::new(true);

/// Sets whether agents and terminals on hosts go on while the app is closed.
pub fn keep(on: bool) {
    KEEPS.store(on, Ordering::SeqCst);
}

/// Whether they do.
pub fn keeps() -> bool {
    KEEPS.load(Ordering::SeqCst)
}

/// The helpers of the hosts in use.
static HELPERS: LazyLock<RwLock<HashMap<Uuid, Arc<Helper>>>> = LazyLock::new(RwLock::default);

/// Programs started in folders of `host` go to `helper` from now on.
pub fn serve(host: Uuid, helper: Arc<Helper>) {
    HELPERS.write().unwrap().insert(host, helper);
}

/// `host` was removed.
pub fn forget(host: Uuid) {
    HELPERS.write().unwrap().remove(&host);
}

/// The error for a host that is not connected: its kind is `NotConnected`.
fn away() -> Error {
    Error::new(ErrorKind::NotConnected, "the host is not connected")
}

/// The helper of `host`, when it can be asked.
pub fn helper(host: Uuid) -> Result<Arc<Helper>> {
    let helper = HELPERS.read().unwrap().get(&host).cloned();
    helper.filter(|h| h.connected()).ok_or_else(away)
}

/// Waits until every connected host heard what was asked of it so far, but not long.
pub async fn flush() {
    let all: Vec<_> = HELPERS.read().unwrap().values().cloned().collect();
    let heard = futures_util::future::join_all(all.iter().map(|h| h.list()));
    let _ = tokio::time::timeout(std::time::Duration::from_secs(1), heard).await;
}

/// What the helper of `host` is asked to start. `args` and `env` may name folders there as the
/// app does.
pub fn asks<'a>(
    host: Uuid,
    program: &OsStr,
    args: impl IntoIterator<Item = &'a OsStr>,
    env: impl IntoIterator<Item = (&'a OsStr, Option<&'a OsStr>)>,
    cwd: &str,
    terminal: Option<(u16, u16)>,
) -> Start {
    let prefix = format!("{ROOT}{host}");
    let there = |text: &OsStr| {
        let text = text.to_string_lossy();
        if cfg!(windows) && text.contains("nexum-ssh") {
            return text.replace('\\', "/").replace(&prefix, "");
        }
        text.replace(&prefix, "")
    };
    // The host has a PATH of its own, and the app's own variables mean nothing there.
    let ours = |name: &OsStr| {
        let name = name.to_string_lossy();
        name == "PATH" || name == crate::cli::CHAT_VAR || name == crate::cli::DATA_VAR
    };
    Start {
        program: there(program),
        args: args.into_iter().map(there).collect(),
        cwd: (!cwd.is_empty()).then(|| cwd.into()),
        env: env
            .into_iter()
            .filter(|(name, _)| !ours(name))
            .map(|(k, v)| (k.to_string_lossy().into_owned(), v.map(there)))
            .collect(),
        terminal,
        tag: None,
    }
}

/// Starts a program on `host`, as [`asks`] has it; it ends with the app.
pub async fn start<'a>(
    host: Uuid,
    program: &OsStr,
    args: impl IntoIterator<Item = &'a OsStr>,
    env: impl IntoIterator<Item = (&'a OsStr, Option<&'a OsStr>)>,
    cwd: &str,
    terminal: Option<(u16, u16)>,
) -> Result<Program> {
    let start = asks(host, program, args, env, cwd, terminal);
    let helper = helper(host)?;
    helper.start(start).await.map_err(|e| match e {
        SshError::Io(e) => e,
        _ if !helper.connected() => away(),
        e => Error::other(e.to_string()),
    })
}

/// Starts `cmd` on `host`, in the folder `cwd` there. What comes back is used like a program
/// on this computer: its streams are real pipes, which end where the helper's line begins.
pub async fn spawn(
    host: Uuid,
    cwd: &str,
    cmd: &std::process::Command,
) -> Result<Box<dyn ChildWrapper>> {
    let program = start(
        host,
        cmd.get_program(),
        cmd.get_args(),
        cmd.get_envs(),
        cwd,
        None,
    )
    .await?;
    let ((stdin, typed), (stdout, out), (stderr, err)) =
        (std::io::pipe()?, std::io::pipe()?, std::io::pipe()?);
    // The first and third are the app's ends, the second is ours: stdin the other way round.
    let (app_in, app_out, app_err) = (typed, stdout, stderr);
    let control = program.control.clone();
    tokio::spawn(type_into(stdin, program.control));
    tokio::spawn(copy(program.out, out));
    tokio::spawn(copy(program.err, err));
    Ok(Box::new(Remote {
        control,
        stdin: Some(ChildStdin::from_std(Owned::from(app_in).into())?),
        stdout: Some(ChildStdout::from_std(Owned::from(app_out).into())?),
        stderr: Some(ChildStderr::from_std(Owned::from(app_err).into())?),
        left: None,
    }))
}

/// A program that goes on without the app, in the place of a process of the app's own; its streams
/// are taken from it elsewhere. `left` says that the app closes and it goes on.
pub fn kept(control: Control, left: watch::Receiver<bool>) -> Box<dyn ChildWrapper> {
    Box::new(Remote {
        control,
        stdin: None,
        stdout: None,
        stderr: None,
        left: Some(left),
    })
}

/// An open pipe, as the system knows it.
#[cfg(unix)]
type Owned = std::os::fd::OwnedFd;
#[cfg(windows)]
type Owned = std::os::windows::io::OwnedHandle;

/// Hands what the app writes to the program.
async fn type_into(from: PipeReader, to: Control) {
    let mut from = File::from_std(Owned::from(from).into());
    let mut piece = vec![0; 64 * 1024];
    while let Ok(n @ 1..) = from.read(&mut piece).await {
        to.write(&piece[..n]);
    }
    to.end_input();
}

/// Hands what the program prints to the app.
async fn copy(mut from: Output, to: PipeWriter) {
    let mut to = Some(File::from_std(Owned::from(to).into()));
    while let Some(bytes) = from.read().await {
        // Read on when the app has closed its end: the program must not wait for that.
        if let Some(pipe) = &mut to
            && (pipe.write_all(&bytes).await.is_err() || pipe.flush().await.is_err())
        {
            to = None;
        }
    }
}

/// A program on a host, in the place of a process on this computer.
#[derive(Debug)]
struct Remote {
    control: Control,
    stdin: Option<ChildStdin>,
    stdout: Option<ChildStdout>,
    stderr: Option<ChildStderr>,
    /// For one that goes on without the app: whether the app has left it.
    left: Option<watch::Receiver<bool>>,
}

/// An exit code as this system says it; None (a signal, or the host went down) counts as failed.
fn status(code: Option<i32>) -> ExitStatus {
    #[cfg(unix)]
    {
        use std::os::unix::process::ExitStatusExt;
        const KILLED: i32 = 9;
        ExitStatus::from_raw(code.map_or(KILLED, |c| (c & 0xff) << 8))
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::ExitStatusExt;
        ExitStatus::from_raw(code.unwrap_or(1) as u32)
    }
}

impl ChildWrapper for Remote {
    fn inner(&self) -> &dyn ChildWrapper {
        self
    }
    fn inner_mut(&mut self) -> &mut dyn ChildWrapper {
        self
    }
    fn into_inner(self: Box<Self>) -> Box<dyn ChildWrapper> {
        self
    }
    fn stdin(&mut self) -> &mut Option<ChildStdin> {
        &mut self.stdin
    }
    fn stdout(&mut self) -> &mut Option<ChildStdout> {
        &mut self.stdout
    }
    fn stderr(&mut self) -> &mut Option<ChildStderr> {
        &mut self.stderr
    }
    fn id(&self) -> Option<u32> {
        self.control.pid?.try_into().ok()
    }
    fn start_kill(&mut self) -> Result<()> {
        self.control.kill();
        Ok(())
    }
    fn try_wait(&mut self) -> Result<Option<ExitStatus>> {
        Ok(self.control.exit().map(status))
    }
    fn wait(&mut self) -> Pin<Box<dyn Future<Output = Result<ExitStatus>> + Send + '_>> {
        Box::pin(async { Ok(status(self.control.wait().await)) })
    }
    /// Any signal ends it: the helper asks first, then insists.
    #[cfg(unix)]
    fn signal(&self, _: i32) -> Result<()> {
        self.control.kill();
        Ok(())
    }
}

impl Drop for Remote {
    /// As a process on this computer that is killed when dropped.
    fn drop(&mut self) {
        let left = self.left.as_ref().is_some_and(|l| *l.borrow());
        if !left && self.control.exit().is_none() {
            self.control.kill();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_there_is_a_path_of_its_own() {
        let id = Uuid::now_v7();
        let dir = at(id, "/home/me/code");
        assert!(dir.is_absolute());
        assert_eq!(split(&dir), Some((id, "/home/me/code".into())));
        assert_eq!(
            split(&dir.join("src")),
            Some((id, "/home/me/code/src".into()))
        );
        assert_eq!(split(&root(id)), Some((id, String::new())));
        assert_eq!(own(&dir), Path::new("/home/me/code"));
        for here in ["/home/me", "/nexum-ssh/x", "relative", ""] {
            assert_eq!(split(Path::new(here)), None);
            assert_eq!(own(Path::new(here)), Path::new(here));
        }
        assert_eq!(split(Path::new(&format!("{ROOT}{id}x"))), None);
        assert_eq!(heard(&dir, "/home/me"), at(id, "/home/me"));
        assert_eq!(heard(&dir, "src"), Path::new("src"));
        assert_eq!(heard(Path::new("/a"), "/b"), Path::new("/b"));
    }
}
