//! Git worktrees for sessions: each one gets its own folder and a `nexum/`
//! branch, so agents working in parallel never touch the same files.

use super::{GIT, GitError, READ_TIMEOUT, WRITE_TIMEOUT, run, run_watched};
use crate::process::{StopSignal, Watch};
use crate::ssh::place;
use std::ffi::OsStr;
use std::path::Path;

/// The longest slug kept from a session title.
const MAX_SLUG: usize = 40;

/// `nexum/<slug of title>`. The slug keeps lowercase ASCII letters and digits;
/// every other run of characters becomes one `-`.
pub fn branch_name(title: &str) -> String {
    let mut slug = String::new();
    for c in title.chars().map(|c| c.to_ascii_lowercase()) {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            slug.push(c);
        } else if !slug.ends_with('-') {
            slug.push('-');
        }
    }
    slug.truncate(MAX_SLUG); // ASCII only, so any index is a char boundary
    let slug = match slug.trim_matches('-') {
        "" => "session",
        s => s,
    };
    format!("nexum/{slug}")
}

/// `base`, with `-2`, `-3`, … appended while `taken` says the name is in use.
pub fn free_name(base: &str, taken: impl Fn(&str) -> bool) -> String {
    let mut name = base.to_owned();
    let mut n = 2;
    while taken(&name) {
        name = format!("{base}-{n}");
        n += 1;
    }
    name
}

/// Whether `branch` exists in `repo`.
pub async fn branch_exists(repo: &Path, branch: &str) -> bool {
    let r = format!("refs/heads/{branch}");
    run(
        repo,
        &["rev-parse", "--verify", "--quiet", &r],
        READ_TIMEOUT,
    )
    .await
    .is_ok()
}

/// Creates `branch` at `commit`; fails, changing nothing, when it already exists.
pub async fn new_branch(repo: &Path, branch: &str, commit: &str) -> Result<(), GitError> {
    run(
        repo,
        &["branch", "--no-track", "--end-of-options", branch, commit],
        READ_TIMEOUT,
    )
    .await
    .map(|_| ())
}

/// Git's checkout percentage, read from its "Updating files:  42% (42/100)" records.
#[derive(Default)]
struct Percent {
    line: Vec<u8>,
    last: Option<u8>,
}

impl Percent {
    /// Takes the next piece of stderr; the newest percentage in it, when it went up.
    fn feed(&mut self, bytes: &[u8]) -> Option<u8> {
        let mut news = None;
        for &b in bytes {
            if b != b'\r' && b != b'\n' {
                self.line.push(b);
                continue;
            }
            let line = String::from_utf8_lossy(&self.line);
            let percent = line
                .strip_prefix(PROGRESS)
                .and_then(|rest| rest.split('%').next()?.trim().parse::<u8>().ok());
            if percent > self.last {
                self.last = percent;
                news = percent;
            }
            self.line.clear();
        }
        news
    }
}

/// How git's checkout progress records start.
const PROGRESS: &str = "Updating files:";

/// What git said about a failed checkout, without its progress lines.
fn reason(said: &str) -> String {
    let lines: Vec<&str> = said
        .split(['\r', '\n'])
        .map(str::trim_end)
        .filter(|l| {
            !l.is_empty() && !l.starts_with(PROGRESS) && !l.starts_with("Preparing worktree")
        })
        .collect();
    if lines.is_empty() {
        return said.to_owned();
    }
    lines.join("\n")
}

/// Checks out `branch`, made by the caller for it, in a new worktree at `path`, telling
/// `percent` how far git is. If git fails (a checkout error, a timeout) or `stop` is raised,
/// the branch and any partial folder are removed again.
pub async fn check_out(
    repo: &Path,
    path: &Path,
    branch: &str,
    stop: &StopSignal,
    percent: &(dyn Fn(u8) + Send + Sync),
) -> Result<(), GitError> {
    let args: [&OsStr; 4] = [
        "worktree".as_ref(),
        "add".as_ref(),
        path.as_os_str(),
        branch.as_ref(),
    ];
    let mut read = Percent::default();
    let mut stderr = |bytes: &[u8]| {
        if let Some(p) = read.feed(bytes) {
            percent(p);
        }
    };
    let watch = Watch {
        stderr: &mut stderr,
        stop: stop.clone(),
    };
    let made = run_watched(GIT.as_ref(), repo, &args, WRITE_TIMEOUT, None, Some(watch)).await;
    if let Err(e) = made {
        discard(repo, path, branch).await;
        return Err(match e {
            GitError::Failed(said) => GitError::Failed(reason(&said)),
            e => e,
        });
    }
    Ok(())
}

/// A new branch and its worktree, followed by nobody.
#[cfg(test)]
pub async fn add(repo: &Path, path: &Path, branch: &str) -> Result<(), GitError> {
    new_branch(repo, branch, "HEAD").await?;
    let stop = tokio::sync::watch::channel(false).1;
    check_out(repo, path, branch, &stop, &|_| {}).await
}

/// Clears away a worktree that was never finished, with its branch.
pub async fn discard(repo: &Path, path: &Path, branch: &str) {
    // Git keeps a worktree locked while it makes it, and a killed git leaves the lock.
    let unlock: [&OsStr; 3] = ["worktree".as_ref(), "unlock".as_ref(), path.as_os_str()];
    let _ = run(repo, &unlock, READ_TIMEOUT).await;
    if remove(repo, path, branch).await.is_err() {
        // Too incomplete for git to know it as a worktree.
        let _ = place::remove_dir_all(path).await;
        let _ = remove(repo, path, branch).await;
    }
}

/// Removes every link (symlink or junction) under `dir`, without following any.
fn unlink_all(dir: &Path) -> std::io::Result<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        if kind.is_symlink() {
            unlink(&entry.path())?;
        } else if kind.is_dir() {
            unlink_all(&entry.path())?;
        }
    }
    Ok(())
}

/// Removes one link, never what it points to. (Windows removes folder links as folders.)
pub fn unlink(link: &Path) -> std::io::Result<()> {
    std::fs::remove_file(link).or_else(|e| {
        if cfg!(windows) {
            std::fs::remove_dir(link)
        } else {
            Err(e)
        }
    })
}

/// Removes the worktree at `path` and deletes its branch, uncommitted and unmerged work
/// included: for one that was never used. Parts already gone are skipped.
pub async fn remove(repo: &Path, path: &Path, branch: &str) -> Result<(), GitError> {
    remove_folder(repo, path).await?;
    if branch_exists(repo, branch).await {
        run(repo, &["branch", "-D", branch], READ_TIMEOUT).await?;
    }
    Ok(())
}

/// The error of a look at a folder that could not be made.
fn gone(e: std::io::Error) -> GitError {
    match e.kind() {
        std::io::ErrorKind::NotConnected => GitError::HostAway,
        _ => GitError::Failed(e.to_string()),
    }
}

/// Deletes the folder `rel` of Nexum's own worktrees folder `all` when git no longer knows it
/// as a worktree of `repo`: git forgets one before it deletes its files, so a removal that
/// stopped halfway could never be finished. One git still knows is left to git.
pub async fn clear_forgotten(repo: &Path, all: &Path, rel: &Path) -> Result<(), GitError> {
    let folder = all.join(rel);
    if !place::exists(&folder).await.map_err(gone)? {
        return Ok(());
    }
    // Git still lists one whose `.git` file is gone, but refuses to remove it.
    run(repo, &["worktree", "prune"], READ_TIMEOUT).await?;
    let listed = run(repo, &["worktree", "list", "--porcelain"], READ_TIMEOUT).await?;
    // By its end, which starts with a UUID: git may write the rest its own way (links resolved).
    let names: Vec<_> = rel.iter().map(|n| n.to_string_lossy()).collect();
    let end = format!("/{}", names.join("/"));
    if listed
        .lines()
        .any(|l| l.starts_with("worktree ") && l.replace('\\', "/").ends_with(&end))
    {
        return Ok(());
    }
    place::remove_dir_all(&folder).await.map_err(gone)
}

/// Removes the worktree at `path`, uncommitted work included; its branch stays.
pub async fn remove_folder(repo: &Path, path: &Path) -> Result<(), GitError> {
    if place::exists(path).await.map_err(gone)? {
        // Git on Windows may delete through a junction, taking a shared folder's contents.
        if cfg!(windows) && place::host(path).is_none() {
            unlink_all(path).map_err(|e| GitError::Failed(e.to_string()))?;
        }
        let args: [&OsStr; 4] = [
            "worktree".as_ref(),
            "remove".as_ref(),
            "--force".as_ref(),
            path.as_os_str(),
        ];
        run(repo, &args, WRITE_TIMEOUT).await?;
    }
    // Before the branch: git keeps one that a worktree still claims, even a vanished one.
    run(repo, &["worktree", "prune"], READ_TIMEOUT)
        .await
        .map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::testing::{git, repo_with_commit};
    use std::process::Command;

    /// Whether `branch` exists in `repo`.
    fn has_branch(repo: &Path, branch: &str) -> bool {
        Command::new("git")
            .args([
                "rev-parse",
                "--verify",
                "--quiet",
                &format!("refs/heads/{branch}"),
            ])
            .current_dir(repo)
            .status()
            .unwrap()
            .success()
    }

    #[test]
    fn branch_name_slugs_and_dedupes() {
        assert_eq!(
            branch_name("Fix PATH on Finder launch!"),
            "nexum/fix-path-on-finder-launch"
        );
        assert_eq!(branch_name("¿Qué?"), "nexum/qu");
        assert_eq!(branch_name(""), "nexum/session");
        assert_eq!(
            free_name("nexum/fix", |b: &str| b == "nexum/fix"),
            "nexum/fix-2"
        );
        assert_eq!(
            free_name("nexum/fix", |b: &str| b != "nexum/fix-3"),
            "nexum/fix-3"
        );
        let long = branch_name(&"abcdefghij ".repeat(6));
        assert!(long.len() <= 46 && !long.ends_with('-'), "{long}");
    }

    #[test]
    fn percent_reads_gits_records_across_pieces() {
        let mut p = Percent::default();
        assert_eq!(
            p.feed(b"Preparing worktree (checking out 'x')\nUpdating fi"),
            None
        );
        assert_eq!(p.feed(b"les:   7% (7/100)\rUpdating files:  8"), Some(7));
        assert_eq!(p.feed(b"% (8/100)\rUpdating files:  9% (9/100)\r"), Some(9));
        // A repeated percentage is no news.
        assert_eq!(p.feed(b"Updating files:   9% (9/100)\r"), None);
        assert_eq!(
            p.feed(b"Updating files: 100% (100/100), done.\n"),
            Some(100)
        );
    }

    #[test]
    fn a_failure_keeps_only_gits_reason() {
        let said = "Preparing worktree (checking out 'x')\nUpdating files:  10% (1/10)\rerror: unable to write file a\nfatal: No space left on device";
        assert_eq!(
            reason(said),
            "error: unable to write file a\nfatal: No space left on device"
        );
        // Nothing else was said: better the progress than nothing.
        assert_eq!(reason("Preparing worktree"), "Preparing worktree");
    }

    /// Adds a worktree under `parent` and removes it again.
    async fn round_trip(parent: &Path) {
        let repo = repo_with_commit();
        let path = parent.join("wt");
        add(repo.path(), &path, "nexum/x").await.unwrap();
        assert!(path.join("a.txt").exists());
        assert!(has_branch(repo.path(), "nexum/x"));
        remove(repo.path(), &path, "nexum/x").await.unwrap();
        assert!(!path.exists());
        assert!(!has_branch(repo.path(), "nexum/x"));
        // Removing again (folder already gone) is not an error.
        remove(repo.path(), &path, "nexum/x").await.unwrap();
        git(repo.path(), &["status"]);
    }

    #[tokio::test]
    async fn failed_add_leaves_no_branch() {
        let repo = repo_with_commit();
        // A required smudge filter that fails: git makes the branch, then the checkout fails.
        git(repo.path(), &["config", "filter.bad.clean", "cat"]);
        git(repo.path(), &["config", "filter.bad.smudge", "false"]);
        git(repo.path(), &["config", "filter.bad.required", "true"]);
        std::fs::write(repo.path().join(".gitattributes"), "*.txt filter=bad\n").unwrap();
        git(repo.path(), &["add", "-A"]);
        git(repo.path(), &["commit", "-q", "-m", "attrs"]);
        let d = tempfile::tempdir().unwrap();
        let path = d.path().join("wt");
        assert!(add(repo.path(), &path, "nexum/x").await.is_err());
        assert!(!has_branch(repo.path(), "nexum/x"));
        assert!(!path.exists());
    }

    #[tokio::test]
    async fn add_never_deletes_an_existing_branch() {
        let repo = repo_with_commit();
        git(repo.path(), &["branch", "nexum/x"]);
        let d = tempfile::tempdir().unwrap();
        assert!(
            add(repo.path(), &d.path().join("wt"), "nexum/x")
                .await
                .is_err()
        );
        assert!(has_branch(repo.path(), "nexum/x"));
    }

    /// Windows' git may delete through a junction, so links go first there.
    #[cfg(unix)]
    #[test]
    fn unlinking_keeps_what_links_point_to() {
        let (d, out) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        std::fs::write(out.path().join("keep"), "k").unwrap();
        std::fs::create_dir_all(d.path().join("a/b")).unwrap();
        std::fs::write(d.path().join("a/f"), "f").unwrap();
        std::os::unix::fs::symlink(out.path(), d.path().join("a/b/link")).unwrap();
        unlink_all(d.path()).unwrap();
        assert!(!d.path().join("a/b/link").is_symlink());
        assert!(d.path().join("a/f").exists());
        assert!(out.path().join("keep").exists());
    }

    #[tokio::test]
    async fn worktree_add_and_remove_round_trip() {
        let d = tempfile::tempdir().unwrap();
        round_trip(d.path()).await;
    }

    #[tokio::test]
    async fn worktree_in_folder_with_spaces() {
        let d = tempfile::tempdir().unwrap();
        let odd = d.path().join("N exum é");
        std::fs::create_dir_all(&odd).unwrap();
        round_trip(&odd).await;
    }
}
