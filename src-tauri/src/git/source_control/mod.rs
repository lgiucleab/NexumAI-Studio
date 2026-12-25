//! Source Control (Orca's panel, `right-sidebar/source-control/`): staging
//! and discarding chosen files, committing (and amending) the staged side,
//! push/pull/sync/fetch, and the branch's pull request through the user's `gh`.
//! Every path comes from the frontend and is checked to stay inside the repository.
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

use super::status::LineCount;
use super::{
    GitError, GitStatus, NETWORK_TIMEOUT, READ_TIMEOUT, WRITE_TIMEOUT, review, run, run_full,
    status,
};
use serde::Deserialize;
use std::collections::HashMap;
use std::ffi::OsStr;
use std::path::Path;

/// The git executable (as `super::GIT`, which is private there).
const GIT: &str = "git";

/// `status` with each file's line counts per side, and what the adaptive
/// button needs about the upstream; None for a non-repository.
pub async fn status_full(dir: &Path) -> Result<Option<GitStatus>, GitError> {
    let Some(mut st) = status(dir).await? else {
        return Ok(None);
    };
    let staged = numstat(
        &run(
            dir,
            &["diff", "--numstat", "-z", "--no-renames", "--cached"],
            READ_TIMEOUT,
        )
        .await?,
    );
    let work = numstat(
        &run(
            dir,
            &["diff", "--numstat", "-z", "--no-renames"],
            READ_TIMEOUT,
        )
        .await?,
    );
    for f in &mut st.files {
        f.lines_staged = f.index.and(staged.get(&f.path).copied());
        f.lines_work = f.work.filter(|w| *w != '?').and(work.get(&f.path).copied());
    }
    if st.upstream.is_none() {
        st.no_remote = run(dir, &["remote"], READ_TIMEOUT).await?.trim().is_empty();
    }
    if st.upstream.is_some() && st.has_commits {
        // Exit 0: HEAD is an ancestor of (or is) the upstream.
        st.head_pushed = run(
            dir,
            &["merge-base", "--is-ancestor", "HEAD", "@{u}"],
            READ_TIMEOUT,
        )
        .await
        .is_ok();
        if st.behind > 0 {
            // Upstream-only commits with no patch-equivalent local twin.
            let left = run(
                dir,
                &[
                    "rev-list",
                    "--cherry-pick",
                    "--right-only",
                    "--count",
                    "HEAD...@{u}",
                ],
                READ_TIMEOUT,
            )
            .await?;
            st.behind_patch_equivalent = st.ahead > 0 && left.trim() == "0";
        }
    }
    Ok(Some(st))
}

/// `git diff --numstat -z --no-renames` output, by path.
fn numstat(out: &str) -> HashMap<String, LineCount> {
    out.split('\0')
        .filter_map(|t| {
            let mut f = t.splitn(3, '\t');
            let (a, r, path) = (f.next()?, f.next()?, f.next()?);
            let n = |s: &str| s.parse().unwrap_or(0);
            Some((
                path.to_string(),
                LineCount {
                    added: n(a),
                    removed: n(r),
                },
            ))
        })
        .collect()
}

/// Checks every path stays inside the repository (relative, no `..`).
fn checked(paths: &[String]) -> Result<String, GitError> {
    for p in paths {
        let inside = !p.is_empty()
            && Path::new(p)
                .components()
                .all(|c| matches!(c, std::path::Component::Normal(_)));
        if !inside {
            return Err(GitError::Failed(format!(
                "not a path in the repository: {p}"
            )));
        }
    }
    // NUL-separated literal pathspecs for `--pathspec-from-file=- --pathspec-file-nul`.
    Ok(paths
        .iter()
        .map(|p| format!(":(top,literal){p}"))
        .collect::<Vec<_>>()
        .join("\0"))
}

/// Runs `git <args> --pathspec-from-file=- --pathspec-file-nul` with `paths` on stdin.
async fn with_paths(dir: &Path, args: &[&str], paths: &[String]) -> Result<(), GitError> {
    if paths.is_empty() {
        return Ok(());
    }
    let spec = checked(paths)?;
    let top = review::top(dir).await?;
    let mut all: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
    all.extend([
        OsStr::new("--pathspec-from-file=-"),
        OsStr::new("--pathspec-file-nul"),
    ]);
    run_full(OsStr::new(GIT), &top, &all, WRITE_TIMEOUT, Some(&spec))
        .await
        .map(|_| ())
}

/// Stages `paths` (deletions included).
pub async fn stage(dir: &Path, paths: &[String]) -> Result<(), GitError> {
    with_paths(dir, &["add", "-A"], paths).await
}

/// Unstages `paths`, keeping the working copies; before the first commit
/// there is no HEAD to reset to, so they leave the index instead.
pub async fn unstage(dir: &Path, paths: &[String]) -> Result<(), GitError> {
    let st = status(dir).await?.ok_or(GitError::NotRepo)?;
    if st.has_commits {
        with_paths(dir, &["reset", "-q"], paths).await
    } else {
        with_paths(dir, &["rm", "-q", "-r", "--cached"], paths).await
    }
}

/// Throws away the unstaged side of `paths`: tracked files go back to the
/// staged version (`restore --worktree`), untracked ones are deleted (`clean`). A repository
/// inside this one stays, its commits may be nowhere else: the error then names it.
pub async fn discard(dir: &Path, paths: &[String]) -> Result<(), GitError> {
    checked(paths)?;
    let st = status(dir).await?.ok_or(GitError::NotRepo)?;
    let untracked: std::collections::HashSet<&str> = st
        .files
        .iter()
        .filter(|f| f.code == '?')
        .map(|f| f.path.as_str())
        .collect();
    let (new, tracked): (Vec<String>, Vec<String>) = paths
        .iter()
        .cloned()
        .partition(|p| untracked.contains(p.as_str()));
    with_paths(dir, &["restore", "--worktree"], &tracked).await?;
    // `clean` takes no pathspec file: paths as arguments, in chunks under any OS's limit.
    // -f only once: twice would also delete nested repositories. No -x: ignored files stay.
    let top = review::top(dir).await?;
    for chunk in new.chunks(200) {
        let specs: Vec<String> = chunk.iter().map(|p| format!(":(top,literal){p}")).collect();
        let mut args = vec!["clean", "-f", "-q", "--"];
        args.extend(specs.iter().map(String::as_str));
        run(&top, &args, WRITE_TIMEOUT).await?;
    }
    // Git lists each file of a new folder, but a repository or worktree as one "folder/".
    let nested: Vec<&str> = new.iter().filter_map(|p| p.strip_suffix('/')).collect();
    if !nested.is_empty() {
        return Err(GitError::NestedRepo(nested.join(", ")));
    }
    Ok(())
}

/// Commits the staged side; `amend` folds it into the last commit, keeping
/// that commit's message when `message` is empty.
pub async fn commit(dir: &Path, message: &str, amend: bool) -> Result<(), GitError> {
    let mut args = vec!["commit", "-q"];
    if amend {
        args.push("--amend");
    }
    let keep = amend && message.trim().is_empty();
    args.extend(if keep {
        ["--no-edit", ""].as_slice()
    } else {
        ["-F", "-"].as_slice()
    });
    let args: Vec<&OsStr> = args
        .iter()
        .filter(|a| !a.is_empty())
        .map(OsStr::new)
        .collect();
    // The message goes through stdin so newlines and quotes reach git untouched.
    run_full(
        OsStr::new(GIT),
        dir,
        &args,
        WRITE_TIMEOUT,
        (!keep).then_some(message),
    )
    .await
    .map(|_| ())
}

/// How a push goes: plain, or replacing the upstream with `--force-with-lease`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum PushMode {
    Plain,
    ForceWithLease,
}

/// The remote the branch is pushed to: its `pushRemote` (a task folder's repository can have
/// one, and users set it for forks), else origin.
pub(in crate::git) async fn push_remote(dir: &Path) -> String {
    let branch = run(dir, &["symbolic-ref", "--short", "HEAD"], READ_TIMEOUT).await;
    let key = format!("branch.{}.pushRemote", branch.unwrap_or_default().trim());
    run(dir, &["config", "--get", &key], READ_TIMEOUT)
        .await
        .map_or_else(|_| "origin".into(), |r| r.trim().to_owned())
}

/// Pushes HEAD to its remote, setting the upstream (Orca's push).
pub async fn push(dir: &Path, mode: PushMode) -> Result<(), GitError> {
    let mut args = vec!["push"];
    if mode == PushMode::ForceWithLease {
        args.push("--force-with-lease");
    }
    let remote = push_remote(dir).await;
    args.extend(["--set-upstream", &remote, "HEAD"]);
    run(dir, &args, NETWORK_TIMEOUT).await.map(|_| ())
}

/// The remote operations of the button's menu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Remote {
    /// `git pull` as the user configured it (merge or rebase).
    Pull,
    /// `git pull --ff-only`.
    FastForward,
    Fetch,
    /// Fetch, pull, then push (Orca's Sync).
    Sync,
}

/// Runs one remote operation.
pub async fn remote(dir: &Path, op: Remote) -> Result<(), GitError> {
    let r = |args: &'static [&'static str]| run(dir, args, NETWORK_TIMEOUT);
    match op {
        Remote::Pull => pull_reconciling(dir).await?,
        Remote::FastForward => r(&["pull", "--ff-only"]).await?,
        Remote::Fetch => r(&["fetch", "--prune"]).await?,
        Remote::Sync => {
            r(&["fetch", "--prune"]).await?;
            pull_reconciling(dir).await?;
            return push(dir, PushMode::Plain).await;
        }
    };
    Ok(())
}

/// `git pull`, retried as a merge when git (2.27+) refuses diverged branches because the
/// repo sets no pull policy, as Orca's `runPullWithDivergenceFallback` does.
async fn pull_reconciling(dir: &Path) -> Result<String, GitError> {
    match run(dir, &["pull"], NETWORK_TIMEOUT).await {
        Err(GitError::Failed(msg)) if needs_reconcile_policy(&msg) => {
            run(dir, &["pull", "--no-rebase"], NETWORK_TIMEOUT).await
        }
        other => other,
    }
}

/// git's refusal to pull diverged branches without `pull.rebase` / `pull.ff` set.
fn needs_reconcile_policy(msg: &str) -> bool {
    let m = msg.to_ascii_lowercase();
    m.contains("need to specify how to reconcile") || m.contains("divergent branches")
}

/// The branch a new PR goes into by default: its remote's default branch, else `main`.
pub async fn default_base(dir: &Path) -> String {
    let remote = push_remote(dir).await;
    let head = format!("refs/remotes/{remote}/HEAD");
    run(dir, &["symbolic-ref", "--short", &head], READ_TIMEOUT)
        .await
        .ok()
        .and_then(|r| {
            r.trim()
                .strip_prefix(&format!("{remote}/"))
                .map(str::to_string)
        })
        .unwrap_or_else(|| "main".into())
}

/// What the Create PR composer sends.
#[derive(Debug, Clone, Deserialize, specta::Type)]
pub struct NewPr {
    pub title: String,
    pub body: String,
    pub base: String,
    pub draft: bool,
}

/// Whether the branch's own remote branch has its last commit, as of the last push or fetch.
async fn published(dir: &Path) -> bool {
    let branch = run(dir, &["symbolic-ref", "--short", "HEAD"], READ_TIMEOUT).await;
    let name = format!(
        "refs/remotes/{}/{}",
        push_remote(dir).await,
        branch.unwrap_or_default().trim()
    );
    let there = run(dir, &["rev-parse", "--verify", "-q", &name], READ_TIMEOUT).await;
    let here = run(dir, &["rev-parse", "HEAD"], READ_TIMEOUT).await;
    matches!((there, here), (Ok(there), Ok(here)) if there == here)
}

/// Pushes the branch (setting its upstream) if its remote lacks the last commit, so a push hook
/// doesn't run twice, and opens a PR with gh; returns its URL.
pub async fn pr_create(dir: &Path, pr: &NewPr) -> Result<String, GitError> {
    let gh = OsStr::new("gh");
    run_full(gh, dir, &[OsStr::new("--version")], READ_TIMEOUT, None)
        .await
        .map_err(|e| {
            if matches!(e, GitError::Missing) {
                GitError::GhMissing
            } else {
                e
            }
        })?;
    if !published(dir).await {
        push(dir, PushMode::Plain).await?;
    }
    let mut args = vec![
        "pr", "create", "--title", &pr.title, "--body", &pr.body, "--base", &pr.base,
    ];
    if pr.draft {
        args.push("--draft");
    }
    let args: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
    let out = run_full(gh, dir, &args, NETWORK_TIMEOUT, None).await?;
    // gh prints the new PR's URL last.
    Ok(out
        .lines()
        .rev()
        .find(|l| l.starts_with("https://"))
        .unwrap_or(out.trim())
        .to_string())
}

/// The most text a PR-details prompt gets.
const MAX_CONTEXT: usize = 60_000;

/// The branch's commits since `base`, then their diff, for the PR-details
/// prompt; cut to `MAX_CONTEXT` bytes. Empty when the branch adds nothing.
pub async fn pr_context(dir: &Path, base: &str) -> Result<String, GitError> {
    let range = format!("{base}...HEAD");
    let log = run(
        dir,
        &["log", "--format=%s%n%n%b", &range, "--"],
        READ_TIMEOUT,
    )
    .await?;
    let diff = run(
        dir,
        &["diff", "--no-color", "--no-ext-diff", &range, "--"],
        READ_TIMEOUT,
    )
    .await?;
    if log.trim().is_empty() && diff.trim().is_empty() {
        return Ok(String::new());
    }
    let mut text = format!("Commits:\n{log}\nDiff:\n{diff}");
    if text.len() > MAX_CONTEXT {
        let mut cut = MAX_CONTEXT;
        while !text.is_char_boundary(cut) {
            cut -= 1;
        }
        text.truncate(cut);
        text += "\n[diff truncated]\n";
    }
    Ok(text)
}

#[cfg(test)]
mod tests;
