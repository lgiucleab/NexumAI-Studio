//! The helper's command line. The app runs `nexum-helper connect` over SSH, or `nexum-helper
//! connect <folder>` for the one on this computer; the rest is for the helper itself.

/// `version`, `connect [folder]`, `serve [folder]`, `stop [folder]`, `env`, `files`, `ports` or `reach <port>`.
fn main() -> std::io::Result<()> {
    use nexum_helper::{proto, server};
    let home = std::env::home_dir().ok_or_else(|| std::io::Error::other("no home folder"))?;
    let own = std::env::args_os().nth(2);
    let dir = own.map_or_else(|| server::folder(&home), std::path::PathBuf::from);
    match std::env::args().nth(1).as_deref() {
        Some("version") => {
            println!("{}", proto::VERSION);
            Ok(())
        }
        Some("connect") => {
            let runtime = runtime()?;
            let done = runtime.block_on(server::connect(&dir, || serve_apart(&dir)));
            if let Err(e) = &done {
                eprintln!("{e}");
            }
            // With the runtime still there: dropping it waits for the thread that reads stdin.
            std::process::exit(done.is_err().into())
        }
        Some("serve") => {
            // The app on this computer names its folder, and sends all variables with each program.
            let env = match std::env::args_os().nth(2) {
                Some(_) => std::collections::HashMap::new(),
                #[cfg(unix)]
                None => unix::login_env(),
                // Hosts run Linux or macOS; on Windows they are inside WSL.
                #[cfg(windows)]
                None => std::env::vars().collect(),
            };
            runtime()?.block_on(server::serve(&dir, env, server::IDLE))
        }
        Some("stop") => runtime()?.block_on(server::stop(&dir)),
        #[cfg(unix)]
        Some("env") => unix::print_env(),
        Some("files") => nexum_helper::work::serve(&home),
        Some("ports") => {
            let found = runtime()?.block_on(nexum_helper::ports::list());
            let found = found.map_err(|e| std::io::Error::other(format!("{e:?}")))?;
            println!("{}", serde_json::to_string(&found)?);
            Ok(())
        }
        #[cfg(unix)]
        Some("reach") => {
            let port = std::env::args().nth(2).and_then(|p| p.parse().ok());
            nexum_helper::ports::reach(port.ok_or_else(|| std::io::Error::other("no port"))?)
        }
        _ => {
            eprintln!("nexum-helper {}: started by NexumAI Studio", proto::VERSION);
            std::process::exit(2);
        }
    }
}

/// The async runtime.
fn runtime() -> std::io::Result<tokio::runtime::Runtime> {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
}

/// Starts `serve` in a session of its own, so the end of this SSH session does not end it.
/// shortcut: a host whose systemd has KillUserProcesses=yes ends it anyway, until one needs more
#[cfg(unix)]
fn serve_apart(dir: &std::path::Path) -> std::io::Result<()> {
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};
    let mut cmd = Command::new(std::env::current_exe()?);
    cmd.arg("serve");
    if std::env::args_os().nth(2).is_some() {
        cmd.arg(dir);
    }
    // Not in a folder of the user's, which it would keep in use.
    cmd.current_dir("/")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    // SAFETY: setsid is safe to call between fork and exec.
    unsafe {
        cmd.pre_exec(|| match libc::setsid() {
            -1 => Err(std::io::Error::last_os_error()),
            _ => Ok(()),
        })
    };
    cmd.spawn().map(|_| ())
}

/// Starts `serve` without a window, so that it goes on when the app, which started this, ends.
#[cfg(windows)]
fn serve_apart(dir: &std::path::Path) -> std::io::Result<()> {
    use std::os::windows::io::AsRawHandle;
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};
    use windows_sys::Win32::Foundation::{HANDLE_FLAG_INHERIT, SetHandleInformation};
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0200;
    const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    // It would keep this program's pipes open, and the app would not see this one end.
    let ours = [
        std::io::stdin().as_raw_handle(),
        std::io::stdout().as_raw_handle(),
        std::io::stderr().as_raw_handle(),
    ];
    for handle in ours {
        // SAFETY: changes a flag of a handle this process has; one that is none is refused.
        unsafe { SetHandleInformation(handle, HANDLE_FLAG_INHERIT, 0) };
    }
    let start = |flags| {
        let mut cmd = Command::new(std::env::current_exe()?);
        cmd.arg("serve");
        if std::env::args_os().nth(2).is_some() {
            cmd.arg(dir);
        }
        cmd.stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP | flags);
        // Not in a folder of the user's, which it would keep in use.
        if let Some(own) = std::env::current_exe()?.parent() {
            cmd.current_dir(own);
        }
        cmd.spawn().map(|_| ())
    };
    // Out of the job of whatever started the app, unless that does not let it.
    start(CREATE_BREAKAWAY_FROM_JOB).or_else(|_| start(0))
}

/// The user's variables as their shell sets them up.
#[cfg(unix)]
mod unix {
    use std::collections::HashMap;
    use std::io::{Read, Write};
    use std::process::{Command, Stdio};
    use std::time::Duration;

    /// Stands before and after the variables, among what the shell's files print.
    const MARK: &[u8] = b"__NEXUM_ENV__";
    /// How long the shell's files may take.
    const LIMIT: Duration = Duration::from_secs(10);

    /// Prints this process's variables between marks, each ended by a zero byte.
    pub fn print_env() -> std::io::Result<()> {
        let mut all = MARK.to_vec();
        for (name, value) in std::env::vars() {
            all.extend(format!("{name}={value}\0").into_bytes());
        }
        all.extend(MARK);
        std::io::stdout().write_all(&all)
    }

    /// The variables of the user's login shell: SSH gives a command a bare PATH, without the
    /// folders their agents are in. This process's own when the shell does not answer.
    pub fn login_env() -> HashMap<String, String> {
        ask_shell().unwrap_or_else(|| std::env::vars().collect())
    }

    /// Runs the shell as a new terminal would, only to print its variables.
    fn ask_shell() -> Option<HashMap<String, String>> {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
        let me = std::env::current_exe().ok()?;
        let mut child = Command::new(shell)
            .args(["-l", "-i", "-c", &format!("'{}' env", me.display())])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .ok()?;
        let mut out = child.stdout.take()?;
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut all = vec![];
            let _ = out.read_to_end(&mut all);
            let _ = tx.send(all);
        });
        let all = rx.recv_timeout(LIMIT);
        let _ = child.kill();
        let _ = child.wait();
        parse(&all.ok()?)
    }

    /// The variables between the marks.
    fn parse(all: &[u8]) -> Option<HashMap<String, String>> {
        let find = |from: &[u8]| from.windows(MARK.len()).position(|w| w == MARK);
        let rest = &all[find(all)? + MARK.len()..];
        let text = String::from_utf8_lossy(&rest[..find(rest)?]).into_owned();
        let one = |v: &str| v.split_once('=').map(|(n, v)| (n.to_owned(), v.to_owned()));
        Some(text.split('\0').filter_map(one).collect())
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn variables_are_found_among_what_the_shell_prints() {
            let all = b"Welcome!\n__NEXUM_ENV__PATH=/a:/b\0TWO=x\ny=z\0__NEXUM_ENV__bye";
            let env = parse(all).unwrap();
            assert_eq!(
                (env["PATH"].as_str(), env["TWO"].as_str()),
                ("/a:/b", "x\ny=z")
            );
            assert!(parse(b"no marks").is_none());
        }
    }
}
