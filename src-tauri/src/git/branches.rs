//! What a new worktree can start from ("Branch from", Phase 4 §6.1.4): the repository's
//! branches, and the commit a picked branch or commit id means.

use super::{GIT, GitError, NETWORK_TIMEOUT, READ_TIMEOUT, run, run_watched};
use crate::process::{StopSignal, Watch};
use serde::Serialize;
use std::ffi::OsStr;
use std::path::Path;

/// How a local branch's full ref starts.
const LOCAL: &str = "refs/heads/";
/// How a remote branch's full ref starts.
const REMOTE: &str = "refs/remotes/";

/// One branch a worktree can start from.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Branch {
    /// The full ref, which is never ambiguous: `refs/heads/main`, `refs/remotes/origin/main`.
    pub full: String,
    /// As people say it: `main`, `origin/main`.
    pub name: String,
    pub remote: bool,
}

/// The repository's branches, the most recently committed to first.
pub async fn list(repo: &Path) -> Result<Vec<Branch>, GitError> {
    let out = run(
        repo,
        &[
            "for-each-ref",
            "--sort=-committerdate",
            // A symbolic ref (origin/HEAD) is another name for a branch already listed.
            "--format=%(if)%(symref)%(then)%(else)%(refname)%(end)",
            LOCAL,
            REMOTE,
        ],
        READ_TIMEOUT,
    )
    .await?;
    Ok(out
        .lines()
        .filter_map(|full| {
            let (name, remote) = match full.strip_prefix(LOCAL) {
                Some(name) => (name, false),
                None => (full.strip_prefix(REMOTE)?, true),
            };
            Some(Branch {
                full: full.into(),
                name: name.into(),
                remote,
            })
        })
        .collect())
}

/// The branch a base stands for on its remote's side (`main` for `refs/heads/main` and
/// `refs/remotes/origin/main`), which a pull request goes into; `None` for a commit.
pub fn branch_of(base: &str) -> Option<&str> {
    base.strip_prefix(LOCAL)
        .or_else(|| base.strip_prefix(REMOTE)?.split_once('/').map(|(_, b)| b))
}

/// The commit `base` (a ref or a commit id) means now; `None` when there is none.
pub async fn commit_of(repo: &Path, base: &str) -> Option<String> {
    let spec = format!("{base}^{{commit}}");
    let args = [
        "rev-parse",
        "--verify",
        "--quiet",
        "--end-of-options",
        &spec,
    ];
    let out = run(repo, &args, READ_TIMEOUT).await.ok()?;
    Some(out.trim().to_owned())
}

/// The commit a new worktree starts at. A remote branch is fetched first; when that fails
/// (offline), what was fetched last is used. `stop` ends the fetch.
pub async fn start(repo: &Path, base: &str, stop: &StopSignal) -> Result<String, GitError> {
    if let Some((remote, branch)) = base.strip_prefix(REMOTE).and_then(|r| r.split_once('/')) {
        let refspec = format!("+{LOCAL}{branch}:{base}");
        let args = ["fetch", "--no-tags", "--end-of-options", remote, &refspec];
        let args: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
        let watch = Watch {
            stderr: &mut |_| {},
            stop: stop.clone(),
        };
        let _ = run_watched(
            GIT.as_ref(),
            repo,
            &args,
            NETWORK_TIMEOUT,
            None,
            Some(watch),
        )
        .await;
    }
    commit_of(repo, base)
        .await
        .ok_or_else(|| GitError::NoBase(branch_name(base).into()))
}

/// A base as people say it: a ref without its `refs/…/`.
pub(super) fn branch_name(base: &str) -> &str {
    base.strip_prefix(LOCAL)
        .or_else(|| base.strip_prefix(REMOTE))
        .unwrap_or(base)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::testing::{git, repo_with_commit};

    /// Nobody stops it.
    fn go_on() -> StopSignal {
        tokio::sync::watch::channel(false).1
    }

    /// A clone of a repository whose `feature` branch got a commit after the clone was made.
    fn clone_behind() -> (tempfile::TempDir, tempfile::TempDir) {
        let origin = repo_with_commit();
        git(origin.path(), &["branch", "feature"]);
        let clone = tempfile::tempdir().unwrap();
        let from = origin.path().to_str().unwrap();
        git(clone.path(), &["clone", "-q", from, "."]);
        git(origin.path(), &["checkout", "-q", "feature"]);
        git(
            origin.path(),
            &["commit", "-q", "--allow-empty", "-m", "later"],
        );
        (origin, clone)
    }

    #[tokio::test]
    async fn list_names_local_and_remote_branches_once() {
        let (_origin, clone) = clone_behind();
        let mut names: Vec<(String, bool)> = list(clone.path())
            .await
            .unwrap()
            .into_iter()
            .map(|b| (b.name, b.remote))
            .collect();
        names.sort();
        // No `origin/HEAD`.
        assert_eq!(
            names,
            [
                ("main".to_string(), false),
                ("origin/feature".to_string(), true),
                ("origin/main".to_string(), true)
            ]
        );
    }

    #[tokio::test]
    async fn a_remote_branch_is_fetched_first() {
        let (origin, clone) = clone_behind();
        let latest = commit_of(origin.path(), "refs/heads/feature")
            .await
            .unwrap();
        let base = "refs/remotes/origin/feature";
        assert_ne!(commit_of(clone.path(), base).await.unwrap(), latest);
        assert_eq!(start(clone.path(), base, &go_on()).await.unwrap(), latest);
    }

    #[tokio::test]
    async fn an_unreachable_remote_uses_what_was_fetched_last() {
        let (origin, clone) = clone_behind();
        let base = "refs/remotes/origin/feature";
        let known = commit_of(clone.path(), base).await.unwrap();
        drop(origin);
        assert_eq!(start(clone.path(), base, &go_on()).await.unwrap(), known);
    }

    #[tokio::test]
    async fn a_commit_id_works_and_anything_unknown_is_refused() {
        let repo = repo_with_commit();
        let head = commit_of(repo.path(), "HEAD").await.unwrap();
        let short = &head[..8];
        assert_eq!(start(repo.path(), short, &go_on()).await.unwrap(), head);
        for bad in ["refs/heads/gone", "--all", "deadbeef"] {
            let e = start(repo.path(), bad, &go_on()).await.unwrap_err();
            assert_eq!(e.code(), "git.no_base", "{bad}");
        }
    }

    #[test]
    fn a_pull_request_goes_into_the_base_branch() {
        assert_eq!(branch_of("refs/heads/a/b"), Some("a/b"));
        assert_eq!(branch_of("refs/remotes/origin/a/b"), Some("a/b"));
        assert_eq!(branch_of("1234abcd"), None);
    }
}
