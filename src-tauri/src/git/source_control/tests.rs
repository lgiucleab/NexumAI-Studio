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
    assert_eq!(
        fs::read_to_string(d.path().join("a.txt")).unwrap(),
        "a\nb\n"
    );
    assert!(!d.path().join("b c.txt").exists());
    assert!(discard(d.path(), &paths(&["../x"])).await.is_err());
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

#[test]
fn pr_view_reads_state_and_rolls_up_checks() {
    let pr = |state: &str, draft: bool, checks: &str| {
        parse_pr(&format!(
            r#"{{"number":42,"url":"https://github.com/o/r/pull/42","state":"{state}","isDraft":{draft},"statusCheckRollup":{checks}}}"#
        ))
        .unwrap()
    };
    let ok = r#"[{"status":"COMPLETED","conclusion":"SUCCESS"},{"state":"SUCCESS"}]"#;
    assert_eq!(
        pr("OPEN", false, ok),
        PrInfo {
            number: 42,
            url: "https://github.com/o/r/pull/42".into(),
            state: PrState::Open,
            checks: Checks::Passing,
        }
    );
    assert_eq!(pr("OPEN", true, "[]").state, PrState::Draft);
    assert_eq!(pr("OPEN", true, "[]").checks, Checks::None);
    assert_eq!(pr("MERGED", false, ok).state, PrState::Merged);
    let running = r#"[{"status":"IN_PROGRESS","conclusion":""},{"status":"COMPLETED","conclusion":"SUCCESS"}]"#;
    assert_eq!(pr("OPEN", false, running).checks, Checks::Pending);
    let failed = r#"[{"status":"IN_PROGRESS","conclusion":""},{"status":"COMPLETED","conclusion":"FAILURE"}]"#;
    assert_eq!(pr("OPEN", false, failed).checks, Checks::Failing);
    assert!(parse_pr("no pull requests found").is_none());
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
