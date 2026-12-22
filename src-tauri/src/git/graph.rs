//! The Git graph (Phase 4 §6.4.6): the commits with their branches and tags, what one changed,
//! and what can be done from one: check it out, start a branch there, cherry-pick or revert it.

use super::compare::{ComparedFile, commit, read_status};
use super::{GitError, READ_TIMEOUT, WRITE_TIMEOUT, merge, run};
use serde::{Deserialize, Serialize};
use std::path::Path;

/// The most commits one graph shows.
const MOST: u32 = 5_000;

/// What a name on a commit is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum GraphRefKind {
    /// The branch checked out.
    Current,
    Branch,
    Remote,
    Tag,
}

/// A branch or tag on a commit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct GraphRef {
    pub name: String,
    pub kind: GraphRefKind,
}

/// One commit.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct GraphCommit {
    pub id: String,
    pub parents: Vec<String>,
    pub refs: Vec<GraphRef>,
    pub author: String,
    /// Unix milliseconds.
    pub at: f64,
    pub subject: String,
}

/// The commits, children before their parents.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct Graph {
    pub commits: Vec<GraphCommit>,
    /// The commit checked out; None before the first one.
    pub head: Option<String>,
    /// Older ones were left out.
    pub more: bool,
}

/// One commit's whole message and files (a merge's, against its first parent).
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct CommitDetails {
    pub message: String,
    pub files: Vec<ComparedFile>,
}

/// What to do from a commit.
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum GraphAction {
    CheckOut,
    /// Checks out a branch that is there.
    Switch {
        name: String,
    },
    /// A new branch there, not checked out.
    Branch {
        name: String,
    },
    CherryPick,
    Revert,
}

/// How it ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum GraphOutcome {
    Done,
    /// The branch has those changes already (or they are undone already).
    Empty,
    /// Stopped on conflicts, to resolve in Review.
    Conflicts,
}

/// The latest `count` commits: of every branch and tag, or only the one checked out.
pub async fn log(dir: &Path, all: bool, count: u32) -> Result<Graph, GitError> {
    let head = super::branches::commit_of(dir, "HEAD").await;
    let count = count.clamp(1, MOST);
    let n = format!("-n{}", count + 1);
    let mut args = vec![
        "log",
        "-z",
        "--topo-order",
        "--decorate=full",
        "--format=%H%x1f%P%x1f%D%x1f%an%x1f%at%x1f%s",
        &n,
    ];
    if all {
        args.extend(["--branches", "--remotes", "--tags"]);
    }
    if head.is_some() {
        args.push("HEAD");
    } else if !all {
        return Ok(Graph {
            commits: Vec::new(),
            head,
            more: false,
        });
    }
    args.push("--");
    let out = run(dir, &args, READ_TIMEOUT).await?;
    let mut commits: Vec<GraphCommit> = out.split('\0').filter_map(read_commit).collect();
    let more = commits.len() > count as usize;
    commits.truncate(count as usize);
    Ok(Graph {
        commits,
        head,
        more: more && count < MOST,
    })
}

/// One record of `log`.
fn read_commit(record: &str) -> Option<GraphCommit> {
    let mut parts = record.splitn(6, '\x1f');
    let id = parts.next().filter(|id| !id.is_empty())?;
    Some(GraphCommit {
        id: id.into(),
        parents: parts.next()?.split_whitespace().map(String::from).collect(),
        refs: parts.next()?.split(", ").filter_map(read_ref).collect(),
        author: parts.next()?.into(),
        at: parts.next()?.parse::<f64>().ok()? * 1000.0,
        subject: parts.next()?.into(),
    })
}

/// One name of git's `%D`; not the bare `HEAD`, nor a remote's (another name for its branch).
fn read_ref(text: &str) -> Option<GraphRef> {
    let (text, current) = match text.strip_prefix("HEAD -> ") {
        Some(rest) => (rest, true),
        None => (text, false),
    };
    let text = text.strip_prefix("tag: ").unwrap_or(text);
    let (name, kind) = if let Some(name) = text.strip_prefix("refs/heads/") {
        let kind = if current {
            GraphRefKind::Current
        } else {
            GraphRefKind::Branch
        };
        (name, kind)
    } else if let Some(name) = text.strip_prefix("refs/remotes/") {
        if name.ends_with("/HEAD") {
            return None;
        }
        (name, GraphRefKind::Remote)
    } else {
        (text.strip_prefix("refs/tags/")?, GraphRefKind::Tag)
    };
    Some(GraphRef {
        name: name.into(),
        kind,
    })
}

/// What commit `id` says and changes.
pub async fn details(dir: &Path, id: &str) -> Result<CommitDetails, GitError> {
    let id = commit(dir, id).await?;
    let message = run(dir, &["log", "-n1", "--format=%B", &id, "--"], READ_TIMEOUT).await?;
    let parent = super::branches::commit_of(dir, &format!("{id}^1")).await;
    let mut args = vec![
        "diff-tree",
        "-r",
        "-z",
        "--no-commit-id",
        "--name-status",
        "--no-renames",
    ];
    match &parent {
        Some(p) => args.extend([p.as_str(), &id]),
        None => args.extend(["--root", &id]),
    }
    args.push("--");
    let files = read_status(&run(dir, &args, READ_TIMEOUT).await?);
    Ok(CommitDetails {
        message: message.trim().into(),
        files,
    })
}

/// Does `action` from commit `id`. Nothing starts over uncommitted changes or an unfinished
/// merge, which it could lose; new files git doesn't know don't count, as git never writes over
/// them.
pub async fn act(dir: &Path, id: &str, action: &GraphAction) -> Result<GraphOutcome, GitError> {
    let id = commit(dir, id).await?;
    let args = ["status", "--porcelain", "--untracked-files=no"];
    if merge::unfinished(dir).await? || !run(dir, &args, READ_TIMEOUT).await?.is_empty() {
        return Err(GitError::Uncommitted);
    }
    match action {
        GraphAction::CheckOut => {
            run(dir, &["switch", "-q", "--detach", &id], WRITE_TIMEOUT).await?;
            Ok(GraphOutcome::Done)
        }
        GraphAction::Switch { name } => {
            commit(dir, &format!("refs/heads/{name}")).await?;
            run(dir, &["switch", "-q", "--no-guess", name], WRITE_TIMEOUT).await?;
            Ok(GraphOutcome::Done)
        }
        GraphAction::Branch { name } => {
            let name = name.trim();
            // `--branch` also refuses a leading dash, so the name is never an option.
            let args = ["check-ref-format", "--branch", name];
            if name.is_empty() || run(dir, &args, READ_TIMEOUT).await.is_err() {
                return Err(GitError::BranchName);
            }
            run(dir, &["branch", "--no-track", name, &id], WRITE_TIMEOUT).await?;
            Ok(GraphOutcome::Done)
        }
        GraphAction::CherryPick => apply(dir, "cherry-pick", &id).await,
        GraphAction::Revert => apply(dir, "revert", &id).await,
    }
}

/// `git cherry-pick` or `git revert` of `id`; a merge commit counts as what it brought in.
async fn apply(dir: &Path, op: &str, id: &str) -> Result<GraphOutcome, GitError> {
    let mut args = vec!["-c", merge::DIFF3, op];
    if op == "revert" {
        args.push("--no-edit");
    }
    if super::branches::commit_of(dir, &format!("{id}^2"))
        .await
        .is_some()
    {
        args.extend(["-m", "1"]);
    }
    args.push(id);
    let Err(failed) = run(dir, &args, WRITE_TIMEOUT).await else {
        return Ok(GraphOutcome::Done);
    };
    let args = ["ls-files", "--unmerged", "-z"];
    if !run(dir, &args, READ_TIMEOUT).await?.is_empty() {
        return Ok(GraphOutcome::Conflicts);
    }
    // No conflict and no commit: nothing was left to change, or something (a hook) refused.
    let empty = run(dir, &["diff", "--quiet", "HEAD", "--"], READ_TIMEOUT)
        .await
        .is_ok();
    if merge::unfinished(dir).await? {
        merge::abort(dir).await?;
    }
    // A pick git refused to start leaves the folder as it was too: its message says which.
    let nothing = matches!(&failed, GitError::Failed(m)
        if m.contains("is now empty") || m.contains("nothing to commit") || m.contains("nothing added to commit"));
    if empty && nothing {
        Ok(GraphOutcome::Empty)
    } else {
        Err(failed)
    }
}

#[cfg(test)]
mod tests {
    use super::super::testing::*;
    use super::*;

    /// Commits `text` as a file and returns the commit's id.
    async fn save(dir: &Path, file: &str, text: &str, message: &str) -> String {
        std::fs::write(dir.join(file), text).unwrap();
        git(dir, &["add", "-A"]);
        git(dir, &["commit", "-q", "-m", message]);
        commit(dir, "HEAD").await.unwrap()
    }

    #[tokio::test]
    async fn the_log_has_parents_names_and_merges() {
        let d = repo_with_commit();
        let p = d.path();
        let first = commit(p, "HEAD").await.unwrap();
        git(p, &["tag", "v1"]);
        git(p, &["switch", "-q", "-c", "a,b"]);
        let side = save(p, "b.txt", "b\n", "side\n\nwhy it was made").await;
        git(p, &["switch", "-q", "main"]);
        git(p, &["merge", "-q", "--no-ff", "-m", "join", "a,b"]);
        let g = log(p, true, 200).await.unwrap();
        let ids: Vec<_> = g.commits.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(ids[1..], [side.as_str(), first.as_str()]);
        assert_eq!(g.head.as_deref(), Some(ids[0]));
        assert_eq!(g.commits[0].parents, [first.clone(), side.clone()]);
        let refs = |i: usize| g.commits[i].refs.clone();
        let named = |name: &str, kind| {
            vec![GraphRef {
                name: name.into(),
                kind,
            }]
        };
        assert_eq!(refs(0), named("main", GraphRefKind::Current));
        assert_eq!(refs(1), named("a,b", GraphRefKind::Branch));
        assert_eq!(refs(2), named("v1", GraphRefKind::Tag));
        assert!(!g.more);
        let g = log(p, false, 1).await.unwrap();
        assert!(g.more && g.commits.len() == 1);

        // The merge shows what it brought in; the first commit, everything.
        let d = details(p, ids[0]).await.unwrap();
        assert_eq!(d.files[0].path, "b.txt");
        assert_eq!(details(p, &first).await.unwrap().files[0].code, 'A');
        let d = details(p, &side).await.unwrap();
        assert_eq!(d.message, "side\n\nwhy it was made");
    }

    #[tokio::test]
    async fn a_folder_without_commits_has_an_empty_graph() {
        let d = repo();
        for all in [true, false] {
            assert!(log(d.path(), all, 9).await.unwrap().commits.is_empty());
        }
    }

    #[test]
    fn a_remotes_head_is_no_name() {
        assert_eq!(read_ref("refs/remotes/origin/HEAD"), None);
        assert_eq!(read_ref("HEAD"), None);
        let r = read_ref("refs/remotes/origin/main").unwrap();
        assert_eq!(
            (r.name.as_str(), r.kind),
            ("origin/main", GraphRefKind::Remote)
        );
    }

    #[tokio::test]
    async fn picks_reverts_and_says_when_nothing_is_left() {
        let d = repo_with_commit();
        let p = d.path();
        git(p, &["switch", "-q", "-c", "side"]);
        let side = save(p, "b.txt", "b\n", "side").await;
        git(p, &["switch", "-q", "main"]);
        save(p, "c.txt", "c\n", "main").await;
        let done = act(p, &side, &GraphAction::CherryPick).await.unwrap();
        assert_eq!(done, GraphOutcome::Done);
        assert!(p.join("b.txt").exists());
        let again = act(p, &side, &GraphAction::CherryPick).await.unwrap();
        assert_eq!(again, GraphOutcome::Empty);
        assert!(!merge::unfinished(p).await.unwrap());
        let done = act(p, &side, &GraphAction::Revert).await.unwrap();
        assert_eq!(done, GraphOutcome::Done);
        assert!(!p.join("b.txt").exists());
        let again = act(p, &side, &GraphAction::Revert).await;
        assert_eq!(again.unwrap(), GraphOutcome::Empty);
        assert!(!merge::unfinished(p).await.unwrap());
    }

    #[tokio::test]
    async fn conflicts_are_left_to_resolve_and_can_be_cancelled_or_finished() {
        let d = repo_with_commit();
        let p = d.path();
        git(p, &["switch", "-q", "-c", "side"]);
        let side = save(p, "a.txt", "side\n", "side").await;
        git(p, &["switch", "-q", "main"]);
        let main = save(p, "a.txt", "main\n", "main").await;
        for action in [GraphAction::CherryPick, GraphAction::Revert] {
            let from = if matches!(action, GraphAction::Revert) {
                commit(p, "main^").await.unwrap()
            } else {
                side.clone()
            };
            assert_eq!(
                act(p, &from, &action).await.unwrap(),
                GraphOutcome::Conflicts
            );
            assert_eq!(merge::merging(p).await, Some(from[..7].to_string()));
            let again = act(p, &from, &action).await.unwrap_err();
            assert_eq!(again.code(), "git.uncommitted");
            merge::abort(p).await.unwrap();
            assert_eq!(commit(p, "HEAD").await.unwrap(), main);
        }
        act(p, &side, &GraphAction::CherryPick).await.unwrap();
        std::fs::write(p.join("a.txt"), "both\n").unwrap();
        git(p, &["add", "-A"]);
        merge::finish(p).await.unwrap();
        assert_eq!(details(p, "HEAD").await.unwrap().message, "side");
        assert_eq!(merge::merging(p).await, None);
    }

    #[tokio::test]
    async fn uncommitted_changes_stop_it_and_names_are_checked() {
        let d = repo_with_commit();
        let p = d.path();
        let first = commit(p, "HEAD").await.unwrap();
        for bad in ["", "-D", "a b", "a..b"] {
            let action = GraphAction::Branch { name: bad.into() };
            let e = act(p, &first, &action).await.unwrap_err();
            assert_eq!(e.code(), "git.branch_name", "{bad}");
        }
        let action = GraphAction::Branch {
            name: "new/one".into(),
        };
        act(p, &first, &action).await.unwrap();
        assert_eq!(commit(p, "refs/heads/new/one").await.unwrap(), first);
        std::fs::write(p.join("new.txt"), "x").unwrap();
        act(p, &first, &GraphAction::CheckOut).await.unwrap();
        let g = log(p, false, 9).await.unwrap();
        assert!(
            g.commits[0]
                .refs
                .iter()
                .all(|r| r.kind != GraphRefKind::Current)
        );
        let back = GraphAction::Switch {
            name: "main".into(),
        };
        act(p, &first, &back).await.unwrap();
        let g = log(p, false, 9).await.unwrap();
        assert_eq!(g.commits[0].refs[0].kind, GraphRefKind::Current);
        let option = GraphAction::Switch {
            name: "--detach".into(),
        };
        assert!(act(p, &first, &option).await.is_err());
        std::fs::write(p.join("a.txt"), "changed").unwrap();
        let e = act(p, &first, &GraphAction::CheckOut).await.unwrap_err();
        assert_eq!(e.code(), "git.uncommitted");
    }
}
