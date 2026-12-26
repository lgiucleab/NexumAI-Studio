//! Task folders (Phase 4 §6.1.8, Orca's behaviour): a project folder that is not a repository
//! but holds several. A chat's worktree is then one folder with a worktree of each repository
//! it needs, all on the same branch, and links to the project's loose files (`AGENTS.md`),
//! which are the originals. Which repositories a folder has is kept in `task_repos`.

use super::{hooks, worktree_files};
use crate::git::{self, READ_TIMEOUT, branches};
use crate::sessions::Session;
use crate::storage::{Db, StorageError, path_text};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::io;
use std::path::{Path, PathBuf};

/// The most entries looked at in one loose folder; a bigger one (dependencies) is not linked.
const MAX_LOOSE: usize = 4096;

/// What the user chose for one of a project's repositories. This device only.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct RepoSettings {
    /// Its folder, relative to the project's, with `/`.
    pub name: String,
    /// New chats start without it.
    pub unticked: bool,
    /// The remote its branches are pushed to; `None` = origin.
    pub remote: Option<String>,
    /// What its worktrees start from (a full ref); `None` = the remote's default branch when a
    /// remote was chosen, else the branch checked out.
    pub base_ref: Option<String>,
}

/// A repository a new chat needs, and what its worktree starts from (`None` = its setting).
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RepoPick {
    pub name: String,
    #[serde(default)]
    pub base: Option<String>,
}

/// One of a project's repositories, as the UI lists it.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRepo {
    pub name: String,
    /// The branch checked out.
    pub branch: Option<String>,
    pub has_commits: bool,
    /// What new worktrees start from by the project's settings (a full ref); `None` = the branch
    /// checked out.
    pub base: Option<String>,
    pub remotes: Vec<String>,
}

/// A worktree a chat works in and the repository it belongs to.
#[derive(Debug, Clone, PartialEq)]
pub struct Checkout {
    pub repo: PathBuf,
    pub path: PathBuf,
    /// What its branch was made from; `None` = the branch the repository had checked out.
    pub base: Option<String>,
    /// The base new worktrees get by setting.
    pub default: Option<String>,
}

/// The repositories in `dir` (two levels deep), by folder; none when it is in a repository.
/// Linked worktrees and submodules (whose `.git` is a file) are not listed.
pub fn find(dir: &Path) -> Vec<String> {
    fn walk(dir: &Path, prefix: &str, deeper: bool, found: &mut Vec<String>) {
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let folder = entry.file_type().is_ok_and(|t| t.is_dir());
            if !folder || name.starts_with('.') || name == "node_modules" {
                continue;
            }
            let rel = format!("{prefix}{name}");
            if entry.path().join(".git").is_dir() {
                found.push(rel);
            } else if deeper {
                walk(&entry.path(), &format!("{rel}/"), false, found);
            }
        }
    }
    let mut found = Vec::new();
    if !dir.ancestors().any(|a| a.join(".git").exists()) {
        walk(dir, "", true, &mut found);
    }
    found.sort();
    found
}

/// The repository `name` in `dir`: a plain folder in it, reached without a link.
pub fn inside(dir: &Path, name: &str) -> Option<PathBuf> {
    let clean = worktree_files::clean_path(name).filter(|c| c == name)?;
    let path = dir.join(&clean);
    let linked = path.is_symlink() || !worktree_files::no_link_above(dir, &clean);
    (!linked && path.join(".git").exists()).then_some(path)
}

/// The repositories in the project folder `dir`, for the composer and Settings.
pub async fn list(dir: &Path, chosen: &[RepoSettings]) -> Vec<ProjectRepo> {
    let mut all = Vec::new();
    for name in find(dir) {
        let repo = dir.join(&name);
        let branch = git::run(&repo, &["symbolic-ref", "--short", "HEAD"], READ_TIMEOUT);
        let remotes = git::run(&repo, &["remote"], READ_TIMEOUT);
        let base = usual_base(&repo, chosen.iter().find(|c| c.name == name));
        let head = branches::commit_of(&repo, "HEAD");
        let (branch, remotes, head, base) = tokio::join!(branch, remotes, head, base);
        all.push(ProjectRepo {
            name,
            branch: branch.ok().map(|b| b.trim().to_owned()),
            has_commits: head.is_some(),
            base,
            remotes: remotes
                .map(|r| r.lines().map(str::to_owned).collect())
                .unwrap_or_default(),
        });
    }
    all
}

/// The repositories a new chat gets when nothing was picked: those with a commit that Settings
/// didn't untick.
pub async fn usual(dir: &Path, chosen: &[RepoSettings]) -> Vec<RepoPick> {
    let unticked = |name: &str| chosen.iter().any(|c| c.name == name && c.unticked);
    let mut picks = Vec::new();
    for name in find(dir) {
        if !unticked(&name)
            && branches::commit_of(&dir.join(&name), "HEAD")
                .await
                .is_some()
        {
            picks.push(RepoPick { name, base: None });
        }
    }
    picks
}

/// What a new worktree of `repo` starts from, by its settings: the base chosen, else the
/// chosen remote's default branch.
pub async fn usual_base(repo: &Path, chosen: Option<&RepoSettings>) -> Option<String> {
    let chosen = chosen?;
    if chosen.base_ref.is_some() {
        return chosen.base_ref.clone();
    }
    let head = format!("refs/remotes/{}/HEAD", chosen.remote.as_deref()?);
    let base = git::run(repo, &["symbolic-ref", "--quiet", &head], READ_TIMEOUT).await;
    base.ok().map(|b| b.trim().to_owned())
}

/// Remembers which repositories the task folder `folder` has, and their bases.
pub fn record(db: &Db, folder: &Path, repos: &[RepoPick]) -> Result<(), StorageError> {
    let folder = path_text(folder)?.to_owned();
    db.tx(|c| {
        for r in repos {
            c.execute(
                "INSERT INTO task_repos (folder, name, base) VALUES (?1, ?2, ?3)",
                params![folder, r.name, r.base],
            )?;
        }
        Ok(())
    })
}

/// Forgets a removed task folder.
pub fn forget(db: &Db, folder: &Path) -> Result<(), StorageError> {
    let folder = path_text(folder)?.to_owned();
    db.with(|c| c.execute("DELETE FROM task_repos WHERE folder = ?1", [folder]))?;
    Ok(())
}

/// The worktrees a chat works in: one, or one per repository of its task folder.
pub fn checkouts(db: &Db, s: &Session, project: &Path) -> Result<Vec<Checkout>, StorageError> {
    let Some(path) = &s.worktree_path else {
        return Ok(Vec::new());
    };
    let settings = hooks::settings(db, s.project_id)?;
    if s.repos.is_empty() {
        return Ok(vec![Checkout {
            repo: project.into(),
            path: path.clone(),
            base: s.base.clone(),
            default: settings.base_ref,
        }]);
    }
    let folder = path_text(path)?.to_owned();
    let rows: Vec<(String, Option<String>)> = db.with(|c| {
        c.prepare("SELECT name, base FROM task_repos WHERE folder = ?1 ORDER BY name")?
            .query_map([folder], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect()
    })?;
    Ok(rows
        .into_iter()
        .map(|(name, base)| Checkout {
            repo: project.join(&name),
            path: path.join(&name),
            base,
            default: settings
                .repos
                .iter()
                .find(|r| r.name == name)
                .and_then(|r| r.base_ref.clone()),
        })
        .collect())
}

/// Links the loose files of `project` (not in a repository) into the task folder `folder`,
/// whose repositories are `members`. Folders are real ones, so what the agent adds or deletes
/// stays in the task; a file that can't be linked is left out.
pub fn link_loose(project: &Path, folder: &Path, members: &[String]) {
    let mut above = HashSet::new();
    for m in members {
        above.extend(m.match_indices('/').map(|(i, _)| m[..i].to_owned()));
    }
    link_level(project, folder, "", members, &above);
}

/// [`link_loose`] for one folder on the way to the members (`rel`, ending in `/` or empty).
fn link_level(
    project: &Path,
    folder: &Path,
    rel: &str,
    members: &[String],
    above: &HashSet<String>,
) {
    for entry in std::fs::read_dir(project.join(rel))
        .into_iter()
        .flatten()
        .flatten()
    {
        let rel = format!("{rel}{}", entry.file_name().to_string_lossy());
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_dir() && above.contains(&rel) {
            link_level(project, folder, &format!("{rel}/"), members, above);
        } else if kind.is_file() {
            let _ = link_file(&entry.path(), &folder.join(&rel));
        } else if kind.is_dir() && !members.contains(&rel) {
            for file in loose_files(&entry.path()) {
                if let Ok(rel) = file.strip_prefix(project) {
                    let _ = link_file(&file, &folder.join(rel));
                }
            }
        }
    }
}

/// The files under `root`, without links and other repositories; none when it is too big.
fn loose_files(root: &Path) -> Vec<PathBuf> {
    let (mut files, mut pending) = (Vec::new(), vec![root.to_path_buf()]);
    let mut left = MAX_LOOSE;
    while let Some(dir) = pending.pop() {
        if dir.join(".git").exists() {
            continue;
        }
        for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            let Some(l) = left.checked_sub(1) else {
                return Vec::new();
            };
            left = l;
            match entry.file_type() {
                Ok(t) if t.is_dir() => pending.push(entry.path()),
                Ok(t) if t.is_file() => files.push(entry.path()),
                _ => {}
            }
        }
    }
    files
}

/// Links one file, its folders made. Windows without the right to make symlinks gets a hard
/// link, which is the same file too.
fn link_file(source: &Path, target: &Path) -> io::Result<()> {
    if let Some(dir) = target.parent() {
        std::fs::create_dir_all(dir)?;
    }
    #[cfg(unix)]
    return std::os::unix::fs::symlink(source, target);
    #[cfg(windows)]
    return std::os::windows::fs::symlink_file(source, target)
        .or_else(|_| std::fs::hard_link(source, target));
}

/// How many files in a task folder are neither links nor in one of its repositories: work of
/// the agent's that exists nowhere else. (Windows' hard links count too: such a folder is only
/// removed by hand.)
pub fn loose_work(folder: &Path, members: &[PathBuf]) -> u32 {
    let mut count = 0;
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let path = entry.path();
        match entry.file_type() {
            Ok(t) if t.is_dir() && !members.contains(&path) => count += loose_work(&path, members),
            Ok(t) if t.is_file() => count += 1,
            _ => {}
        }
    }
    count
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::testing::git;

    /// A folder with the repositories `api` and `apps/web`, a linked worktree and loose files.
    fn project() -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        for name in ["api", "apps/web"] {
            std::fs::create_dir_all(d.path().join(name)).unwrap();
            git(&d.path().join(name), &["init", "-q"]);
        }
        std::fs::create_dir_all(d.path().join("copy")).unwrap();
        std::fs::write(d.path().join("copy/.git"), "gitdir: x").unwrap();
        std::fs::create_dir_all(d.path().join("docs/deep")).unwrap();
        for file in ["AGENTS.md", "docs/deep/a.md", "apps/README.md"] {
            std::fs::write(d.path().join(file), "text").unwrap();
        }
        d
    }

    #[test]
    fn finds_repositories_two_levels_deep() {
        let d = project();
        assert_eq!(find(d.path()), ["api", "apps/web"]);
        assert!(find(&d.path().join("api")).is_empty(), "in a repository");
    }

    #[test]
    fn a_repository_is_only_found_inside_the_folder() {
        let d = project();
        let api = d.path().join("api");
        assert_eq!(inside(d.path(), "api"), Some(api.clone()));
        assert_eq!(inside(&api, "../api"), None);
        assert_eq!(inside(d.path(), "docs"), None);
        assert_eq!(inside(d.path(), ""), None);
    }

    #[test]
    fn links_loose_files_but_no_repository() {
        let (d, task) = (project(), tempfile::tempdir().unwrap());
        std::fs::create_dir_all(task.path().join("apps/web")).unwrap();
        link_loose(d.path(), task.path(), &["apps/web".into()]);
        for file in ["AGENTS.md", "docs/deep/a.md", "apps/README.md"] {
            assert!(task.path().join(file).is_file(), "{file}");
        }
        assert!(!task.path().join("api").exists() && !task.path().join("copy").exists());
        // The links are the originals; what the agent adds is not.
        std::fs::write(task.path().join("AGENTS.md"), "new").unwrap();
        let original = std::fs::read_to_string(d.path().join("AGENTS.md")).unwrap();
        assert_eq!(original, "new");
        let members = [task.path().join("apps/web")];
        #[cfg(unix)]
        assert_eq!(loose_work(task.path(), &members), 0);
        std::fs::write(task.path().join("docs/notes.md"), "n").unwrap();
        std::fs::write(task.path().join("apps/web/in-repo"), "n").unwrap();
        #[cfg(unix)]
        assert_eq!(loose_work(task.path(), &members), 1);
    }
}
