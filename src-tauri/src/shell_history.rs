//! Shell history per project (spec 6.3.5): a terminal opened in a project or worktree remembers
//! only the commands typed there. zsh, bash and fish; other shells keep their normal history.
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

use aws_lc_rs::digest;
use std::ffi::OsString;
use std::path::{Path, PathBuf};

/// The file zsh reads first, from the folder `ZDOTDIR` names. It hands over to the user's own
/// files at once, and switches the history just before the first prompt: macOS's `/etc/zshrc`
/// sets `HISTFILE`, and zsh reads that file after the startup files. `fc -p` starts a new list.
/// The new history is written as it is typed, so a crash loses nothing.
// shortcut: a `.zshrc` that empties `precmd_functions` keeps the normal history, until someone
// reports it.
const ZSHENV: &str = r#"# Written by NexumAI Studio; do not edit. Keeps this project's shell history apart.
if [[ -n "${NEXUM_ZDOTDIR:-}" ]]; then
  builtin export ZDOTDIR="$NEXUM_ZDOTDIR"
else
  builtin unset ZDOTDIR
fi
builtin typeset -g _nexum_histfile="${NEXUM_HISTFILE:-}"
builtin unset NEXUM_ZDOTDIR NEXUM_HISTFILE
_nexum_history() {
  precmd_functions=(${precmd_functions:#_nexum_history})
  if [[ -n "$_nexum_histfile" ]]; then
    builtin fc -p -- "$_nexum_histfile" ${HISTSIZE:-1000} ${SAVEHIST:-1000}
    [[ -o share_history || -o inc_append_history_time ]] || builtin setopt inc_append_history
  fi
  builtin unset _nexum_histfile
  builtin unfunction _nexum_history
}
if [[ -o interactive ]]; then
  builtin typeset -ga precmd_functions
  precmd_functions+=(_nexum_history)
fi
if [[ -r "${ZDOTDIR:-$HOME}/.zshenv" ]]; then
  builtin source "${ZDOTDIR:-$HOME}/.zshenv"
fi
"#;

/// The folder all of it is in.
fn root(data_dir: &Path) -> PathBuf {
    data_dir.join("shell-history")
}

/// A short name for `folder` that is safe in a file name and in fish's setting.
fn key(folder: &Path) -> String {
    let hash = digest::digest(&digest::SHA256, folder.as_os_str().as_encoded_bytes());
    hex::encode(&hash.as_ref()[..16])
}

/// Makes `dir`, readable by the user only: a history can hold secrets typed by mistake.
fn private_dir(dir: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

/// The environment that gives `shell` the history of `folder`; empty for a shell that has no
/// such setting, or when the folder for it can't be made (the terminal still opens).
pub fn env(data_dir: &Path, shell: &Path, folder: &Path) -> Vec<(OsString, OsString)> {
    prepare(data_dir, shell, folder).unwrap_or_default()
}

/// See `env`.
fn prepare(
    data_dir: &Path,
    shell: &Path,
    folder: &Path,
) -> std::io::Result<Vec<(OsString, OsString)>> {
    let name = shell.file_stem().unwrap_or_default().to_string_lossy();
    let (root, key) = (root(data_dir), key(folder));
    let file = |name: &str| -> std::io::Result<OsString> {
        let dir = root.join(&key);
        private_dir(&root)?;
        private_dir(&dir)?;
        Ok(dir.join(name).into())
    };
    Ok(match name.to_lowercase().as_str() {
        "zsh" => {
            let startup = root.join("zsh");
            private_dir(&startup)?;
            std::fs::write(startup.join(".zshenv"), ZSHENV)?;
            let mut env = vec![
                ("ZDOTDIR".into(), startup.into()),
                ("NEXUM_HISTFILE".into(), file("zsh_history")?),
            ];
            if let Some(own) = std::env::var_os("ZDOTDIR") {
                env.push(("NEXUM_ZDOTDIR".into(), own));
            }
            env
        }
        "bash" => vec![("HISTFILE".into(), file("bash_history")?)],
        "fish" => vec![("fish_history".into(), fish_session(&key).into())],
        _ => Vec::new(),
    })
}

/// fish keeps its histories itself, in files named after a session.
fn fish_session(key: &str) -> String {
    format!("nexum_{key}")
}

/// Forgets the history of a worktree that was removed.
pub fn forget(data_dir: &Path, folder: &Path) {
    let key = key(folder);
    // Best effort: most worktrees never had a terminal, so there is nothing to remove.
    let _ = std::fs::remove_dir_all(root(data_dir).join(&key));
    let data = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .unwrap_or_else(|| crate::commands::home_dir().join(".local").join("share"));
    let fish = data.join("fish");
    let _ = std::fs::remove_file(fish.join(format!("{}_history", fish_session(&key))));
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The value of `name` in `env`.
    fn get(env: &[(OsString, OsString)], name: &str) -> Option<String> {
        let found = env.iter().find(|(k, _)| k == name)?;
        Some(found.1.to_string_lossy().into())
    }

    #[test]
    fn each_shell_gets_its_own_setting_and_each_folder_its_own_history() {
        let data = tempfile::tempdir().unwrap();
        let d = data.path();
        let (one, two) = (Path::new("/work/one"), Path::new("/work/two"));
        let bash = env(d, Path::new("/opt/homebrew/bin/bash"), one);
        let file = get(&bash, "HISTFILE").unwrap();
        assert!(file.ends_with("bash_history") && Path::new(&file).starts_with(d));
        assert_eq!(env(d, Path::new("/bin/bash"), one), bash);
        assert_ne!(env(d, Path::new("/bin/bash"), two), bash);
        let zsh = env(d, Path::new("/bin/zsh"), one);
        assert!(
            get(&zsh, "NEXUM_HISTFILE")
                .unwrap()
                .ends_with("zsh_history")
        );
        assert!(
            Path::new(&get(&zsh, "ZDOTDIR").unwrap())
                .join(".zshenv")
                .is_file()
        );
        assert_eq!(get(&zsh, "HISTFILE"), None);
        let fish = get(&env(d, Path::new("/usr/bin/fish"), one), "fish_history").unwrap();
        // fish takes letters, digits and underscores only.
        assert!(fish.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'));
        for other in ["cmd.exe", "powershell.exe", "pwsh", "/bin/sh", "nu"] {
            assert!(env(d, Path::new(other), one).is_empty(), "{other}");
        }
    }

    #[test]
    fn a_removed_worktree_takes_only_its_own_history() {
        let data = tempfile::tempdir().unwrap();
        let d = data.path();
        let file = |folder: &str| {
            let env = env(d, Path::new("/bin/bash"), Path::new(folder));
            PathBuf::from(get(&env, "HISTFILE").unwrap())
        };
        let (one, two) = (file("/work/one"), file("/work/two"));
        std::fs::write(&one, "ls").unwrap();
        std::fs::write(&two, "ls").unwrap();
        forget(d, Path::new("/work/one"));
        assert!(!one.exists() && two.exists());
        forget(d, Path::new("/never/seen"));
    }

    /// Runs `lines` in an interactive `shell` in a real terminal, with `home` as the user's home,
    /// closes it the way a tab is closed, and returns what it showed.
    #[cfg(unix)]
    fn run(shell: &str, home: &Path, env: &[(OsString, OsString)], lines: &[&str]) -> String {
        use crate::adapters::pty::{PtyEvent, PtyService};
        use std::sync::{Mutex, mpsc};
        use std::time::{Duration, Instant};
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let mut env = env.to_vec();
        env.push(("HOME".into(), home.into()));
        env.push(("TERM".into(), "xterm-256color".into()));
        let svc = PtyService::default();
        let sink = Box::new(move |e| {
            let _ = tx.lock().unwrap().send(e);
        });
        let id = svc
            .open(Path::new(shell), &[], home, &env, 200, 24, sink)
            .unwrap();
        let mut shown = String::new();
        let wait = |mark: &str, shown: &mut String| {
            let end = Instant::now() + Duration::from_secs(10);
            while !shown.contains(mark) {
                match rx.recv_timeout(end.saturating_duration_since(Instant::now())) {
                    Ok(PtyEvent::Data(d)) => shown.push_str(&String::from_utf8_lossy(&d)),
                    _ => panic!("no {mark} in {shown:?}"),
                }
            }
        };
        for (i, line) in lines.iter().enumerate() {
            // The mark is computed, so the echo of the typed line is not it.
            let n = 1000 + i;
            svc.write(&id, format!("{line}; echo end$(({n} + 1))\r").as_bytes())
                .unwrap();
            wait(&format!("end{}", n + 1), &mut shown);
        }
        svc.kill(&id).unwrap();
        shown
    }

    /// In a real shell: starts empty, comes back in the same folder after the tab was closed,
    /// stays out of the user's own history, and leaves the user's own startup files working.
    #[cfg(unix)]
    fn keeps_apart(shell: &str, rc: &str, own: &str) {
        if !Path::new(shell).exists() {
            return;
        }
        let data = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let h = home.path();
        std::fs::write(h.join(own), "echo from_before\n").unwrap();
        std::fs::write(h.join(rc), "HISTSIZE=500\nSAVEHIST=500\necho rc_was_read\n").unwrap();
        let in_folder = |folder: &str, lines: &[&str]| {
            let env = env(data.path(), Path::new(shell), Path::new(folder));
            run(shell, h, &env, lines)
        };
        let first = in_folder("/work/one", &["echo typed_in_one", "fc -l 1"]);
        assert!(first.contains("rc_was_read"), "{first:?}");
        assert!(!first.contains("from_before"), "{first:?}");
        let again = in_folder("/work/one", &["fc -l 1"]);
        assert!(again.contains("typed_in_one"), "{again:?}");
        let other = in_folder("/work/two", &["fc -l 1"]);
        assert!(!other.contains("typed_in_one"), "{other:?}");
        let kept = std::fs::read_to_string(h.join(own)).unwrap();
        assert!(!kept.contains("typed_in_one"), "{kept:?}");
        // Switched off: the user's own, as before.
        let normal = run(shell, h, &[], &["fc -l 1"]);
        assert!(normal.contains("from_before"), "{normal:?}");
    }

    #[cfg(unix)]
    #[test]
    fn a_real_zsh_keeps_a_history_per_folder() {
        keeps_apart("/bin/zsh", ".zshrc", ".zsh_history");
    }

    #[cfg(unix)]
    #[test]
    fn a_real_bash_keeps_a_history_per_folder() {
        keeps_apart("/bin/bash", ".bashrc", ".bash_history");
    }
}
