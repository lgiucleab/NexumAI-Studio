//! Running Jupyter notebooks (Phase 4 §6.5.8): the Pythons on this computer, and a kernel per
//! notebook, driven through `bridge.py`. Only a Python the user already has is run, only for a
//! notebook the user said yes to (the frontend asks), and nothing is installed without a click.
//! Follows Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

pub mod commands;

use crate::adapters::discovery;
use crate::process::{output_within, spawn_tree};
use serde::{Deserialize, Serialize};
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc;

/// The script that runs the kernel.
const BRIDGE: &str = include_str!("bridge.py");
/// Prints where a Python is and its version.
const PROBE: &str = "import sys, platform; print(sys.executable); print(platform.python_version())";
/// How long a Python may take to say its version.
const PROBE_LIMIT: Duration = Duration::from_secs(10);
/// How long a kernel may take to start.
const START_LIMIT: Duration = Duration::from_secs(90);
/// How long a download and install may take.
const INSTALL_LIMIT: Duration = Duration::from_secs(600);
/// How long a kernel may take to close by itself.
const CLOSE_LIMIT: Duration = Duration::from_secs(5);
/// How much of what a program said about its failure is kept.
const MAX_DETAIL: usize = 4000;
/// The folders where a project keeps its own Python.
const ENV_DIRS: [&str; 2] = [".venv", ".conda"];

/// A Python that can run a notebook.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct Python {
    pub path: PathBuf,
    /// Its environment's folder, or the program's name.
    pub name: String,
    pub version: Option<String>,
    /// It is in the project's folder.
    pub project: bool,
}

/// How starting a kernel went.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum KernelStart {
    Ready {
        id: String,
    },
    /// This Python has no `ipykernel`; `managed` when pip may not install into it either.
    Missing {
        managed: bool,
    },
    Failed {
        detail: String,
    },
}

/// What a running kernel tells.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum KernelFrame {
    /// A piece of the running cell's output: a Jupyter message's type and content.
    Output {
        kind: String,
        content: serde_json::Value,
    },
    /// The cell ended.
    Done { status: String, count: Option<u32> },
    /// The kernel died.
    Exit { detail: String },
}

/// The bridge's first line.
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Hello {
    Ready,
    Missing { managed: bool },
}

/// What the frontend asks of a running kernel.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum KernelCommand {
    Execute { code: String },
    Interrupt,
}

/// A running kernel. Dropping it closes the kernel.
pub struct Kernel(mpsc::UnboundedSender<KernelCommand>);

impl Kernel {
    /// Sends a command; a kernel that has died has already said so.
    pub fn send(&self, command: KernelCommand) {
        let _ = self.0.send(command);
    }
}

/// The end of what a program printed, as text.
fn tail(bytes: &[u8]) -> String {
    let from = bytes.len().saturating_sub(MAX_DETAIL);
    String::from_utf8_lossy(&bytes[from..]).trim().to_owned()
}

/// Starts a kernel in `python`, working in `cwd`. `on_frame` hears what it says from then on.
pub async fn start(
    python: &Path,
    cwd: &Path,
    env: &[(&str, &OsStr)],
    on_frame: impl Fn(KernelFrame) + Send + 'static,
) -> Result<Kernel, KernelStart> {
    let failed = |detail: String| KernelStart::Failed { detail };
    let mut cmd = Command::new(python);
    cmd.args(["-c", BRIDGE])
        .current_dir(cwd)
        .envs(env.iter().copied())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = spawn_tree(cmd).map_err(|e| failed(e.to_string()))?;
    let (Some(mut stdin), Some(stdout), Some(mut stderr)) = (
        child.stdin().take(),
        child.stdout().take(),
        child.stderr().take(),
    ) else {
        return Err(failed(String::new()));
    };
    // The end of what it says on stderr: the reason, if it dies.
    let said = Arc::new(Mutex::new(Vec::new()));
    let keep = said.clone();
    let reading = tokio::spawn(async move {
        let mut piece = [0; 4096];
        while let Ok(n @ 1..) = stderr.read(&mut piece).await {
            let mut all = keep.lock().unwrap_or_else(PoisonError::into_inner);
            all.extend_from_slice(&piece[..n]);
            let extra = all.len().saturating_sub(MAX_DETAIL);
            all.drain(..extra);
        }
    });
    let why = move || tail(&said.lock().unwrap_or_else(PoisonError::into_inner));

    let mut lines = BufReader::new(stdout).lines();
    let hello = tokio::time::timeout(START_LIMIT, lines.next_line()).await;
    match hello {
        Ok(Ok(Some(line))) => match serde_json::from_str(&line) {
            Ok(Hello::Ready) => {}
            Ok(Hello::Missing { managed }) => return Err(KernelStart::Missing { managed }),
            Err(e) => return Err(failed(e.to_string())),
        },
        Ok(_) => {
            let _ = tokio::time::timeout(CLOSE_LIMIT, reading).await;
            return Err(failed(why()));
        }
        Err(_) => {
            let _ = child.start_kill();
            return Err(failed(why()));
        }
    }

    let (tx, mut rx) = mpsc::unbounded_channel::<KernelCommand>();
    tokio::spawn(async move {
        loop {
            tokio::select! {
                command = rx.recv() => {
                    let Some(command) = command else { break };
                    let mut line = serde_json::to_vec(&command).unwrap_or_default();
                    line.push(b'\n');
                    // A dead kernel is told by the end of its output.
                    let _ = stdin.write_all(&line).await;
                }
                line = lines.next_line() => match line {
                    Ok(Some(line)) => {
                        if let Ok(frame) = serde_json::from_str(&line) {
                            on_frame(frame);
                        }
                    }
                    _ => {
                        let _ = tokio::time::timeout(CLOSE_LIMIT, reading).await;
                        on_frame(KernelFrame::Exit { detail: why() });
                        break;
                    }
                }
            }
        }
        // The end of its input tells the bridge to close the kernel.
        drop(stdin);
        if tokio::time::timeout(CLOSE_LIMIT, child.wait())
            .await
            .is_err()
        {
            let _ = child.start_kill();
            let _ = child.wait().await;
        }
    });
    Ok(Kernel(tx))
}

/// The Python of the environment in `env`, if there is one.
fn python_in(env: &Path) -> Option<PathBuf> {
    let names: &[&str] = if cfg!(windows) {
        // Conda keeps it at the environment's root there.
        &["Scripts/python.exe", "python.exe"]
    } else {
        &["bin/python"]
    };
    names.iter().map(|n| env.join(n)).find(|p| p.is_file())
}

/// The folder of the environment `python` belongs to.
fn env_of(python: &Path) -> Option<&Path> {
    python
        .ancestors()
        .skip(1)
        .take(2)
        .find(|d| d.join("pyvenv.cfg").is_file() || d.join("conda-meta").is_dir())
}

/// What to call `python`: its environment's folder, else the program itself.
fn name_of(python: &Path) -> String {
    let named = env_of(python).unwrap_or(python);
    named
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}

/// The version an environment's `pyvenv.cfg` states.
fn written_version(env: &Path) -> Option<String> {
    let path = env.join("pyvenv.cfg");
    // A repository could link it to something endless.
    let small = std::fs::metadata(&path).is_ok_and(|m| m.is_file() && m.len() < 64 * 1024);
    let text = small
        .then(|| std::fs::read_to_string(&path).ok())
        .flatten()?;
    text.lines().find_map(|l| {
        let (key, value) = l.split_once('=')?;
        let value = value.trim();
        (matches!(key.trim(), "version" | "version_info")
            && value.starts_with(|c: char| c.is_ascii_digit()))
        .then(|| value.split('.').take(3).collect::<Vec<_>>().join("."))
    })
}

/// Asks a Python where it is and its version, by running it. None when it doesn't work.
async fn probe(program: &Path, args: &[&str]) -> Option<(PathBuf, String)> {
    let mut cmd = Command::new(program);
    cmd.args(args).args(["-I", "-c", PROBE]);
    let out = output_within(cmd, None, PROBE_LIMIT).await.ok()?;
    let text = String::from_utf8(out.stdout).ok()?;
    let mut lines = text.lines();
    let (path, version) = (lines.next()?, lines.next()?);
    (out.status.success() && !path.is_empty()).then(|| (path.into(), version.into()))
}

/// The Python at `path`, by running it.
pub async fn describe(path: &Path) -> Option<Python> {
    let (path, version) = probe(path, &[]).await?;
    Some(Python {
        name: name_of(&path),
        path,
        version: Some(version),
        project: false,
    })
}

/// The project's own Pythons, from the notebook's folder up to `root`, then the computer's.
/// The project's are only looked at, never run: the repository may have brought them.
pub async fn pythons(root: &Path, folder: &Path) -> Vec<Python> {
    let mut found: Vec<Python> = folder
        .ancestors()
        .take_while(|d| d.starts_with(root))
        .flat_map(|d| ENV_DIRS.map(|e| d.join(e)))
        .filter_map(|env| {
            Some(Python {
                path: python_in(&env)?,
                name: env.file_name()?.to_string_lossy().into_owned(),
                version: written_version(&env),
                project: true,
            })
        })
        .collect();
    let programs: &[(&str, &[&str])] = if cfg!(windows) {
        &[("py", &["-3"]), ("python", &[])]
    } else {
        &[("python3", &[]), ("python", &[])]
    };
    for (name, args) in programs {
        let Some(program) = discovery::find_program(name, None) else {
            continue;
        };
        if asks_to_install(&program) {
            continue;
        }
        if let Some((path, version)) = probe(&program, args).await
            && !found.iter().any(|p| p.path == path)
        {
            found.push(Python {
                name: match env_of(&path) {
                    Some(_) => name_of(&path),
                    None => "Python".into(),
                },
                path,
                version: Some(version),
                project: false,
            });
        }
    }
    found
}

/// macOS ships a `python3` that only opens a window offering Apple's developer tools until they
/// are installed.
fn asks_to_install(program: &Path) -> bool {
    cfg!(target_os = "macos")
        && program == Path::new("/usr/bin/python3")
        && !Path::new("/Library/Developer/CommandLineTools/usr/bin/python3").exists()
        && !Path::new("/Applications/Xcode.app").exists()
}

/// Runs a Python with `args`; the error is what it said.
async fn run(python: &Path, args: &[&OsStr], limit: Duration) -> Result<(), String> {
    let mut cmd = Command::new(python);
    cmd.args(args);
    let out = output_within(cmd, None, limit)
        .await
        .map_err(|e| e.to_string())?;
    if out.status.success() {
        return Ok(());
    }
    let why = [tail(&out.stderr), tail(&out.stdout), out.status.to_string()];
    Err(why.into_iter().find(|s| !s.is_empty()).unwrap_or_default())
}

/// Installs `ipykernel` into `python` with pip, from PyPI. Only on the user's click.
pub async fn install(python: &Path) -> Result<(), String> {
    let pip = ["-m", "pip", "install", "ipykernel"].map(OsStr::new);
    if let Err(e) = run(python, &pip, INSTALL_LIMIT).await {
        // Environments made by uv have no pip; Python brings one.
        if !e.contains("No module named pip") {
            return Err(e);
        }
        run(python, &["-m", "ensurepip"].map(OsStr::new), INSTALL_LIMIT).await?;
        run(python, &pip, INSTALL_LIMIT).await?;
    }
    // pip may succeed with a part that doesn't load on this computer.
    let check = ["-c", "import ipykernel, jupyter_client.manager"].map(OsStr::new);
    run(python, &check, PROBE_LIMIT).await
}

/// Makes `.venv` in `root` with `python` (or takes the one there) and installs `ipykernel` in it.
pub async fn make_env(python: &Path, root: &Path) -> Result<Python, String> {
    let env = root.join(".venv");
    if python_in(&env).is_none() {
        let args = [OsStr::new("-m"), OsStr::new("venv"), env.as_os_str()];
        run(python, &args, INSTALL_LIMIT).await?;
    }
    let path = python_in(&env).ok_or_else(|| format!("{} has no Python", env.display()))?;
    install(&path).await?;
    Ok(Python {
        name: name_of(&path),
        version: written_version(&env),
        path,
        project: true,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// Stand-ins for `ipykernel` and `jupyter_client`: enough to run the bridge without either.
    /// The "kernel" evaluates the code in the bridge's own process.
    const FAKE_CLIENT: &str = r#"
import os, threading
class KernelManager:
    def start_kernel(self): self.alive = True
    def is_alive(self): return self.alive
    def cleanup_resources(self): pass
    def shutdown_kernel(self, now): open(os.environ["CLOSED"], "w").close()
    def interrupt_kernel(self): self.stopped.set()
    def client(self):
        self.stopped = threading.Event()
        return Client(self)
class Client:
    def __init__(self, manager): self.manager = manager
    def start_channels(self): pass
    def wait_for_ready(self, timeout): print("noise on stdout")
    def execute_interactive(self, code, allow_stdin, output_hook):
        def out(kind, **content):
            output_hook({"header": {"msg_type": kind}, "content": content})
        out("status", execution_state="busy")
        if code == "wait":
            self.manager.stopped.wait(20)
            out("error", ename="KeyboardInterrupt", evalue="", traceback=[])
            return {"content": {"status": "error", "execution_count": 2}}
        if code == "die":
            import sys; print("out of memory", file=sys.stderr)
            self.manager.alive = False
            threading.Event().wait()
        if code == "flood":
            for _ in range(6): out("stream", name="stdout", text="x" * 1024 * 1024)
        else:
            out("stream", name="stdout", text=code + " é")
        return {"content": {"status": "ok", "execution_count": 1}}
"#;

    /// A Python of this computer, if it has one.
    fn python() -> Option<PathBuf> {
        ["python3", "python"]
            .iter()
            .filter_map(|n| discovery::find_program(n, None))
            .find(|p| !asks_to_install(p))
    }

    /// The next frame, or a failed test.
    async fn next(rx: &mut mpsc::UnboundedReceiver<KernelFrame>) -> KernelFrame {
        tokio::time::timeout(Duration::from_secs(20), rx.recv())
            .await
            .unwrap()
            .unwrap()
    }

    #[tokio::test]
    async fn a_kernel_runs_cells_is_interrupted_and_closes_or_dies() {
        let Some(python) = python() else { return };
        let t = tempfile::tempdir().unwrap();
        let (libs, cwd) = (t.path().join("libs"), t.path().join("work"));
        fs::create_dir_all(libs.join("jupyter_client")).unwrap();
        fs::create_dir_all(&cwd).unwrap();
        fs::write(libs.join("ipykernel.py"), "").unwrap();
        fs::write(libs.join("jupyter_client/__init__.py"), "").unwrap();
        fs::write(
            libs.join("jupyter_client/kernelspec.py"),
            "def KernelSpec(**k): return k",
        )
        .unwrap();
        fs::write(libs.join("jupyter_client/manager.py"), FAKE_CLIENT).unwrap();
        // A file of the project named like a module the bridge needs is not that module.
        fs::write(cwd.join("queue.py"), "raise SystemExit(3)").unwrap();
        let closed = t.path().join("closed");
        let env = [
            ("PYTHONPATH", libs.as_os_str()),
            ("CLOSED", closed.as_os_str()),
        ];
        let begin = async || {
            let (tx, rx) = mpsc::unbounded_channel();
            let kernel = start(&python, &cwd, &env, move |f| {
                let _ = tx.send(f);
            })
            .await;
            (kernel.map_err(|e| format!("{e:?}")).unwrap(), rx)
        };
        let run = |code: &str| KernelCommand::Execute { code: code.into() };
        let done = |status: &str, count| KernelFrame::Done {
            status: status.into(),
            count: Some(count),
        };

        let (kernel, mut rx) = begin().await;
        kernel.send(run("print"));
        let KernelFrame::Output { kind, content } = next(&mut rx).await else {
            panic!("no output")
        };
        assert_eq!(
            (kind.as_str(), &content["text"]),
            ("stream", &"print é".into())
        );
        assert_eq!(next(&mut rx).await, done("ok", 1));

        kernel.send(run("wait"));
        kernel.send(KernelCommand::Interrupt);
        assert!(matches!(next(&mut rx).await, KernelFrame::Output { kind, .. } if kind == "error"));
        assert_eq!(next(&mut rx).await, done("error", 2));

        // Past the limit the rest of a cell's output is dropped, and the cell still ends.
        kernel.send(run("flood"));
        for _ in 0..3 {
            assert!(matches!(next(&mut rx).await, KernelFrame::Output { .. }));
        }
        assert_eq!(next(&mut rx).await, done("ok", 1));

        // Letting go of it closes it, and that is no death to tell.
        drop(kernel);
        assert!(rx.recv().await.is_none());
        assert!(closed.exists());

        let (kernel, mut rx) = begin().await;
        kernel.send(run("die"));
        let KernelFrame::Exit { detail } = next(&mut rx).await else {
            panic!("not told")
        };
        assert!(detail.ends_with("out of memory"), "{detail}");
    }

    #[tokio::test]
    async fn a_python_without_ipykernel_says_so_and_a_broken_one_says_why() {
        let Some(python) = python() else { return };
        let t = tempfile::tempdir().unwrap();
        // Hides any installed one.
        fs::write(t.path().join("ipykernel.py"), "raise ImportError").unwrap();
        let env = [("PYTHONPATH", t.path().as_os_str())];
        let got = start(&python, t.path(), &env, |_| {}).await.err();
        assert!(matches!(got, Some(KernelStart::Missing { .. })), "{got:?}");
        let got = start(&t.path().join("none"), t.path(), &[], |_| {})
            .await
            .err();
        assert!(matches!(got, Some(KernelStart::Failed { detail }) if !detail.is_empty()));
    }

    #[tokio::test]
    async fn the_projects_pythons_come_first_and_are_not_run() {
        let t = tempfile::tempdir().unwrap();
        let folder = t.path().join("a/b");
        fs::create_dir_all(&folder).unwrap();
        let make = |at: &Path, cfg: &str| {
            let bin = if cfg!(windows) { "Scripts" } else { "bin" };
            let exe = if cfg!(windows) {
                "python.exe"
            } else {
                "python"
            };
            fs::create_dir_all(at.join(bin)).unwrap();
            // Not a program: running it would fail, and it would not be listed.
            fs::write(at.join(bin).join(exe), "").unwrap();
            fs::write(at.join("pyvenv.cfg"), cfg).unwrap();
        };
        make(&folder.join(".venv"), "home = /x\nversion = 3.12.4\n");
        make(&t.path().join(".venv"), "version_info = 3.11.2.final.0\n");
        // Outside the project: none of its business.
        let root = t.path().join("a");
        let of = |list: Vec<Python>| {
            list.into_iter()
                .filter(|p| p.project)
                .map(|p| (p.name, p.version.unwrap_or_default()))
                .collect::<Vec<_>>()
        };
        let one = (".venv".to_string(), "3.12.4".to_string());
        assert_eq!(
            of(pythons(&root, &folder).await),
            std::slice::from_ref(&one)
        );
        let two = (".venv".to_string(), "3.11.2".to_string());
        assert_eq!(of(pythons(t.path(), &folder).await), [one, two]);
    }

    /// The real thing, in a Python that has `ipykernel`: `NEXUM_PYTHON=… cargo test -- --ignored`.
    #[tokio::test]
    #[ignore = "needs a Python with ipykernel in NEXUM_PYTHON"]
    async fn spike_notebook_kernel() {
        let python = PathBuf::from(std::env::var_os("NEXUM_PYTHON").expect("NEXUM_PYTHON"));
        let t = tempfile::tempdir().unwrap();
        let (tx, mut rx) = mpsc::unbounded_channel();
        let kernel = start(&python, t.path(), &[], move |f| {
            let _ = tx.send(f);
        })
        .await
        .map_err(|e| format!("{e:?}"))
        .unwrap();
        let run = |code: &str| kernel.send(KernelCommand::Execute { code: code.into() });
        run("x = 20\nprint('hi')\nx + 1");
        loop {
            match next(&mut rx).await {
                KernelFrame::Done { status, count } => {
                    assert_eq!((status.as_str(), count), ("ok", Some(1)));
                    break;
                }
                KernelFrame::Output { kind, content } if kind == "execute_result" => {
                    assert_eq!(content["data"]["text/plain"], "21");
                }
                f => assert!(matches!(f, KernelFrame::Output { .. }), "{f:?}"),
            }
        }
        run("import time\ntime.sleep(60)");
        tokio::time::sleep(Duration::from_secs(1)).await;
        kernel.send(KernelCommand::Interrupt);
        assert!(matches!(next(&mut rx).await, KernelFrame::Output { kind, .. } if kind == "error"));
        assert!(
            matches!(next(&mut rx).await, KernelFrame::Done { status, .. } if status == "error")
        );
        run("import os; os._exit(7)");
        assert!(matches!(next(&mut rx).await, KernelFrame::Exit { .. }));
    }
}
