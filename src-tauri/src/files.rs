//! The files of a project's folder, on this computer or on a host (Phase 4 §6.8.5). The work and
//! its checks are the helper's (`nexum_helper::work`): done right here for a folder of this
//! computer, and by the helper over there for one on a host.

use crate::git;
use crate::process::{RunError, output_within};
use crate::ssh::place;
pub use nexum_helper::files::*;
pub use nexum_helper::work::{Answer, Kind, Op};
use nexum_helper::{tree, work};
use std::ffi::OsStr;
use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// How long work on a host's files may take: a film goes over the line in one piece.
const LIMIT: Duration = Duration::from_secs(300);
/// How long `git check-ignore` may take for one folder.
const IGNORE_LIMIT: Duration = Duration::from_secs(10);

/// A folder whose files are worked on, and what in it stays closed.
#[derive(Debug, Clone)]
pub struct Folder {
    pub dir: PathBuf,
    /// The home folder on this computer; a host's helper knows its own.
    pub home: PathBuf,
    /// More private folders of this computer.
    pub extra: Vec<PathBuf>,
}

/// A file or folder of a listed folder.
#[derive(Debug, Clone, PartialEq, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    pub is_folder: bool,
    /// Git doesn't follow it.
    pub ignored: bool,
}

impl Folder {
    /// Does `op` where the folder is. `bytes` is what it brings: a file's text, mostly.
    pub async fn run(&self, op: Op, bytes: Vec<u8>) -> Result<Answer, FileError> {
        let Some(host) = place::host(&self.dir) else {
            let at = self.clone();
            let work = move || {
                let at = tree::Place {
                    dir: &at.dir,
                    home: &at.home,
                    extra: &at.extra,
                };
                work::run(&at, &op, &bytes)
            };
            return tokio::task::spawn_blocking(work)
                .await
                .map_err(io::Error::other)?;
        };
        let home = place::helper(host)?.home();
        let mut cmd = tokio::process::Command::new(format!("{home}/.nexum-helper/nexum-helper"));
        cmd.arg("files").current_dir(&self.dir);
        let out = output_within(cmd, Some(work::request(&op, &bytes)), LIMIT)
            .await
            .map_err(|e| match e {
                RunError::Spawn(e) | RunError::Io(e) => e,
                RunError::Timeout => io::ErrorKind::TimedOut.into(),
            })?;
        if !out.status.success() {
            // The line dropped under it, or it could not work at all.
            place::helper(host)?;
            let why = String::from_utf8_lossy(&out.stderr).trim().to_owned();
            return Err(io::Error::other(why).into());
        }
        work::answer(&out.stdout)
    }

    /// What is in `folder` ('' is the project's own), and which of it git ignores.
    pub async fn list(&self, folder: &str) -> Result<Vec<FileEntry>, FileError> {
        let op = Op::List {
            folder: folder.into(),
        };
        let found = self.run(op, vec![]).await?.entries;
        let ignored = ignored(&self.dir.join(folder), &found).await;
        let entry = |e: tree::Entry| FileEntry {
            ignored: ignored.contains(&e.name),
            name: e.name,
            is_folder: e.is_folder,
        };
        Ok(found.into_iter().map(entry).collect())
    }

    /// The folder, when it is on this computer: only then can another app open its files.
    pub fn here(&self) -> Result<&Self, FileError> {
        match place::host(&self.dir) {
            Some(_) => Err(FileError::Outside),
            None => Ok(self),
        }
    }

    /// The path of an existing file here that may be used, as the app knows it.
    pub async fn file(&self, path: &str) -> Result<PathBuf, FileError> {
        self.run(Op::Check { path: path.into() }, vec![]).await?;
        Ok(self.dir.join(path))
    }
}

/// The names in `dir` that git ignores; none outside git or when it can't say.
async fn ignored(dir: &Path, entries: &[tree::Entry]) -> Vec<String> {
    let names: String = entries.iter().map(|e| format!("./{}\0", e.name)).collect();
    let args = ["check-ignore", "-z", "--stdin"].map(OsStr::new);
    git::run_full(OsStr::new(git::GIT), dir, &args, IGNORE_LIMIT, Some(&names))
        .await
        .unwrap_or_default()
        .split('\0')
        .filter_map(|p| p.strip_prefix("./").map(str::to_string))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::testing::repo;

    /// A folder whose home and private folders are elsewhere.
    fn folder(dir: &Path) -> Folder {
        Folder {
            dir: dir.into(),
            home: "/nowhere/home".into(),
            extra: vec![],
        }
    }

    #[tokio::test]
    async fn a_folder_lists_its_files_and_says_which_git_ignores() {
        let d = repo();
        std::fs::create_dir(d.path().join("dist")).unwrap();
        std::fs::create_dir(d.path().join("empty é")).unwrap();
        std::fs::write(d.path().join("dist/a.js"), "").unwrap();
        std::fs::write(d.path().join(".gitignore"), "dist\n").unwrap();
        let at = folder(d.path());
        let mut top = at.list("").await.unwrap();
        top.sort_by(|a, b| a.name.cmp(&b.name));
        let seen: Vec<_> = top
            .iter()
            .map(|e| (e.name.as_str(), e.is_folder, e.ignored))
            .collect();
        assert_eq!(
            seen,
            [
                (".gitignore", false, false),
                ("dist", true, true),
                ("empty é", true, false)
            ]
        );
        assert!(at.list("dist").await.unwrap()[0].ignored);
        for bad in ["..", ".git", "/", "dist/../.."] {
            assert!(at.list(bad).await.is_err(), "{bad}");
        }
        // Outside git nothing is ignored.
        let plain = tempfile::tempdir().unwrap();
        std::fs::write(plain.path().join("x"), "").unwrap();
        assert!(!folder(plain.path()).list("").await.unwrap()[0].ignored);
    }
}
