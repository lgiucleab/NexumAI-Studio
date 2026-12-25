//! Files a fresh worktree lacks because git ignores them (Phase 4 §6.1.2, Orca's behaviour):
//! `.worktreeinclude` at the repository's root lists ignored files and folders to copy into
//! each new worktree, and the repo file's `worktree.sharedDirectories` lists ignored folders
//! to link instead, so one install serves every worktree. Both are read from the main
//! checkout. Nothing here stops a worktree from being created.

use super::hooks;
use crate::git::{self, READ_TIMEOUT};
use crate::process::StopSignal;
use std::collections::HashSet;
use std::ffi::OsStr;
use std::io;
use std::path::{Path, PathBuf};

/// The list of ignored paths to copy, one literal path per line.
pub(super) const INCLUDE_FILE: &str = ".worktreeinclude";
/// Orca's limits: a bigger list is ignored, later entries are dropped.
const MAX_FILE: u64 = 256 * 1024;
const MAX_ENTRIES: usize = 1000;

/// What all of one worktree's copies may add up to, so a huge folder can't stall creation.
struct Budget {
    bytes: u64,
    entries: u64,
    /// Files looked at while measuring; refused folders use it up too.
    walk: u64,
    /// Raised when the worktree is no longer wanted.
    stop: StopSignal,
}

impl Budget {
    /// Orca's limits, for a copy `stop` can end.
    fn new(stop: StopSignal) -> Self {
        Self {
            bytes: 2 * 1024 * 1024 * 1024,
            entries: 50_000,
            walk: 250_000,
            stop,
        }
    }
}

/// Clones a file or folder, or fails leaving nothing.
type CloneFn = fn(&Path, &Path) -> io::Result<()>;

/// `raw` as a path under the repository's root with `/` separators, or `None` when it could
/// point outside it or into `.git`.
pub fn clean_path(raw: &str) -> Option<String> {
    let path = raw.trim().replace('\\', "/");
    let path = path.strip_prefix("./").unwrap_or(&path);
    let path = path.trim_end_matches('/');
    let drive = path.as_bytes().get(1) == Some(&b':');
    let bad = |s: &str| matches!(s, "" | "." | "..") || s.eq_ignore_ascii_case(".git");
    (!drive && !path.split('/').any(bad)).then(|| path.to_owned())
}

/// The usable entries of a `.worktreeinclude`. As in Orca they are literal paths: globs and
/// `!` lines are skipped.
pub(super) fn parse_include(text: &str) -> Vec<String> {
    let mut seen = HashSet::new();
    text.lines()
        .map(str::trim)
        .filter(|l| !l.starts_with(['#', '!']) && !l.contains(['*', '?']))
        .filter_map(clean_path)
        .filter(|p| seen.insert(p.clone()))
        .take(MAX_ENTRIES)
        .collect()
}

/// Fills the new `worktree` from the checkout `project` is in: `own` (Settings' "Shared
/// paths"), then the repo file's shared folders, then `.worktreeinclude`. Returns the listed paths that
/// could not be copied (over the budget, or a failed copy). `begin` is told when there is
/// anything to bring over; once `stop` is raised the rest is left out.
pub async fn fill(
    project: &Path,
    worktree: &Path,
    own: &[String],
    stop: &StopSignal,
    begin: &(dyn Fn() + Send + Sync),
) -> Vec<String> {
    fill_with(project, worktree, own, stop, begin, clone).await
}

/// An entry at the top of a project's checkout, offered as a shared path.
#[derive(Debug, Clone, PartialEq, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TopEntry {
    pub name: String,
    pub is_folder: bool,
}

/// What is at the top of the checkout `project` is in, folders first; empty when unreadable.
pub async fn top_entries(project: &Path) -> Vec<TopEntry> {
    let Some(root) = top_level(project).await else {
        return Vec::new();
    };
    let mut entries: Vec<TopEntry> = std::fs::read_dir(&root)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| TopEntry {
            name: e.file_name().to_string_lossy().into_owned(),
            is_folder: e.path().is_dir(),
        })
        .filter(|e| e.name != ".git")
        .collect();
    entries.sort_by(|a, b| (!a.is_folder, &a.name).cmp(&(!b.is_folder, &b.name)));
    entries
}

/// The root of the checkout `project` is in.
async fn top_level(project: &Path) -> Option<PathBuf> {
    let top = git::run(project, &["rev-parse", "--show-toplevel"], READ_TIMEOUT).await;
    Some(PathBuf::from(top.ok()?.trim_end_matches(['\r', '\n'])))
}

/// [`fill`], with the function that clones a file or folder.
async fn fill_with(
    project: &Path,
    worktree: &Path,
    own: &[String],
    stop: &StopSignal,
    begin: &(dyn Fn() + Send + Sync),
    clone: CloneFn,
) -> Vec<String> {
    let Some(root) = top_level(project).await else {
        return Vec::new();
    };
    let shared = match hooks::read_repo_file(&root) {
        Ok(Some((_, file))) => file.shared_directories,
        _ => Vec::new(),
    };
    let own = present(&root, own.to_vec(), false);
    let shared = usable(&root, shared, true).await;
    let include = usable(&root, read_include(&root), false).await;
    if !(own.is_empty() && shared.is_empty() && include.is_empty()) {
        begin();
    }

    // The user's own list first: cloned, else linked, else copied.
    let mut copies = own_paths(&root, worktree, own, stop, clone).await;
    share_all(&root, worktree, &shared).await;
    copies.extend(include);
    if copies.is_empty() {
        return Vec::new();
    }
    let worktree = worktree.to_path_buf();
    let listed = copies.clone();
    let budget = Budget::new(stop.clone());
    tokio::task::spawn_blocking(move || copy_all(&root, &worktree, &copies, budget))
        .await
        .unwrap_or(listed)
}

/// Clones each of the user's own `paths` into `worktree`, or links it. Returns those to copy
/// instead: git doesn't ignore them, so their link could be committed, or linking failed.
async fn own_paths(
    root: &Path,
    worktree: &Path,
    paths: Vec<String>,
    stop: &StopSignal,
    clone: CloneFn,
) -> Vec<String> {
    let (from, to) = (root.to_path_buf(), worktree.to_path_buf());
    let all = paths.clone();
    let stop = stop.clone();
    // Cloning a big folder takes a while.
    let rest = tokio::task::spawn_blocking(move || {
        let mut rest = paths;
        rest.retain(|rel| match free_target(&to, rel) {
            _ if *stop.borrow() => true,
            Ok(Some(target)) => clone(&from.join(rel), &target).is_err(),
            Ok(None) => false,
            Err(_) => true,
        });
        rest
    })
    .await
    .unwrap_or(all);
    let ignored = ignored(root, &rest).await;
    let (link, mut copy): (Vec<_>, Vec<_>) = rest.into_iter().partition(|p| ignored.contains(p));
    copy.extend(share_all(root, worktree, &link).await);
    copy
}

/// The entries of `root`'s `.worktreeinclude`; none when it is missing, a link or too big.
fn read_include(root: &Path) -> Vec<String> {
    let path = root.join(INCLUDE_FILE);
    match std::fs::symlink_metadata(&path) {
        Ok(m) if m.is_file() && m.len() <= MAX_FILE => std::fs::read_to_string(&path)
            .map(|text| parse_include(&text))
            .unwrap_or_default(),
        _ => Vec::new(),
    }
}

/// The `paths` that exist in `root`, are reached without a link and are ignored by git (an
/// unignored one would show up as a change); only folders when `folders`.
async fn usable(root: &Path, paths: Vec<String>, folders: bool) -> Vec<String> {
    let mut paths = present(root, paths, folders);
    let ignored = ignored(root, &paths).await;
    paths.retain(|p| ignored.contains(p));
    paths
}

/// The `paths` that exist in `root` and are reached without a link; only folders when `folders`.
fn present(root: &Path, mut paths: Vec<String>, folders: bool) -> Vec<String> {
    paths.retain(|p| {
        let full = root.join(p);
        no_link_above(root, p) && full.exists() && (!folders || full.is_dir())
    });
    paths
}

/// Which of `paths` git ignores in the checkout `dir`.
async fn ignored(dir: &Path, paths: &[String]) -> HashSet<String> {
    if paths.is_empty() {
        return HashSet::new();
    }
    let args = ["check-ignore", "-z", "--stdin"].map(OsStr::new);
    // git exits with 1 when none is ignored.
    git::run_full(
        OsStr::new(git::GIT),
        dir,
        &args,
        READ_TIMEOUT,
        Some(&paths.join("\0")),
    )
    .await
    .map(|out| out.split_terminator('\0').map(str::to_owned).collect())
    .unwrap_or_default()
}

/// Whether no folder on the way from `root` to `rel` is a link, which could lead outside.
pub(super) fn no_link_above(root: &Path, rel: &str) -> bool {
    let mut dir = root.to_path_buf();
    let mut parts: Vec<&str> = rel.split('/').collect();
    parts.pop();
    parts.into_iter().all(|part| {
        dir.push(part);
        !dir.is_symlink()
    })
}

/// Where `rel` goes in `worktree`, its parent folders made; `None` when something is already
/// there or a link is on the way.
fn free_target(worktree: &Path, rel: &str) -> io::Result<Option<PathBuf>> {
    let target = worktree.join(rel);
    if !no_link_above(worktree, rel) || target.symlink_metadata().is_ok() {
        return Ok(None);
    }
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    Ok(Some(target))
}

/// Links each of `paths` into `worktree`, and keeps the links out of git's sight. Returns
/// those it could not link.
async fn share_all(root: &Path, worktree: &Path, paths: &[String]) -> Vec<String> {
    let (mut linked, mut failed) = (Vec::new(), Vec::new());
    for rel in paths {
        match free_target(worktree, rel) {
            Ok(None) => {}
            Ok(Some(target)) if link(&root.join(rel), &target).is_ok() => linked.push(rel.clone()),
            _ => failed.push(rel.clone()),
        }
    }
    let ignored = ignored(worktree, &linked).await;
    linked.retain(|p| !ignored.contains(p));
    if !linked.is_empty() && exclude(root, &linked).await.is_err() {
        // A link the agent's `git add -A` would commit is worse than no link.
        for rel in &linked {
            let _ = git::worktree::unlink(&worktree.join(rel));
        }
        failed.append(&mut linked);
    }
    failed
}

/// Adds `paths` to the repository's own `info/exclude`. An ignore pattern like
/// `node_modules/` matches folders only, so a link by that name would look untracked. The
/// file is never committed, and the main checkout already ignores these paths.
async fn exclude(root: &Path, paths: &[String]) -> io::Result<()> {
    let file = git::run(
        root,
        &["rev-parse", "--git-path", "info/exclude"],
        READ_TIMEOUT,
    )
    .await
    .map_err(io::Error::other)?;
    let file = root.join(file.trim_end_matches(['\r', '\n']));
    let old = std::fs::read_to_string(&file).or_else(|e| match e.kind() {
        io::ErrorKind::NotFound => Ok(String::new()),
        _ => Err(e),
    })?;
    let mut text = String::from(if old.is_empty() || old.ends_with('\n') {
        ""
    } else {
        "\n"
    });
    text += "# Shared folders linked into Nexum's worktrees\n";
    for p in paths {
        text.push('/');
        for c in p.chars() {
            if matches!(c, '*' | '?' | '[' | '\\') {
                text.push('\\');
            }
            text.push(c);
        }
        text.push('\n');
    }
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&file)?;
    io::Write::write_all(&mut f, text.as_bytes())
}

/// Links the file or folder `source` at `target`.
#[cfg(unix)]
fn link(source: &Path, target: &Path) -> io::Result<()> {
    std::os::unix::fs::symlink(source, target)
}

/// Links `source` at `target`: a folder through a junction, which needs no special rights,
/// else a symlink (files, network folders).
#[cfg(windows)]
fn link(source: &Path, target: &Path) -> io::Result<()> {
    if !source.is_dir() {
        return std::os::windows::fs::symlink_file(source, target);
    }
    junction::create(source, target).or_else(|_| {
        // A failed junction can leave its empty folder behind.
        let _ = std::fs::remove_dir(target);
        std::os::windows::fs::symlink_dir(source, target)
    })
}

/// Copies `paths` from `root` into `worktree`; returns those left out.
fn copy_all(root: &Path, worktree: &Path, paths: &[String], mut budget: Budget) -> Vec<String> {
    paths
        .iter()
        .filter(|rel| !copy_one(root, worktree, rel, &mut budget).unwrap_or(false))
        .cloned()
        .collect()
}

/// Copies one listed path unless the worktree already has it. False: over the budget.
fn copy_one(root: &Path, worktree: &Path, rel: &str, budget: &mut Budget) -> io::Result<bool> {
    if !no_link_above(root, rel) {
        return Ok(false);
    }
    // A listed link is copied as what it points to, so an edit can't reach the original.
    let source = root.join(rel).canonicalize()?;
    if worktree.canonicalize()?.starts_with(&source) {
        return Ok(false);
    }
    if !no_link_above(worktree, rel) || worktree.join(rel).symlink_metadata().is_ok() {
        return Ok(true);
    }
    let Some(bytes) = measure(&source, budget)? else {
        return Ok(false);
    };
    let Some(target) = free_target(worktree, rel)? else {
        return Ok(true);
    };
    if clone(&source, &target).is_ok() {
        return Ok(true);
    }
    plain_copy(&source, &target, bytes, budget)
}

/// The bytes under `source`, its files and folders charged to `budget`; `None` (nothing
/// charged but the walk) when there are too many of them.
fn measure(source: &Path, budget: &mut Budget) -> io::Result<Option<u64>> {
    let (mut bytes, mut entries) = (0, 0);
    let mut todo = vec![source.to_path_buf()];
    while let Some(path) = todo.pop() {
        entries += 1;
        if budget.walk == 0 || entries > budget.entries || *budget.stop.borrow() {
            return Ok(None);
        }
        budget.walk -= 1;
        let meta = path.symlink_metadata()?;
        if meta.is_dir() {
            for entry in std::fs::read_dir(&path)? {
                todo.push(entry?.path());
            }
        } else if meta.is_file() {
            bytes += meta.len();
        }
    }
    budget.entries -= entries;
    Ok(Some(bytes))
}

/// Clones `source` at `target` on APFS: instant, and no disk used until one side changes.
/// Fails, leaving nothing, on another file system or across volumes.
#[cfg(target_os = "macos")]
fn clone(source: &Path, target: &Path) -> io::Result<()> {
    use std::os::unix::ffi::OsStrExt;
    let c = |p: &Path| std::ffi::CString::new(p.as_os_str().as_bytes());
    let (source, target) = (c(source)?, c(target)?);
    // SAFETY: both are NUL-terminated strings that outlive the call.
    match unsafe { libc::clonefile(source.as_ptr(), target.as_ptr(), 0) } {
        0 => Ok(()),
        _ => Err(io::Error::last_os_error()),
    }
}

/// No whole-folder clone here: files are copied one by one.
#[cfg(not(target_os = "macos"))]
fn clone(_: &Path, _: &Path) -> io::Result<()> {
    Err(io::ErrorKind::Unsupported.into())
}

/// Copies `source` (`bytes` in all) to `target`. False, with nothing written: too many bytes.
fn plain_copy(source: &Path, target: &Path, bytes: u64, budget: &mut Budget) -> io::Result<bool> {
    if bytes > budget.bytes {
        return Ok(false);
    }
    budget.bytes -= bytes;
    copy_tree(source, target, &budget.stop)?;
    Ok(true)
}

/// Copies a file or folder; links inside it stay links, and sockets and pipes are skipped.
fn copy_tree(source: &Path, target: &Path, stop: &StopSignal) -> io::Result<()> {
    if *stop.borrow() {
        return Err(io::ErrorKind::Interrupted.into());
    }
    let meta = source.symlink_metadata()?;
    if meta.is_dir() {
        std::fs::create_dir(target)?;
        for entry in std::fs::read_dir(source)? {
            let entry = entry?;
            copy_tree(&entry.path(), &target.join(entry.file_name()), stop)?;
        }
        std::fs::set_permissions(target, meta.permissions())?;
    } else if meta.is_file() {
        std::fs::copy(source, target)?;
    } else if meta.is_symlink() {
        let to = std::fs::read_link(source)?;
        #[cfg(unix)]
        std::os::unix::fs::symlink(to, target)?;
        #[cfg(windows)]
        if source.is_dir() {
            link(&source.canonicalize().unwrap_or(to), target)?;
        } else {
            std::os::windows::fs::symlink_file(to, target)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::testing::{git, repo_with_commit};
    use crate::git::worktree;
    use std::fs;

    /// A stop signal nobody raises.
    fn on() -> StopSignal {
        tokio::sync::watch::channel(false).1
    }

    #[test]
    fn a_raised_stop_ends_the_copy() {
        let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        put(a.path(), "d/one", "1");
        let stop = tokio::sync::watch::channel(true).1;
        let left = copy_all(a.path(), b.path(), &["d".into()], Budget::new(stop.clone()));
        assert_eq!(left, ["d"]);
        assert!(copy_tree(&a.path().join("d"), &b.path().join("d"), &stop).is_err());
        assert!(!b.path().join("d").exists());
    }

    /// Writes `text` to `root/rel`, making its folders.
    fn put(root: &Path, rel: &str, text: &str) {
        let p = root.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, text).unwrap();
    }

    /// A repository that ignores `ignore`, with `files` in its checkout.
    fn repo_with(ignore: &str, files: &[(&str, &str)]) -> tempfile::TempDir {
        let repo = repo_with_commit();
        put(repo.path(), ".gitignore", ignore);
        git(repo.path(), &["add", "-A"]);
        git(repo.path(), &["commit", "-q", "-m", "ignore"]);
        for (rel, text) in files {
            put(repo.path(), rel, text);
        }
        repo
    }

    /// A new worktree of `repo`, filled; with what was left out.
    async fn filled(repo: &Path) -> (tempfile::TempDir, PathBuf, Vec<String>) {
        let d = tempfile::tempdir().unwrap();
        let wt = d.path().join("wt");
        worktree::add(repo, &wt, "nexum/x").await.unwrap();
        let left = fill(repo, &wt, &[], &on(), &|| {}).await;
        (d, wt, left)
    }

    #[test]
    fn include_entries_are_literal_safe_paths() {
        let text = "# secrets\n\n .env \r\n./.vscode/settings.json\nlocal\\db/\n.env\n\
                    *.pem\n!keep\nfile?.txt\n/etc/passwd\n../up\na/../b\n.git/config\nsub/.GIT/x\nC:/x\n";
        assert_eq!(
            parse_include(text),
            [".env", ".vscode/settings.json", "local/db"]
        );
        let many: String = (0..1100).map(|i| format!("f{i}\n")).collect();
        assert_eq!(parse_include(&many).len(), 1000);
    }

    #[tokio::test]
    async fn copies_listed_ignored_files_and_folders_only() {
        let repo = repo_with(
            ".env\nlocal/\n",
            &[
                (
                    ".worktreeinclude",
                    ".env\nlocal\nplain.txt\nmissing\na.txt\n",
                ),
                (".env", "KEY=1"),
                ("local/deep/db", "data"),
                ("plain.txt", "untracked, not ignored"),
            ],
        );
        let (_d, wt, left) = filled(repo.path()).await;
        assert!(left.is_empty(), "{left:?}");
        assert_eq!(fs::read_to_string(wt.join(".env")).unwrap(), "KEY=1");
        assert_eq!(
            fs::read_to_string(wt.join("local/deep/db")).unwrap(),
            "data"
        );
        assert!(!wt.join("plain.txt").exists());
        // Private copies: an edit in the worktree stays there.
        fs::write(wt.join("local/deep/db"), "changed").unwrap();
        assert_eq!(
            fs::read_to_string(repo.path().join("local/deep/db")).unwrap(),
            "data"
        );
    }

    #[tokio::test]
    async fn a_project_in_a_subfolder_uses_the_list_at_the_root() {
        let repo = repo_with(
            ".env\n",
            &[(".worktreeinclude", "app/.env\n"), ("app/.env", "A")],
        );
        let d = tempfile::tempdir().unwrap();
        let wt = d.path().join("wt");
        worktree::add(repo.path(), &wt, "nexum/x").await.unwrap();
        fill(&repo.path().join("app"), &wt, &[], &on(), &|| {}).await;
        assert_eq!(fs::read_to_string(wt.join("app/.env")).unwrap(), "A");
    }

    #[test]
    fn existing_files_are_kept() {
        let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        put(a.path(), ".env", "main");
        put(b.path(), ".env", "mine");
        assert!(copy_all(a.path(), b.path(), &[".env".into()], Budget::new(on())).is_empty());
        assert_eq!(fs::read_to_string(b.path().join(".env")).unwrap(), "mine");
    }

    #[test]
    fn a_folder_over_the_budget_is_left_out_and_smaller_ones_still_copied() {
        let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        for i in 0..20 {
            put(a.path(), &format!("big/{i}"), "x");
        }
        put(a.path(), ".env", "k");
        let budget = Budget {
            entries: 10,
            ..Budget::new(on())
        };
        let left = copy_all(a.path(), b.path(), &["big".into(), ".env".into()], budget);
        assert_eq!(left, ["big"]);
        assert!(!b.path().join("big").exists());
        assert!(b.path().join(".env").exists());
    }

    #[test]
    fn copying_without_clones_honours_the_byte_budget() {
        let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        put(a.path(), "d/f", "12345");
        let mut budget = Budget {
            bytes: 7,
            ..Budget::new(on())
        };
        assert!(plain_copy(&a.path().join("d"), &b.path().join("1"), 5, &mut budget).unwrap());
        assert!(!plain_copy(&a.path().join("d"), &b.path().join("2"), 5, &mut budget).unwrap());
        assert_eq!(fs::read_to_string(b.path().join("1/f")).unwrap(), "12345");
        assert!(!b.path().join("2").exists());
    }

    /// A folder that is a link in either checkout never leads a copy outside it.
    #[cfg(unix)]
    #[test]
    fn links_never_lead_outside() {
        use std::os::unix::fs::symlink;
        let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let out = tempfile::tempdir().unwrap();
        put(out.path(), "secret", "s");
        symlink(out.path(), a.path().join("in")).unwrap();
        put(a.path(), "to/new", "n");
        symlink(out.path(), b.path().join("to")).unwrap();
        copy_all(
            a.path(),
            b.path(),
            &["in/secret".into(), "to/new".into()],
            Budget::new(on()),
        );
        assert!(!b.path().join("in").exists());
        assert!(!out.path().join("new").exists());
    }

    /// A listed link is replaced by what it points to, so edits can't reach the original.
    #[cfg(unix)]
    #[test]
    fn a_listed_link_is_copied_as_its_contents() {
        let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        put(a.path(), "real", "r");
        std::os::unix::fs::symlink("real", a.path().join(".env")).unwrap();
        copy_all(a.path(), b.path(), &[".env".into()], Budget::new(on()));
        assert!(!b.path().join(".env").is_symlink());
        assert_eq!(fs::read_to_string(b.path().join(".env")).unwrap(), "r");
    }

    #[tokio::test]
    async fn shared_directories_are_linked_and_never_look_untracked() {
        let repo = repo_with(
            "node_modules/\n",
            &[
                (
                    "nexum.yaml",
                    "worktree:\n  sharedDirectories: [node_modules, src, ../up]\n",
                ),
                (".worktreeinclude", "node_modules\n"),
                ("node_modules/pkg/i.js", "1"),
                ("src/x", "not ignored"),
            ],
        );
        let (_d, wt, _) = filled(repo.path()).await;
        let link = wt.join("node_modules");
        assert!(link.is_symlink());
        assert!(!wt.join("src").exists());
        fs::write(link.join("pkg/i.js"), "2").unwrap();
        let main = repo.path().join("node_modules/pkg/i.js");
        assert_eq!(fs::read_to_string(&main).unwrap(), "2");
        // `node_modules/` in .gitignore does not match a link: an `add -A` must not commit it.
        let status = git::run(&wt, &["status", "--porcelain"], READ_TIMEOUT)
            .await
            .unwrap();
        assert_eq!(status, "");
        // Deleting the worktree leaves the shared folder alone.
        worktree::remove(repo.path(), &wt, "nexum/x").await.unwrap();
        assert!(!wt.exists());
        assert!(main.exists());
    }

    /// Stands in for a file system without clones.
    fn no_clone(_: &Path, _: &Path) -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }

    /// The user's own list where nothing can be cloned: ignored paths are linked, but one git
    /// doesn't ignore is copied, since its link could be committed.
    #[cfg(unix)]
    #[tokio::test]
    async fn own_paths_are_linked_when_they_cannot_be_cloned() {
        let repo = repo_with(
            "node_modules/\n.env\n",
            &[
                (".env", "K"),
                ("node_modules/i.js", "1"),
                ("notes/n", "not ignored"),
            ],
        );
        let d = tempfile::tempdir().unwrap();
        let wt = d.path().join("wt");
        worktree::add(repo.path(), &wt, "nexum/x").await.unwrap();
        let own = [".env", "node_modules", "notes", "a.txt", "missing"].map(String::from);
        let left = fill_with(repo.path(), &wt, &own, &on(), &|| {}, no_clone).await;
        assert!(left.is_empty(), "{left:?}");
        assert!(wt.join(".env").is_symlink());
        assert!(wt.join("node_modules").is_symlink());
        assert!(!wt.join("notes").is_symlink());
        assert!(wt.join("notes/n").exists());
        assert!(!wt.join("a.txt").is_symlink(), "a tracked file is kept");
        let status = git::run(&wt, &["status", "--porcelain"], READ_TIMEOUT)
            .await
            .unwrap();
        assert_eq!(status, "?? notes/\n");
    }

    /// On APFS the user's own list is cloned: edits stay in the worktree.
    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn own_paths_are_cloned_on_apfs() {
        let repo = repo_with("node_modules/\n", &[("node_modules/i.js", "1")]);
        let d = tempfile::tempdir().unwrap();
        let wt = d.path().join("wt");
        worktree::add(repo.path(), &wt, "nexum/x").await.unwrap();
        fill(repo.path(), &wt, &["node_modules".into()], &on(), &|| {}).await;
        assert!(!wt.join("node_modules").is_symlink());
        fs::write(wt.join("node_modules/i.js"), "2").unwrap();
        let main = repo.path().join("node_modules/i.js");
        assert_eq!(fs::read_to_string(main).unwrap(), "1");
    }

    #[tokio::test]
    async fn top_entries_come_from_the_root_folders_first() {
        let repo = repo_with(".env\n", &[(".env", "k"), ("app/x", "1")]);
        let names: Vec<_> = top_entries(&repo.path().join("app"))
            .await
            .into_iter()
            .map(|e| (e.name, e.is_folder))
            .collect();
        let want = [
            ("app", true),
            (".env", false),
            (".gitignore", false),
            ("a.txt", false),
        ];
        assert_eq!(names, want.map(|(n, f)| (n.to_owned(), f)));
    }

    #[tokio::test]
    async fn nothing_listed_changes_nothing() {
        let repo = repo_with(".env\n", &[(".env", "k")]);
        let (_d, wt, left) = filled(repo.path()).await;
        assert!(left.is_empty());
        assert!(!wt.join(".env").exists());
    }
}
