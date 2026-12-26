//! What a worktree's removal leaves behind (Phase 4 §6.1.7): whether a branch's work is already
//! in its base, and the branch itself, which is kept (and listed for review) when it is not.

use super::{GitError, READ_TIMEOUT, branches, run, worktree};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// A branch kept after its worktree was removed: it has commits its base lacks.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct KeptBranch {
    /// The repository it is in.
    pub repo: PathBuf,
    pub name: String,
    /// Its commit when it was listed: a branch that moved since is not deleted.
    pub commit: String,
    /// How many commits the base lacks.
    pub commits: u32,
    /// The base, as people say it.
    pub base: String,
    /// When its last commit was made (Unix ms).
    pub committed_at: i64,
}

/// What a branch is compared with.
#[derive(Debug, Clone, PartialEq)]
pub struct Bases {
    /// The first one's name, as people say it.
    pub name: String,
    pub commits: Vec<String>,
}

/// The bases a branch of `repo` can be merged into: `made_from` and `default` (refs), the
/// branch checked out, the remote's default branch, and what each of them tracks.
pub async fn bases(repo: &Path, made_from: Option<&str>, default: Option<&str>) -> Bases {
    let head = run(repo, &["symbolic-ref", "--quiet", "HEAD"], READ_TIMEOUT)
        .await
        .map_or_else(|_| "HEAD".to_owned(), |h| h.trim().to_owned());
    let mut all = Bases {
        name: String::new(),
        commits: Vec::new(),
    };
    let refs = [
        made_from,
        default,
        Some(head.as_str()),
        Some("refs/remotes/origin/HEAD"),
    ];
    for r in refs.into_iter().flatten() {
        let Some(commit) = branches::commit_of(repo, r).await else {
            continue;
        };
        if all.name.is_empty() {
            all.name = branches::branch_name(r).to_owned();
        }
        // A pull request merged on the server reaches the local branch only when it is pulled.
        let upstream = branches::commit_of(repo, &format!("{r}@{{upstream}}")).await;
        for c in [Some(commit), upstream].into_iter().flatten() {
            if !all.commits.contains(&c) {
                all.commits.push(c);
            }
        }
    }
    all
}

/// How many commits `tips` have that neither `bases` nor (with `remotes`) any remote has.
pub async fn ahead(
    repo: &Path,
    tips: &[&str],
    bases: &Bases,
    remotes: bool,
) -> Result<u32, GitError> {
    let mut args = vec!["rev-list", "--count"];
    args.extend(tips);
    args.push("--not");
    args.extend(bases.commits.iter().map(String::as_str));
    if remotes {
        args.push("--remotes");
    }
    let out = run(repo, &args, READ_TIMEOUT).await?;
    out.trim()
        .parse()
        .map_err(|_| GitError::Failed(format!("rev-list said {out:?}")))
}

/// Whether `tip`'s changes are in a base though its commits are not (a squash or rebase merge):
/// merging it would change nothing.
async fn squashed(repo: &Path, tip: &str, bases: &Bases) -> bool {
    let tree = |r: String| async move {
        run(repo, &["rev-parse", &format!("{r}^{{tree}}")], READ_TIMEOUT)
            .await
            .map(|t| t.trim().to_owned())
            .ok()
    };
    for base in &bases.commits {
        let Ok(fork) = run(repo, &["merge-base", base, tip], READ_TIMEOUT).await else {
            continue;
        };
        // Commits that add up to nothing (a change and its revert) are not in the base.
        if tree(fork.trim().into()).await == tree(tip.into()).await {
            continue;
        }
        // An older git (before 2.38) has no --write-tree: not merged, the safe answer.
        let merged = run(
            repo,
            &["merge-tree", "--write-tree", base, tip],
            READ_TIMEOUT,
        )
        .await;
        if let Ok(m) = merged
            && Some(m.trim()) == tree(base.clone()).await.as_deref()
        {
            return true;
        }
    }
    false
}

/// Whether everything in `tip` is already in a base.
pub async fn merged(repo: &Path, tip: &str, bases: &Bases) -> Result<bool, GitError> {
    Ok(ahead(repo, &[tip], bases, false).await? == 0 || squashed(repo, tip, bases).await)
}

/// Whether `branch` moved since it was made (its reflog's first entry); a branch without a
/// reflog counts as moved.
pub async fn moved(repo: &Path, branch: &str, tip: &str) -> bool {
    let r = format!("refs/heads/{branch}");
    let log = run(repo, &["log", "-g", "--format=%H", &r, "--"], READ_TIMEOUT).await;
    log.ok()
        .and_then(|l| l.lines().last().map(|first| first.trim() != tip))
        .unwrap_or(true)
}

/// Removes the worktree at `path`, then its branch when its work is in a base; else the
/// branch is kept and returned.
pub async fn remove(
    repo: &Path,
    path: &Path,
    branch: &str,
    made_from: Option<&str>,
    default: Option<&str>,
) -> Result<Option<KeptBranch>, GitError> {
    worktree::remove_folder(repo, path).await?;
    let r = format!("refs/heads/{branch}");
    let Some(commit) = branches::commit_of(repo, &r).await else {
        return Ok(None);
    };
    let bases = bases(repo, made_from, default).await;
    // The folder is gone already: a question git can't answer keeps the branch, never fails.
    if merged(repo, &commit, &bases).await.unwrap_or(false) {
        delete(repo, branch, &commit).await?;
        return Ok(None);
    }
    let at = run(
        repo,
        &["log", "-1", "--format=%ct", &commit, "--"],
        READ_TIMEOUT,
    )
    .await
    .ok()
    .and_then(|t| t.trim().parse::<i64>().ok())
    .unwrap_or_default();
    Ok(Some(KeptBranch {
        repo: repo.into(),
        name: branch.into(),
        commits: ahead(repo, &[&commit], &bases, false).await.unwrap_or(0),
        commit,
        base: bases.name,
        committed_at: at * 1000,
    }))
}

/// Deletes `branch` with its commits; refused when it moved from `commit` or is checked out.
pub async fn delete(repo: &Path, branch: &str, commit: &str) -> Result<(), GitError> {
    let now = branches::commit_of(repo, &format!("refs/heads/{branch}")).await;
    match now {
        None => Ok(()),
        Some(now) if now != commit => Err(GitError::Failed(format!("{branch} has newer commits"))),
        Some(_) => run(
            repo,
            &["branch", "-D", "--end-of-options", branch],
            READ_TIMEOUT,
        )
        .await
        .map(|_| ()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::testing::{git, repo_with_commit};

    /// Commits `text` to `file` in `dir`.
    fn commit(dir: &Path, file: &str, text: &str) {
        std::fs::write(dir.join(file), text).unwrap();
        git(dir, &["add", "-A"]);
        git(dir, &["commit", "-q", "-m", file]);
    }

    /// A repository with a worktree `nexum/x` in the returned folder.
    async fn with_worktree() -> (tempfile::TempDir, tempfile::TempDir, PathBuf) {
        let (repo, d) = (repo_with_commit(), tempfile::tempdir().unwrap());
        let path = d.path().join("wt");
        worktree::add(repo.path(), &path, "nexum/x").await.unwrap();
        (repo, d, path)
    }

    #[tokio::test]
    async fn an_unmerged_branch_is_kept_and_deleted_only_as_listed() {
        let (repo, _d, wt) = with_worktree().await;
        commit(&wt, "b.txt", "b");
        commit(&wt, "c.txt", "c");
        let kept = remove(repo.path(), &wt, "nexum/x", None, None)
            .await
            .unwrap()
            .expect("kept");
        assert!(!wt.exists());
        assert_eq!((kept.name.as_str(), kept.commits), ("nexum/x", 2));
        assert!(!kept.base.starts_with("refs/") && !kept.base.is_empty());
        assert!(kept.committed_at > 1_600_000_000_000);
        // It moved since it was listed: not deleted.
        git(repo.path(), &["branch", "-f", "nexum/x", "HEAD"]);
        assert!(delete(repo.path(), "nexum/x", &kept.commit).await.is_err());
        git(repo.path(), &["branch", "-f", "nexum/x", &kept.commit]);
        delete(repo.path(), "nexum/x", &kept.commit).await.unwrap();
        assert!(!worktree::branch_exists(repo.path(), "nexum/x").await);
    }

    #[tokio::test]
    async fn merged_squashed_and_untouched_branches_go() {
        for how in ["merge", "squash", "none"] {
            let (repo, _d, wt) = with_worktree().await;
            if how != "none" {
                commit(&wt, "b.txt", "b");
                // The base moved on meanwhile.
                commit(repo.path(), "other.txt", "o");
            }
            match how {
                "merge" => git(repo.path(), &["merge", "-q", "--no-edit", "nexum/x"]),
                "squash" => {
                    git(repo.path(), &["merge", "-q", "--squash", "nexum/x"]);
                    git(repo.path(), &["commit", "-q", "-m", "squashed"]);
                }
                _ => {}
            }
            let kept = remove(repo.path(), &wt, "nexum/x", None, None)
                .await
                .unwrap();
            assert_eq!(kept, None, "{how}");
            assert!(!worktree::branch_exists(repo.path(), "nexum/x").await);
        }
    }

    #[tokio::test]
    async fn a_reverted_change_is_not_merged() {
        let (repo, _d, wt) = with_worktree().await;
        commit(&wt, "b.txt", "b");
        git(&wt, &["revert", "--no-edit", "HEAD"]);
        let kept = remove(repo.path(), &wt, "nexum/x", None, None)
            .await
            .unwrap();
        assert_eq!(kept.map(|k| k.commits), Some(2));
    }

    #[tokio::test]
    async fn moved_tells_a_new_branch_from_a_used_one() {
        let (repo, _d, wt) = with_worktree().await;
        let tip = |r: &'static str| branches::commit_of(repo.path(), r);
        let first = tip("refs/heads/nexum/x").await.unwrap();
        assert!(!moved(repo.path(), "nexum/x", &first).await);
        commit(&wt, "b.txt", "b");
        let now = tip("refs/heads/nexum/x").await.unwrap();
        assert!(moved(repo.path(), "nexum/x", &now).await);
    }
}
