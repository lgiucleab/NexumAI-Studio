//! File snapshots for "Rewind to here" (Phase 4 §6.2.3). A snapshot is a git tree of the folder as
//! it is on disk, new files included and ignored ones not, written through a temporary index: the
//! user's own index, branch and stash are never touched. Nothing in the repository names the tree,
//! so `git gc` clears old ones away by itself (after two weeks, by git's default).

use super::{GIT, GitError, READ_TIMEOUT, WRITE_TIMEOUT, command_for, run};
use crate::process::{RunError, output_within};
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// A new file bigger than this is left out: each one would be copied into the repository.
const MAX_NEW_FILE: u64 = 20 * 1024 * 1024;

/// A temporary index file, removed when dropped.
struct TempIndex(PathBuf);

impl TempIndex {
    /// A path nothing uses yet.
    fn new() -> Self {
        Self(std::env::temp_dir().join(format!("nexum-index-{}", uuid::Uuid::now_v7())))
    }
}

impl Drop for TempIndex {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
        let _ = std::fs::remove_file(self.0.with_extension("lock"));
    }
}

/// Runs git in `dir` on `index` instead of the repository's own.
async fn git(
    dir: &Path,
    index: &TempIndex,
    args: &[&str],
    stdin: Option<String>,
    limit: Duration,
) -> Result<String, GitError> {
    let mut cmd = command_for(OsStr::new(GIT), dir, args);
    cmd.env("GIT_INDEX_FILE", &index.0);
    let out = output_within(cmd, stdin.map(String::into_bytes), limit)
        .await
        .map_err(|e| match e {
            RunError::Timeout => GitError::Timeout,
            RunError::Spawn(e) | RunError::Io(e) => GitError::Failed(e.to_string()),
        })?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(GitError::Failed(err));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// The repository's top folder, and the pathspec of what in it belongs to `dir`.
async fn place(dir: &Path) -> Result<(PathBuf, String), GitError> {
    let args = ["rev-parse", "--show-toplevel", "--show-prefix"];
    let out = run(dir, &args, READ_TIMEOUT).await?;
    let mut lines = out.lines();
    let top = PathBuf::from(lines.next().unwrap_or_default());
    let prefix = lines.next().unwrap_or_default().trim_end_matches('/');
    // A literal "." would match nothing.
    let inside = match prefix {
        "" => ":(top)".into(),
        folder => format!(":(top,literal){folder}"),
    };
    Ok((top, inside))
}

/// `-z` output as a list.
fn names(out: &str) -> impl Iterator<Item = &str> {
    out.split('\0').filter(|p| !p.is_empty())
}

/// Writes `dir`'s files as a tree and returns its id.
// shortcut: none on a host, whose files a rewind then leaves alone; the helper would have to
// copy the index and measure the new files there.
pub async fn take(dir: &Path) -> Result<String, GitError> {
    if crate::ssh::place::host(dir).is_some() {
        return Err(GitError::Failed("no snapshots on a host".into()));
    }
    let (top, inside) = place(dir).await?;
    let index = TempIndex::new();
    // Started from the real index, so only files that changed since are read.
    let real = run(&top, &["rev-parse", "--git-path", "index"], READ_TIMEOUT).await?;
    match std::fs::copy(top.join(real.trim()), &index.0) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
            return Err(GitError::Failed(e.to_string()));
        }
        _ => {}
    }
    let list = ["ls-files", "-o", "--exclude-standard", "-z", "--", &inside];
    let new = git(&top, &index, &list, None, READ_TIMEOUT).await?;
    let mut paths = vec![inside];
    paths.extend(
        names(&new)
            .filter(|p| {
                std::fs::symlink_metadata(top.join(p)).is_ok_and(|m| m.len() > MAX_NEW_FILE)
            })
            .map(|p| format!(":(top,exclude,literal){p}")),
    );
    let add = ["add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"];
    git(&top, &index, &add, Some(paths.join("\0")), READ_TIMEOUT).await?;
    let tree = git(&top, &index, &["write-tree"], None, READ_TIMEOUT).await?;
    Ok(tree.trim().to_string())
}

/// What going from one tree to another writes and removes, as paths from the top folder.
#[derive(Debug, Default, PartialEq)]
struct Changes {
    write: Vec<String>,
    remove: Vec<String>,
}

/// The differences between two trees inside `inside`. Submodules are left alone.
async fn changes(top: &Path, inside: &str, from: &str, to: &str) -> Result<Changes, GitError> {
    let args = [
        "diff-tree",
        "-r",
        "-z",
        "--no-renames",
        "--ignore-submodules",
        "--name-status",
        from,
        to,
        "--",
        inside,
    ];
    let out = run(top, &args, READ_TIMEOUT).await?;
    let mut found = Changes::default();
    let mut parts = names(&out);
    while let (Some(status), Some(path)) = (parts.next(), parts.next()) {
        let list = match status {
            "D" => &mut found.remove,
            _ => &mut found.write,
        };
        list.push(path.to_string());
    }
    Ok(found)
}

/// How many of `dir`'s files differ from the snapshot `tree` now. An error when it is gone.
pub async fn count(dir: &Path, tree: &str) -> Result<u32, GitError> {
    let (top, inside) = place(dir).await?;
    let c = changes(&top, &inside, &take(dir).await?, tree).await?;
    Ok((c.write.len() + c.remove.len()) as u32)
}

/// Puts `dir`'s files back as in the snapshot `tree`. Returns a snapshot of how they were, which
/// this same function brings back; when it fails midway, it does so itself.
pub async fn restore(dir: &Path, tree: &str) -> Result<String, GitError> {
    let now = take(dir).await?;
    if let Err(e) = apply(dir, &now, tree).await {
        if let Ok(partly) = take(dir).await {
            let _ = apply(dir, &partly, &now).await;
        }
        return Err(e);
    }
    Ok(now)
}

/// Writes and removes what differs between `from` (the files now) and `to`. Ignored files are
/// neither overwritten nor removed, whichever side's ignore rules cover them.
async fn apply(dir: &Path, from: &str, to: &str) -> Result<(), GitError> {
    let (top, inside) = place(dir).await?;
    let c = changes(&top, &inside, from, to).await?;
    let index = TempIndex::new();
    git(&top, &index, &["read-tree", to], None, WRITE_TIMEOUT).await?;
    let checkout = async |paths: Vec<&String>| {
        if paths.is_empty() {
            return Ok(String::new());
        }
        let list: String = paths.iter().map(|p| format!("{p}\0")).collect();
        let args = ["checkout-index", "-f", "-z", "--stdin"];
        git(&top, &index, &args, Some(list), WRITE_TIMEOUT).await
    };
    // The ignore rules first: they decide what may be removed.
    let (rules, files): (Vec<_>, Vec<_>) = c
        .write
        .iter()
        .partition(|p| p.rsplit('/').next() == Some(".gitignore"));
    checkout(rules).await?;
    let kept = ignored(&top, &c.remove).await?;
    // Before the other writes: a folder may become a file, and `a` may become `A` on a disk
    // that can't tell them apart.
    for path in c.remove.iter().filter(|p| !kept.contains(p)) {
        remove(&top, path)?;
    }
    // A file git did not see but that is on disk is one it ignores now.
    let known = names_of(&top, from).await?;
    let files = files
        .into_iter()
        .filter(|p| known.contains(p.as_str()) || top.join(p).symlink_metadata().is_err())
        .collect();
    checkout(files).await?;
    Ok(())
}

/// Every path in a tree.
async fn names_of(top: &Path, tree: &str) -> Result<std::collections::HashSet<String>, GitError> {
    let args = ["ls-tree", "-r", "-z", "--name-only", tree];
    let out = run(top, &args, READ_TIMEOUT).await?;
    Ok(names(&out).map(String::from).collect())
}

/// Those of `paths` the ignore rules on disk cover.
async fn ignored(top: &Path, paths: &[String]) -> Result<Vec<String>, GitError> {
    if paths.is_empty() {
        return Ok(Vec::new());
    }
    let list: String = paths.iter().map(|p| format!("{p}\0")).collect();
    let args = ["check-ignore", "--no-index", "-z", "--stdin"];
    let cmd = command_for(OsStr::new(GIT), top, args);
    let out = output_within(cmd, Some(list.into_bytes()), READ_TIMEOUT)
        .await
        .map_err(|_| GitError::Timeout)?;
    // 1 = none of them.
    match out.status.code() {
        Some(0 | 1) => {
            let out = String::from_utf8_lossy(&out.stdout);
            Ok(names(&out).map(String::from).collect())
        }
        _ => Err(GitError::Failed(
            String::from_utf8_lossy(&out.stderr).trim().to_string(),
        )),
    }
}

/// Deletes a file, and the folders that leaves empty.
fn remove(top: &Path, path: &str) -> Result<(), GitError> {
    let file = top.join(path);
    match std::fs::remove_file(&file) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
            return Err(GitError::Failed(format!("{path}: {e}")));
        }
        _ => {}
    }
    for folder in file.ancestors().skip(1).take_while(|f| *f != top) {
        // Stops at the first folder that still holds something.
        if std::fs::remove_dir(folder).is_err() {
            break;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// Runs git for a test's set-up.
    async fn sh(dir: &Path, args: &[&str]) {
        run(dir, args, WRITE_TIMEOUT).await.unwrap();
    }

    /// A repository with `kept.txt` committed and `.env` ignored.
    async fn repo() -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        sh(d.path(), &["init", "-q", "-b", "main"]).await;
        sh(d.path(), &["config", "user.email", "t@example.com"]).await;
        sh(d.path(), &["config", "user.name", "T"]).await;
        fs::write(d.path().join("kept.txt"), "one\n").unwrap();
        fs::write(d.path().join(".gitignore"), ".env\n").unwrap();
        fs::write(d.path().join(".env"), "SECRET=1\n").unwrap();
        sh(d.path(), &["add", "-A"]).await;
        sh(d.path(), &["commit", "-qm", "start"]).await;
        d
    }

    /// A file's text; None when it is gone.
    fn read(dir: &Path, name: &str) -> Option<String> {
        fs::read_to_string(dir.join(name))
            .ok()
            .map(|t| t.replace("\r\n", "\n"))
    }

    #[tokio::test]
    async fn files_go_back_and_can_be_brought_back_again() {
        let d = repo().await;
        let p = d.path();
        fs::write(p.join("mine.txt"), "not committed\n").unwrap();
        let before = take(p).await.unwrap();
        // What a turn may do: change, create in new folders, delete, commit.
        fs::write(p.join("kept.txt"), "two\n").unwrap();
        fs::create_dir_all(p.join("new/deep")).unwrap();
        fs::write(p.join("new/deep/a b ñ.txt"), "x\n").unwrap();
        fs::remove_file(p.join("mine.txt")).unwrap();
        sh(p, &["add", "kept.txt"]).await;
        sh(p, &["commit", "-qm", "turn"]).await;
        assert_eq!(count(p, &before).await.unwrap(), 3);

        let undo = restore(p, &before).await.unwrap();
        assert_eq!(read(p, "kept.txt").as_deref(), Some("one\n"));
        assert_eq!(read(p, "mine.txt").as_deref(), Some("not committed\n"));
        assert!(!p.join("new").exists());
        assert_eq!(count(p, &before).await.unwrap(), 0);
        // The branch and the index are the user's: only the files moved.
        let staged = run(p, &["diff", "--cached", "--name-only"], READ_TIMEOUT).await;
        assert_eq!(staged.unwrap(), "");

        restore(p, &undo).await.unwrap();
        assert_eq!(read(p, "kept.txt").as_deref(), Some("two\n"));
        assert_eq!(read(p, "new/deep/a b ñ.txt").as_deref(), Some("x\n"));
        assert_eq!(read(p, "mine.txt"), None);
    }

    #[tokio::test]
    async fn ignored_files_are_never_touched() {
        let d = repo().await;
        let p = d.path();
        let before = take(p).await.unwrap();
        fs::write(p.join(".env"), "SECRET=2\n").unwrap();
        // The turn stopped ignoring it: git sees it now, but it was there before.
        fs::write(p.join(".gitignore"), "").unwrap();
        restore(p, &before).await.unwrap();
        assert_eq!(read(p, ".env").as_deref(), Some("SECRET=2\n"));
        assert_eq!(read(p, ".gitignore").as_deref(), Some(".env\n"));

        // The other way round: seen before, ignored since.
        fs::write(p.join("notes.txt"), "a\n").unwrap();
        let seen = take(p).await.unwrap();
        fs::write(p.join(".gitignore"), ".env\nnotes.txt\n").unwrap();
        fs::write(p.join("notes.txt"), "b\n").unwrap();
        restore(p, &seen).await.unwrap();
        assert_eq!(read(p, "notes.txt").as_deref(), Some("b\n"));
    }

    #[tokio::test]
    async fn a_file_that_became_a_folder_goes_back() {
        let d = repo().await;
        let p = d.path();
        let before = take(p).await.unwrap();
        fs::remove_file(p.join("kept.txt")).unwrap();
        fs::create_dir(p.join("kept.txt")).unwrap();
        fs::write(p.join("kept.txt/in"), "x").unwrap();
        restore(p, &before).await.unwrap();
        assert_eq!(read(p, "kept.txt").as_deref(), Some("one\n"));
    }

    #[tokio::test]
    async fn a_project_in_a_subfolder_leaves_the_rest_of_the_repository_alone() {
        let d = repo().await;
        let sub = d.path().join("app");
        fs::create_dir(&sub).unwrap();
        fs::write(sub.join("a.txt"), "1\n").unwrap();
        let before = take(&sub).await.unwrap();
        fs::write(sub.join("a.txt"), "2\n").unwrap();
        fs::write(d.path().join("kept.txt"), "mine\n").unwrap();
        assert_eq!(count(&sub, &before).await.unwrap(), 1);
        restore(&sub, &before).await.unwrap();
        assert_eq!(read(&sub, "a.txt").as_deref(), Some("1\n"));
        assert_eq!(read(d.path(), "kept.txt").as_deref(), Some("mine\n"));
    }

    #[tokio::test]
    async fn a_repository_without_commits_works_and_a_plain_folder_says_so() {
        let d = tempfile::tempdir().unwrap();
        assert!(matches!(take(d.path()).await, Err(GitError::NotRepo)));
        sh(d.path(), &["init", "-q"]).await;
        let before = take(d.path()).await.unwrap();
        fs::write(d.path().join("a"), "x").unwrap();
        restore(d.path(), &before).await.unwrap();
        assert!(!d.path().join("a").exists());
        assert!(count(d.path(), &"0".repeat(40)).await.is_err());
    }

    #[tokio::test]
    async fn a_huge_new_file_is_left_out() {
        let d = repo().await;
        let p = d.path();
        let before = take(p).await.unwrap();
        let big = fs::File::create(p.join("data.bin")).unwrap();
        big.set_len(MAX_NEW_FILE + 1).unwrap();
        assert_eq!(count(p, &before).await.unwrap(), 0);
        restore(p, &before).await.unwrap();
        assert!(p.join("data.bin").exists());
    }
}
