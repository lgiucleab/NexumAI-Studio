//! Opening a pull request for a worktree's branch with the GitHub CLI the
//! user installed (`gh`): push the branch, then `gh pr create --fill`. Nexum
//! never reads gh's token; when gh isn't signed in, its own error is shown.
//! A folder's own branch (no worktree) goes into the remote's default branch.

use super::{GitError, NETWORK_TIMEOUT, READ_TIMEOUT, run, run_full};
use std::ffi::OsStr;
use std::path::Path;

/// Pushes `branch` from `dir` and opens a PR into `base`; returns its URL.
pub async fn open(dir: &Path, branch: &str, base: &str) -> Result<String, GitError> {
    open_with(OsStr::new("gh"), dir, branch, base).await
}

/// Opens a PR for the branch checked out in `dir` into the remote's default
/// branch; refused on that branch itself, or when either is unknown.
pub async fn open_folder(dir: &Path) -> Result<String, GitError> {
    let st = super::status(dir).await?.ok_or(GitError::NotRepo)?;
    let (Some(branch), Some(base)) = (st.branch, st.base) else {
        return Err(GitError::NoBase);
    };
    if branch == base {
        return Err(GitError::OnBase);
    }
    open(dir, &branch, &base).await
}

/// `open` with the gh executable given (tests pass one that does not exist).
async fn open_with(gh: &OsStr, dir: &Path, branch: &str, base: &str) -> Result<String, GitError> {
    // gh first, so a missing CLI doesn't leave a pushed branch behind.
    let gh_err = |e| match e {
        GitError::Missing => GitError::GhMissing,
        e => e,
    };
    run_full(gh, dir, &[OsStr::new("--version")], READ_TIMEOUT, None)
        .await
        .map_err(gh_err)?;
    run(
        dir,
        &["push", "-u", "origin", "--", branch],
        NETWORK_TIMEOUT,
    )
    .await?;
    // The branch may already have a PR (opened earlier, or before a restart).
    let view = ["pr", "view", branch, "--json", "url", "-q", ".url"];
    let view: Vec<&OsStr> = view.iter().map(OsStr::new).collect();
    if let Ok(url) = run_full(gh, dir, &view, NETWORK_TIMEOUT, None).await
        && url.trim().starts_with("https://")
    {
        return Ok(url.trim().to_string());
    }
    let args = ["pr", "create", "--fill", "--head", branch, "--base", base];
    let args: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
    let out = run_full(gh, dir, &args, NETWORK_TIMEOUT, None)
        .await
        .map_err(gh_err)?;
    // gh prints the new PR's URL last.
    Ok(out
        .lines()
        .rev()
        .find(|l| l.starts_with("https://"))
        .unwrap_or(out.trim())
        .to_string())
}

#[cfg(test)]
mod tests {
    use super::super::testing::*;
    use super::*;

    #[tokio::test]
    async fn a_missing_gh_says_so_and_pushes_nothing() {
        let d = repo_with_commit();
        let remote = tempfile::tempdir().unwrap();
        git(remote.path(), &["init", "-q", "--bare"]);
        git(
            d.path(),
            &["remote", "add", "origin", remote.path().to_str().unwrap()],
        );
        let r = open_with(OsStr::new("nexum-no-such-gh"), d.path(), "main", "main").await;
        assert!(matches!(r, Err(GitError::GhMissing)));
        assert!(!remote.path().join("refs/heads/main").exists());
    }

    /// A clone of a bare remote made from `repo_with_commit`: origin/HEAD is main.
    fn clone_with_remote() -> (tempfile::TempDir, tempfile::TempDir) {
        let src = repo_with_commit();
        let remote = tempfile::tempdir().unwrap();
        let work = tempfile::tempdir().unwrap();
        let r = remote.path().to_str().unwrap();
        git(src.path(), &["clone", "-q", "--bare", ".", r]);
        git(work.path(), &["clone", "-q", r, "."]);
        (remote, work)
    }

    #[tokio::test]
    async fn the_folder_knows_its_remotes_default_branch() {
        let (_remote, work) = clone_with_remote();
        let st = super::super::status(work.path()).await.unwrap().unwrap();
        assert_eq!(st.base.as_deref(), Some("main"));
        // No remote: no base.
        let d = repo_with_commit();
        let st = super::super::status(d.path()).await.unwrap().unwrap();
        assert_eq!(st.base, None);
    }

    #[tokio::test]
    async fn the_folder_on_its_base_opens_no_pr() {
        let (_remote, work) = clone_with_remote();
        let r = open_folder(work.path()).await;
        assert!(matches!(r, Err(GitError::OnBase)), "{r:?}");
    }

    #[tokio::test]
    async fn an_unknown_base_opens_no_pr_and_pushes_nothing() {
        let d = repo_with_commit();
        let remote = tempfile::tempdir().unwrap();
        git(remote.path(), &["init", "-q", "--bare"]);
        git(
            d.path(),
            &["remote", "add", "origin", remote.path().to_str().unwrap()],
        );
        git(d.path(), &["switch", "-q", "-c", "feature"]);
        let r = open_folder(d.path()).await;
        assert!(matches!(r, Err(GitError::NoBase)), "{r:?}");
        assert!(!remote.path().join("refs/heads/feature").exists());
    }
}
