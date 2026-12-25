//! Review against something else than the last commit (Phase 4 §6.4.4): a branch, a tag, a
//! commit, or where the branch started. It is read-only, and shows the files as they are now,
//! uncommitted changes included. Also the text around the chunks, and pictures before and after.

use super::review::{spec, top_for};
use super::{GIT, GitError, READ_TIMEOUT, branches, run, run_bytes, snapshot, source_control};
use serde::Serialize;
use std::ffi::OsStr;
use std::path::Path;

/// Where `dir` is in its repository: "" at the top, else like "app/web/".
pub async fn prefix(dir: &Path) -> Result<String, GitError> {
    let out = run(dir, &["rev-parse", "--show-prefix"], READ_TIMEOUT).await?;
    Ok(out.trim_end_matches(['\r', '\n']).to_string())
}

/// The most text or picture read of one file.
const MAX_TEXT: u64 = 1_000_000;
const MAX_PICTURE: u64 = 20 * 1024 * 1024;

/// A file that differs, with git's letter for how (`?` when git doesn't know it yet).
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct ComparedFile {
    pub path: String,
    pub code: char,
}

/// What a ref is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum RefKind {
    Branch,
    Tag,
    Commit,
}

/// Something to compare with.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct RefHit {
    /// What git is given: a full ref or a commit id.
    pub full: String,
    /// What people call it.
    pub name: String,
    pub kind: RefKind,
    /// A commit's subject.
    pub subject: String,
}

/// Which side of a comparison.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Version {
    /// The commit compared with; HEAD without one.
    Before,
    /// What is staged.
    Kept,
    /// The file as it is.
    Now,
}

/// `base` when it is a snapshot (a tree's id, see `snapshot`) that git still has.
pub async fn tree(dir: &Path, base: &str) -> Option<String> {
    let id = matches!(base.len(), 40 | 64) && base.bytes().all(|b| b.is_ascii_hexdigit());
    let kind = match id {
        true => run(dir, &["cat-file", "-t", base], READ_TIMEOUT)
            .await
            .ok()?,
        false => return None,
    };
    (kind.trim() == "tree").then(|| base.into())
}

/// The commit (or snapshot) `base` means, or that there is none.
pub(super) async fn commit(dir: &Path, base: &str) -> Result<String, GitError> {
    if let Some(tree) = tree(dir, base).await {
        return Ok(tree);
    }
    branches::commit_of(dir, base)
        .await
        .ok_or_else(|| GitError::NoBase(branches::branch_name(base).into()))
}

/// The commit where this branch left branch `base`: the remote's or the local one, whichever
/// was left last (either can be behind).
pub async fn start(dir: &Path, base: &str) -> Result<String, GitError> {
    let head = run(dir, &["symbolic-ref", "--quiet", "HEAD"], READ_TIMEOUT).await;
    let head = head.unwrap_or_default();
    let mut found: Option<String> = None;
    for full in [
        format!(
            "refs/remotes/{}/{base}",
            source_control::push_remote(dir).await
        ),
        format!("refs/heads/{base}"),
    ] {
        // A branch did not start from itself.
        if full == head.trim() {
            continue;
        }
        let Some(commit) = branches::commit_of(dir, &full).await else {
            continue;
        };
        let Ok(at) = run(dir, &["merge-base", "HEAD", &commit], READ_TIMEOUT).await else {
            continue;
        };
        let at = at.trim().to_string();
        let later = match &found {
            Some(f) => run(dir, &["merge-base", "--is-ancestor", f, &at], READ_TIMEOUT)
                .await
                .is_ok(),
            None => true,
        };
        if later {
            found = Some(at);
        }
    }
    found.ok_or_else(|| GitError::NoBase(base.into()))
}

/// The files that differ from `base` (a commit or a snapshot), new ones git doesn't know included.
pub async fn files(dir: &Path, base: &str) -> Result<Vec<ComparedFile>, GitError> {
    let commit = commit(dir, base).await?;
    let top = super::review::top(dir).await?;
    if tree(dir, base).await.is_some() {
        // It holds files git doesn't know, so what is there now is read the same way.
        let now = snapshot::take(dir).await?;
        let args = ["diff", "--name-status", "--no-renames", "-z", &commit, &now];
        return Ok(read_status(&run(&top, &args, READ_TIMEOUT).await?));
    }
    let args = ["diff", "--name-status", "--no-renames", "-z", &commit, "--"];
    let changed = run(&top, &args, READ_TIMEOUT).await?;
    let args = ["ls-files", "--others", "--exclude-standard", "-z"];
    let new = run(&top, &args, READ_TIMEOUT).await?;
    let mut files = read_status(&changed);
    // One deleted since and written again without `git add` is in both lists.
    files.retain(|f| !new.split('\0').any(|n| n == f.path));
    files.extend(
        new.split('\0')
            .filter(|p| !p.is_empty())
            .map(|p| ComparedFile {
                path: p.into(),
                code: '?',
            }),
    );
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(files)
}

/// `letter NUL path NUL …`.
pub(super) fn read_status(out: &str) -> Vec<ComparedFile> {
    let mut parts = out.split('\0');
    let mut files = Vec::new();
    while let (Some(code), Some(path)) = (parts.next(), parts.next()) {
        if let Some(code) = code.chars().next() {
            files.push(ComparedFile {
                path: path.into(),
                code,
            });
        }
    }
    files
}

/// How many of each kind a search lists.
const HITS: usize = 20;

/// Branches, tags and commits that match `query` (branches and tags by name, commits by id or
/// subject), the latest first.
pub async fn refs(dir: &Path, query: &str) -> Result<Vec<RefHit>, GitError> {
    let query = query.trim();
    let low = query.to_lowercase();
    let mut hits = Vec::new();
    for (kind, places) in [
        (RefKind::Branch, &["refs/heads/", "refs/remotes/"][..]),
        (RefKind::Tag, &["refs/tags/"][..]),
    ] {
        // A symbolic ref (origin/HEAD) is another name for a branch already listed.
        let format = "--format=%(if)%(symref)%(then)%(else)%(refname)%(end)";
        let mut args = vec!["for-each-ref", "--sort=-creatordate", format];
        args.extend(places);
        let out = run(dir, &args, READ_TIMEOUT).await?;
        hits.extend(
            out.lines()
                .filter_map(|full| {
                    let name = places.iter().find_map(|p| full.strip_prefix(p))?;
                    name.to_lowercase().contains(&low).then(|| RefHit {
                        full: full.into(),
                        name: name.into(),
                        kind,
                        subject: String::new(),
                    })
                })
                .take(HITS),
        );
    }
    let format = "--format=%H%x00%h%x00%s";
    if query.len() >= 4
        && query.bytes().all(|b| b.is_ascii_hexdigit())
        && let Some(id) = branches::commit_of(dir, query).await
    {
        let out = run(dir, &["log", "-n1", format, &id], READ_TIMEOUT).await?;
        hits.extend(read_commits(&out));
    }
    let grep = format!("--grep={query}");
    let args = ["log", "-n20", "-i", "-F", &grep, format];
    // A repository without commits has none to find.
    let out = run(dir, &args, READ_TIMEOUT).await.unwrap_or_default();
    for c in read_commits(&out) {
        if !hits.iter().any(|h| h.full == c.full) {
            hits.push(c);
        }
    }
    Ok(hits)
}

/// `id NUL short id NUL subject` lines.
fn read_commits(out: &str) -> impl Iterator<Item = RefHit> + '_ {
    out.lines().filter_map(|l| {
        let mut parts = l.splitn(3, '\0');
        Some(RefHit {
            full: parts.next()?.into(),
            name: parts.next()?.into(),
            subject: parts.next()?.into(),
            kind: RefKind::Commit,
        })
    })
}

/// A file's bytes on one side; None when it isn't there, is bigger than `max`, or is no plain
/// file (a link could point at anything).
async fn bytes(
    dir: &Path,
    path: &str,
    version: Version,
    base: Option<&str>,
    max: u64,
) -> Result<Option<Vec<u8>>, GitError> {
    let top = top_for(dir, path).await?;
    if version == Version::Now {
        let (size, bytes) = super::plain(&top, path, max).await?;
        return Ok(size.is_some_and(|s| s <= max).then_some(bytes));
    }
    // The object first: its size, before it is read.
    let id = if version == Version::Kept {
        let out = run(
            &top,
            &["ls-files", "-s", "-z", "--", &spec(path)],
            READ_TIMEOUT,
        )
        .await?;
        entry(&out, 1)
    } else {
        let commit = commit(dir, base.unwrap_or("HEAD")).await?;
        let args = ["ls-tree", "-z", "--full-tree", &commit, "--", path];
        entry(&run(&top, &args, READ_TIMEOUT).await?, 2)
    };
    let Some(id) = id else {
        return Ok(None);
    };
    let size = run(&top, &["cat-file", "-s", &id], READ_TIMEOUT).await?;
    if size.trim().parse::<u64>().is_ok_and(|n| n > max) {
        return Ok(None);
    }
    let args = [OsStr::new("cat-file"), OsStr::new("blob"), OsStr::new(&id)];
    run_bytes(OsStr::new(GIT), &top, &args, READ_TIMEOUT, None, None)
        .await
        .map(Some)
}

/// The object id in word `at` of a listing's first line, when it is a plain file's.
fn entry(line: &str, at: usize) -> Option<String> {
    let mut words = line.split('\t').next()?.split(' ');
    words.clone().next()?.starts_with("100").then_some(())?;
    words.nth(at).map(str::to_string)
}

/// A file's text on one side, for the lines between the chunks.
pub async fn text(dir: &Path, path: &str, kept: bool) -> Result<Option<String>, GitError> {
    let version = if kept { Version::Kept } else { Version::Now };
    let bytes = bytes(dir, path, version, None, MAX_TEXT).await?;
    Ok(bytes.and_then(|b| String::from_utf8(b).ok()))
}

/// A picture before (at `base`, HEAD without one) or now; empty when it isn't there.
pub async fn picture(
    dir: &Path,
    path: &str,
    before: bool,
    base: Option<&str>,
) -> Result<Vec<u8>, GitError> {
    let version = if before {
        Version::Before
    } else {
        Version::Now
    };
    let bytes = bytes(dir, path, version, base, MAX_PICTURE).await?;
    Ok(bytes.unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::super::review::file_diff;
    use super::super::testing::*;
    use super::*;
    use std::fs;

    /// main with one commit; `work` with one more, an uncommitted edit and a new file.
    fn branch() -> tempfile::TempDir {
        let d = repo_with_commit();
        git(d.path(), &["tag", "v1"]);
        git(d.path(), &["checkout", "-q", "-b", "work"]);
        fs::write(d.path().join("b.txt"), "b\n").unwrap();
        git(d.path(), &["add", "-A"]);
        git(d.path(), &["commit", "-q", "-m", "Add the Second file"]);
        fs::write(d.path().join("a.txt"), "a\nB\n").unwrap();
        fs::write(d.path().join("new.txt"), "n\n").unwrap();
        d
    }

    #[tokio::test]
    async fn a_comparison_has_commits_edits_and_new_files() {
        let d = branch();
        // main moves on: that is not this branch's work.
        git(d.path(), &["stash", "-q", "-u"]);
        git(d.path(), &["checkout", "-q", "main"]);
        git(d.path(), &["commit", "-q", "--allow-empty", "-m", "later"]);
        git(d.path(), &["checkout", "-q", "work"]);
        git(d.path(), &["stash", "pop", "-q"]);
        let start = start(d.path(), "main").await.unwrap();
        assert_eq!(
            Some(start.clone()),
            branches::commit_of(d.path(), "v1").await
        );
        let seen: Vec<_> = files(d.path(), &start)
            .await
            .unwrap()
            .into_iter()
            .map(|f| (f.path, f.code))
            .collect();
        let want = [("a.txt", 'M'), ("b.txt", 'A'), ("new.txt", '?')];
        assert_eq!(seen, want.map(|(p, c)| (p.to_string(), c)));
        let f = file_diff(d.path(), "b.txt", Some(&start), false)
            .await
            .unwrap();
        assert_eq!(f.hunks.len(), 1);
        // Nothing to keep or undo by.
        assert!(f.hunks[0].patch.is_empty() && !f.hunks[0].kept);
        let new = file_diff(d.path(), "new.txt", Some(&start), false)
            .await
            .unwrap();
        assert_eq!(new.hunks[0].lines[0].text, "n");
        let gone = files(d.path(), "--output=x").await;
        assert!(matches!(gone, Err(GitError::NoBase(_))));
    }

    #[tokio::test]
    async fn a_snapshot_is_compared_with_the_files_as_they_are_now() {
        let d = branch();
        fs::write(d.path().join("same.txt"), "s\n").unwrap();
        let tree = super::super::snapshot::take(d.path()).await.unwrap();
        fs::write(d.path().join("a.txt"), "a\nB\nC\n").unwrap();
        fs::write(d.path().join("new.txt"), "n\nm\n").unwrap();
        fs::write(d.path().join("later.txt"), "l\n").unwrap();
        // What was uncommitted before it, or new to git, is not this reply's work.
        let seen: Vec<_> = files(d.path(), &tree)
            .await
            .unwrap()
            .into_iter()
            .map(|f| (f.path, f.code))
            .collect();
        let want = [("a.txt", 'M'), ("later.txt", 'A'), ("new.txt", 'M')];
        assert_eq!(seen, want.map(|(p, c)| (p.to_string(), c)));
        for (path, added) in [("a.txt", "C"), ("new.txt", "m"), ("later.txt", "l")] {
            let f = file_diff(d.path(), path, Some(&tree), false).await.unwrap();
            let lines: Vec<_> = f.hunks[0].lines.iter().filter(|l| l.kind == '+').collect();
            assert_eq!((lines.len(), lines[0].text.as_str()), (1, added), "{path}");
        }
        let before = picture(d.path(), "new.txt", true, Some(&tree))
            .await
            .unwrap();
        assert_eq!(before, b"n\n");
    }

    #[tokio::test]
    async fn space_changes_can_be_left_out() {
        let d = repo_with_commit();
        fs::write(d.path().join("a.txt"), "  a\nb!\n").unwrap();
        let count = |f: super::super::review::FileDiff| {
            f.hunks[0].lines.iter().filter(|l| l.kind == '+').count()
        };
        let all = file_diff(d.path(), "a.txt", None, false).await.unwrap();
        assert_eq!(count(all), 2);
        let less = file_diff(d.path(), "a.txt", None, true).await.unwrap();
        // A patch made this way would not apply.
        assert!(less.hunks[0].patch.is_empty());
        assert_eq!(count(less), 1);
    }

    #[tokio::test]
    async fn refs_are_found_by_name_id_and_subject() {
        let d = branch();
        let names = |hits: Vec<RefHit>| {
            hits.into_iter()
                .map(|h| (h.name, h.kind))
                .collect::<Vec<_>>()
        };
        let all = names(refs(d.path(), "").await.unwrap());
        assert_eq!(all.len(), 5, "{all:?}");
        assert!(all.contains(&("v1".into(), RefKind::Tag)));
        let hit = refs(d.path(), "second").await.unwrap();
        assert_eq!(
            (hit.len(), hit[0].subject.as_str()),
            (1, "Add the Second file")
        );
        let by_id = refs(d.path(), &hit[0].full[..8]).await.unwrap();
        assert_eq!(by_id, hit);
        assert!(refs(d.path(), "--output=x").await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn each_side_is_read_as_it_is_there() {
        let d = repo_with_commit();
        let file = d.path().join("a.txt");
        fs::write(&file, [0u8, 159, 146, 150]).unwrap();
        git(d.path(), &["add", "-A"]);
        fs::write(&file, "now\n").unwrap();
        let read = async |v| bytes(d.path(), "a.txt", v, None, 9).await.unwrap().unwrap();
        assert_eq!(read(Version::Before).await, b"a\nb\n");
        assert_eq!(read(Version::Kept).await, [0u8, 159, 146, 150]);
        assert_eq!(read(Version::Now).await, b"now\n");
        let small = bytes(d.path(), "a.txt", Version::Before, None, 3).await;
        assert_eq!(small.unwrap(), None);
        assert_eq!(
            text(d.path(), "a.txt", false).await.unwrap().as_deref(),
            Some("now\n")
        );
        assert_eq!(text(d.path(), "a.txt", true).await.unwrap(), None);
        assert!(
            picture(d.path(), "no.png", true, None)
                .await
                .unwrap()
                .is_empty()
        );
        assert!(picture(d.path(), "../a.txt", false, None).await.is_err());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_link_is_not_followed() {
        let d = repo_with_commit();
        std::os::unix::fs::symlink("/etc/hosts", d.path().join("l.png")).unwrap();
        git(d.path(), &["add", "-A"]);
        for v in [Version::Now, Version::Kept] {
            assert_eq!(bytes(d.path(), "l.png", v, None, 99).await.unwrap(), None);
        }
    }
}
