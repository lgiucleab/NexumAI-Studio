//! Tests for Source Control against throwaway repositories.

use super::super::testing::*;
use super::*;
use std::fs;

fn paths(p: &[&str]) -> Vec<String> {
    p.iter().map(|s| s.to_string()).collect()
}

/// A clone of a bare remote, both with one commit on main.
fn with_remote() -> (tempfile::TempDir, tempfile::TempDir) {
    let remote = tempfile::tempdir().unwrap();
    git(remote.path(), &["init", "-q", "--bare", "-b", "main"]);
    let d = repo_with_commit();
    git(
        d.path(),
        &["remote", "add", "origin", remote.path().to_str().unwrap()],
    );
    git(d.path(), &["push", "-q", "-u", "origin", "main"]);
    (d, remote)
}

#[tokio::test]
async fn status_full_counts_lines_per_side() {
    let d = repo_with_commit();
    fs::write(d.path().join("a.txt"), "a\nb\nc\n").unwrap();
    git(d.path(), &["add", "a.txt"]);
    fs::write(d.path().join("a.txt"), "x\nb\nc\nd\n").unwrap();
    fs::write(d.path().join("new.txt"), "n\n").unwrap();
    let st = status_full(d.path()).await.unwrap().unwrap();
    let a = st.files.iter().find(|f| f.path == "a.txt").unwrap();
    assert_eq!((a.index, a.work), (Some('M'), Some('M')));
    assert_eq!(
        a.lines_staged,
        Some(LineCount {
            added: 1,
            removed: 0
        })
    );
    assert_eq!(
        a.lines_work,
        Some(LineCount {
            added: 2,
            removed: 1
        })
    );
    let n = st.files.iter().find(|f| f.path == "new.txt").unwrap();
    assert_eq!((n.work, n.lines_work), (Some('?'), None));
    assert!(!st.head_pushed);
    // Nowhere to send to.
    assert!(st.no_remote);
}

#[tokio::test]
async fn stage_unstage_and_discard_chosen_files() {
    let d = repo_with_commit();
    fs::write(d.path().join("a.txt"), "changed\n").unwrap();
    fs::write(d.path().join("b c.txt"), "new\n").unwrap();
    stage(d.path(), &paths(&["a.txt", "b c.txt"]))
        .await
        .unwrap();
    let st = status(d.path()).await.unwrap().unwrap();
    assert!(
        st.files
            .iter()
            .all(|f| f.index.is_some() && f.work.is_none())
    );
    unstage(d.path(), &paths(&["a.txt"])).await.unwrap();
    let st = status(d.path()).await.unwrap().unwrap();
    let a = st.files.iter().find(|f| f.path == "a.txt").unwrap();
    assert_eq!((a.index, a.work), (None, Some('M')));
    unstage(d.path(), &paths(&["b c.txt"])).await.unwrap();
    discard(d.path(), &paths(&["a.txt", "b c.txt"]))
        .await
        .unwrap();
    // With `core.autocrlf=true` (Windows runners) git writes CRLF back, as a checkout would.
    let text = fs::read_to_string(d.path().join("a.txt")).unwrap();
    assert_eq!(text.replace("\r\n", "\n"), "a\nb\n");
    assert!(!d.path().join("b c.txt").exists());
    assert!(discard(d.path(), &paths(&["../x"])).await.is_err());
}

#[tokio::test]
async fn discard_leaves_nested_repositories_and_names_them() {
    let d = repo_with_commit();
    fs::write(d.path().join("a.txt"), "changed\n").unwrap();
    fs::create_dir(d.path().join("new")).unwrap();
    fs::write(d.path().join("new/f.txt"), "new\n").unwrap();
    // One with a commit, one just made in a new folder, and a worktree (its `.git` is a file).
    git(d.path(), &["worktree", "add", "-q", "wt", "-b", "x"]);
    git(d.path(), &["clone", "-q", ".", "lib"]);
    git(d.path(), &["init", "-q", "new/repo"]);
    fs::write(d.path().join("new/repo/work.txt"), "work\n").unwrap();
    let st = status(d.path()).await.unwrap().unwrap();
    let all: Vec<String> = st.files.into_iter().map(|f| f.path).collect();
    let err = discard(d.path(), &all).await.unwrap_err();
    assert_eq!(err.code(), "git.nested_repo");
    assert_eq!(err.to_string(), "lib, new/repo, wt");
    for kept in [
        "lib/a.txt",
        "lib/.git/HEAD",
        "new/repo/work.txt",
        "wt/a.txt",
    ] {
        assert!(d.path().join(kept).exists(), "{kept}");
    }
    // The ordinary files are undone all the same.
    assert!(!d.path().join("new/f.txt").exists());
    let text = fs::read_to_string(d.path().join("a.txt")).unwrap();
    assert_eq!(text.replace("\r\n", "\n"), "a\nb\n");
}

#[tokio::test]
async fn unstage_works_before_the_first_commit() {
    let d = repo();
    fs::write(d.path().join("a.txt"), "a\n").unwrap();
    stage(d.path(), &paths(&["a.txt"])).await.unwrap();
    unstage(d.path(), &paths(&["a.txt"])).await.unwrap();
    let st = status(d.path()).await.unwrap().unwrap();
    assert_eq!(st.files[0].work, Some('?'));
}

#[tokio::test]
async fn commit_takes_only_the_staged_side_and_amend_keeps_the_message() {
    let d = repo_with_commit();
    fs::write(d.path().join("a.txt"), "1\n").unwrap();
    fs::write(d.path().join("b.txt"), "2\n").unwrap();
    stage(d.path(), &paths(&["a.txt"])).await.unwrap();
    commit(d.path(), "fix: a", false).await.unwrap();
    let st = status(d.path()).await.unwrap().unwrap();
    assert_eq!(
        st.files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(),
        ["b.txt"]
    );
    stage(d.path(), &paths(&["b.txt"])).await.unwrap();
    commit(d.path(), "", true).await.unwrap();
    let log = run(d.path(), &["log", "--format=%s", "-n", "3"], READ_TIMEOUT)
        .await
        .unwrap();
    assert_eq!(log.lines().collect::<Vec<_>>(), ["fix: a", "first"]);
    assert!(status(d.path()).await.unwrap().unwrap().files.is_empty());
}

#[tokio::test]
async fn a_rewritten_pushed_commit_needs_force_with_lease() {
    let (d, _remote) = with_remote();
    assert!(!status_full(d.path()).await.unwrap().unwrap().no_remote);
    fs::write(d.path().join("a.txt"), "1\n").unwrap();
    stage(d.path(), &paths(&["a.txt"])).await.unwrap();
    commit(d.path(), "one", false).await.unwrap();
    push(d.path(), PushMode::Plain).await.unwrap();
    assert!(status_full(d.path()).await.unwrap().unwrap().head_pushed);
    // Same patch, new message: the upstream only has an older copy.
    commit(d.path(), "one, reworded", true).await.unwrap();
    let st = status_full(d.path()).await.unwrap().unwrap();
    assert_eq!(
        (st.ahead, st.behind, st.behind_patch_equivalent),
        (1, 1, true)
    );
    assert!(push(d.path(), PushMode::Plain).await.is_err());
    push(d.path(), PushMode::ForceWithLease).await.unwrap();
    let st = status_full(d.path()).await.unwrap().unwrap();
    assert_eq!((st.ahead, st.behind), (0, 0));
}

#[tokio::test]
async fn pull_and_sync_reconcile_diverged_branches() {
    let (d, origin) = with_remote();
    // Another clone pushes a commit; this one commits its own.
    let other = tempfile::tempdir().unwrap();
    git(
        other.path(),
        &["clone", "-q", origin.path().to_str().unwrap(), "."],
    );
    git(other.path(), &["config", "user.name", "Other"]);
    git(
        other.path(),
        &["config", "user.email", "other@example.invalid"],
    );
    fs::write(other.path().join("b.txt"), "theirs\n").unwrap();
    git(other.path(), &["add", "-A"]);
    git(other.path(), &["commit", "-q", "-m", "theirs"]);
    git(other.path(), &["push", "-q"]);
    fs::write(d.path().join("c.txt"), "ours\n").unwrap();
    stage(d.path(), &paths(&["c.txt"])).await.unwrap();
    commit(d.path(), "ours", false).await.unwrap();
    remote(d.path(), Remote::Fetch).await.unwrap();
    let st = status_full(d.path()).await.unwrap().unwrap();
    assert_eq!(
        (st.ahead, st.behind, st.behind_patch_equivalent),
        (1, 1, false)
    );
    remote(d.path(), Remote::Sync).await.unwrap();
    let st = status_full(d.path()).await.unwrap().unwrap();
    assert_eq!((st.ahead, st.behind), (0, 0));
    assert!(d.path().join("b.txt").exists());
}

#[tokio::test]
async fn a_branch_is_pushed_again_only_when_its_remote_lacks_the_commit() {
    let (d, _remote) = with_remote();
    git(d.path(), &["checkout", "-q", "-b", "fix", "origin/main"]);
    // Its commit is on the remote, but the branch itself is not.
    assert!(!published(d.path()).await);
    push(d.path(), PushMode::Plain).await.unwrap();
    assert!(published(d.path()).await);
    git(d.path(), &["commit", "-q", "--allow-empty", "-m", "more"]);
    assert!(!published(d.path()).await);
}
