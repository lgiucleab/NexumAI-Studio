//! Worktrees of a project that Nexum didn't make (Phase 4 §6.1.9): agents' own, GSD's, or ones
//! added by hand, found with `git worktree list`. Nexum only lists them and starts chats in
//! them; it never deletes one. The sources are Orca's (https://github.com/stablyai/orca), MIT,
//! Copyright (c) 2026 Lovecast Inc.

use super::{GitError, READ_TIMEOUT, run};
use serde::Serialize;
use std::path::{Path, PathBuf};

/// Which tool made a worktree, told by the folder it is in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum WorktreeSource {
    /// `.claude/worktrees/` in a checkout of the repository.
    Claude,
    /// `.gsd-workspaces/` in one.
    Gsd,
    Other,
}

/// A worktree made outside Nexum.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct OtherWorktree {
    /// Where a chat works in it: the project's own subfolder, when it has one.
    pub path: PathBuf,
    /// Its folder's name.
    pub name: String,
    /// Its folder as shown: from the main checkout when it is in or beside it.
    pub place: String,
    /// The branch checked out; `None` when detached.
    pub branch: Option<String>,
    pub source: WorktreeSource,
}

/// The checkouts in `git worktree list --porcelain`: folder and branch, the main one first.
/// Bare repositories and folders that are gone are left out.
fn parse(out: &str) -> Vec<(PathBuf, Option<String>)> {
    out.split("\n\n")
        .filter_map(|record| {
            let field = |name: &str| record.lines().find_map(|l| l.strip_prefix(name));
            let gone = |l: &str| l == "bare" || l == "prunable" || l.starts_with("prunable ");
            // Rebuilt from its parts: git writes `/` on Windows too.
            let path: PathBuf = Path::new(field("worktree ")?).components().collect();
            (!record.lines().any(gone)).then(|| {
                let branch = field("branch refs/heads/").map(str::to_owned);
                (path, branch)
            })
        })
        .collect()
}

/// Which tool made the worktree at `path`, given every checkout of the repository.
fn source(path: &Path, checkouts: &[(PathBuf, Option<String>)]) -> WorktreeSource {
    let made_in = |root: &[&str]| {
        checkouts.iter().any(|(checkout, _)| {
            let root = root.iter().fold(checkout.clone(), |p, part| p.join(part));
            path != root && path.starts_with(root)
        })
    };
    if made_in(&[".claude", "worktrees"]) {
        WorktreeSource::Claude
    } else if made_in(&[".gsd-workspaces"]) {
        WorktreeSource::Gsd
    } else {
        WorktreeSource::Other
    }
}

/// The worktrees of the project in `dir` that are neither its own checkout, the main one, nor in
/// `own`, where Nexum makes its worktrees. None when it is not in a repository.
pub async fn list(dir: &Path, own: &Path) -> Result<Vec<OtherWorktree>, GitError> {
    let args = ["rev-parse", "--show-toplevel", "--show-prefix"];
    let at = match run(dir, &args, READ_TIMEOUT).await {
        Ok(at) => at,
        Err(GitError::NotRepo) => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    let mut at = at.lines();
    // Links are resolved on both sides: git lists real folders.
    let real = |p: &Path| std::fs::canonicalize(p).unwrap_or_else(|_| p.to_owned());
    let here = real(Path::new(at.next().unwrap_or_default()));
    let prefix = at.next().unwrap_or_default().trim_end_matches('/');
    let own = real(own);
    let out = run(dir, &["worktree", "list", "--porcelain"], READ_TIMEOUT).await?;
    // A bare repository's own record comes first too, and has no checkout.
    let bare = out
        .split("\n\n")
        .next()
        .is_some_and(|r| r.contains("\nbare"));
    let all = parse(&out);
    let main = (!bare)
        .then(|| all.first())
        .flatten()
        .map(|(p, _)| p.clone());
    Ok(all
        .iter()
        .filter(|(path, _)| {
            let resolved = real(path);
            path.is_dir()
                && Some(path) != main.as_ref()
                && resolved != here
                && !resolved.starts_with(&own)
        })
        .map(|(path, branch)| {
            let inner = path.join(prefix);
            OtherWorktree {
                path: if !prefix.is_empty() && inner.is_dir() {
                    inner
                } else {
                    path.clone()
                },
                name: path
                    .file_name()
                    .unwrap_or(path.as_os_str())
                    .to_string_lossy()
                    .into_owned(),
                place: place(path, main.as_deref()),
                branch: branch.clone(),
                source: source(path, &all),
            }
        })
        .collect())
}

/// `path` as shown: `.claude/worktrees/x`, `../demo-hotfix`, or whole when it is elsewhere.
fn place(path: &Path, main: Option<&Path>) -> String {
    let near = main.and_then(|main| match path.strip_prefix(main) {
        Ok(inside) => Some(inside.to_owned()),
        Err(_) => {
            let beside = path.strip_prefix(main.parent()?).ok()?;
            Some(Path::new("..").join(beside))
        }
    });
    near.as_deref().unwrap_or(path).display().to_string()
}

#[cfg(test)]
mod tests {
    use super::super::testing::{git, repo_with_commit};
    use super::*;

    /// A project beside other folders, with one worktree of each kind.
    fn project(d: &Path) -> (PathBuf, PathBuf) {
        let (repo, own) = (d.join("demo"), d.join("data/worktrees"));
        std::fs::create_dir_all(&own).unwrap();
        git(d, &["clone", "-q", "seed", "demo"]);
        let add = |path: &str, more: &[&str]| {
            git(&repo, &[&["worktree", "add", "-q", path], more].concat())
        };
        add(".claude/worktrees/agent-a41", &["-b", "worktree-agent-a41"]);
        add(".gsd-workspaces/plan", &["-b", "plan"]);
        add("../demo-hotfix", &["--detach"]);
        add("../data/worktrees/0199", &["-b", "nexum/x"]);
        add("../gone", &["-b", "gone"]);
        std::fs::remove_dir_all(d.join("gone")).unwrap();
        (repo, own)
    }

    /// A folder holding `seed`, a repository with a commit that has a subfolder `app`.
    fn folder() -> tempfile::TempDir {
        let (d, seed) = (tempfile::tempdir().unwrap(), repo_with_commit());
        std::fs::create_dir(seed.path().join("app")).unwrap();
        std::fs::write(seed.path().join("app/b.txt"), "b").unwrap();
        git(seed.path(), &["add", "-A"]);
        git(seed.path(), &["commit", "-q", "-m", "app"]);
        let from = seed.path().to_string_lossy().into_owned();
        git(d.path(), &["clone", "-q", "--bare", &from, "seed"]);
        d
    }

    #[tokio::test]
    async fn lists_only_the_worktrees_others_made() {
        let d = folder();
        let (repo, own) = project(d.path());
        let mut found = list(&repo, &own).await.unwrap();
        found.sort_by(|a, b| a.name.cmp(&b.name));
        let seen: Vec<_> = found
            .iter()
            .map(|w| (w.name.as_str(), w.branch.as_deref(), w.source))
            .collect();
        assert_eq!(
            seen,
            [
                (
                    "agent-a41",
                    Some("worktree-agent-a41"),
                    WorktreeSource::Claude
                ),
                ("demo-hotfix", None, WorktreeSource::Other),
                ("plan", Some("plan"), WorktreeSource::Gsd),
            ]
        );
        let shown = |parts: &[&str]| parts.iter().collect::<PathBuf>().display().to_string();
        assert_eq!(
            found[0].place,
            shown(&[".claude", "worktrees", "agent-a41"])
        );
        assert_eq!(found[1].place, shown(&["..", "demo-hotfix"]));
        // A project in a subfolder works in the same one, and one that is itself a worktree
        // lists the rest.
        let inner = list(&repo.join("app"), &own).await.unwrap();
        assert!(inner.iter().all(|w| w.path.ends_with("app")));
        let hotfix = list(&d.path().join("demo-hotfix"), &own).await.unwrap();
        assert_eq!(hotfix.len(), 2);
    }

    #[tokio::test]
    async fn a_folder_without_a_repository_has_none() {
        let d = tempfile::tempdir().unwrap();
        assert_eq!(list(d.path(), d.path()).await.unwrap(), []);
    }
}
