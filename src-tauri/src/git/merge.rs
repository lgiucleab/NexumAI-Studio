//! Merging: a worktree's branch into the project folder, a pull that can't
//! fast-forward, and resolving the conflicts either leaves. Conflicts are
//! read from the markers git writes in the file (diff3 style when Nexum
//! started the merge, so the common base is there too) and resolved by
//! rewriting the file; a file with no markers left is staged.

use super::review::{spec, top_for};
use super::{GIT, GitError, READ_TIMEOUT, WRITE_TIMEOUT, run, run_full};
use crate::files::Op;
use serde::{Deserialize, Serialize};
use std::ffi::OsStr;
use std::path::Path;

/// Merges started here write the common base into the markers.
pub(super) const DIFF3: &str = "merge.conflictStyle=diff3";
/// The biggest file read for conflicts (bigger ones resolve whole).
const MAX_FILE: u64 = 2_000_000;

/// One part of a conflicted file: plain lines, or a conflict with both sides
/// and the base when the markers have it. Lines come without their endings.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Segment {
    Text {
        lines: Vec<String>,
    },
    Conflict {
        ours: Vec<String>,
        base: Option<Vec<String>>,
        theirs: Vec<String>,
    },
}

/// A conflicted file: its parts, or none when it has no readable markers
/// (binary, too big, deleted on one side), which then resolves whole.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct ConflictFile {
    pub path: String,
    pub segments: Vec<Segment>,
}

/// Which side a conflict, or a whole file, takes.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Side {
    Ours,
    Theirs,
    Both,
}

/// A parsed part, borrowing the file's lines with their endings, so a
/// rewrite keeps the file's own (CRLF stays CRLF).
enum Part<'a> {
    Text(&'a str),
    Conflict {
        ours: Vec<&'a str>,
        base: Option<Vec<&'a str>>,
        theirs: Vec<&'a str>,
        /// Every line from `<<<<<<<` to `>>>>>>>`, to write back untouched.
        raw: Vec<&'a str>,
    },
}

/// Whether `line` is the marker `mark` (seven characters, then the end or a space).
fn is_marker(line: &str, mark: &str) -> bool {
    let l = line.trim_end_matches(['\r', '\n']);
    l == mark || l.strip_prefix(mark).is_some_and(|r| r.starts_with(' '))
}

/// Splits `text` into plain lines and conflicts; None when markers are
/// ambiguous (a second separator, a marker inside a side), so the file is
/// only resolved whole rather than rewritten wrong. An unclosed `<<<<<<<`
/// stays plain text.
fn parse(text: &str) -> Option<Vec<Part<'_>>> {
    let lines: Vec<&str> = text.split_inclusive('\n').collect();
    let mut parts = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let close = is_marker(lines[i], "<<<<<<<")
            .then(|| (i + 1..lines.len()).find(|&j| is_marker(lines[j], ">>>>>>>")))
            .flatten();
        let Some(close) = close else {
            parts.push(Part::Text(lines[i]));
            i += 1;
            continue;
        };
        let body = &lines[i + 1..close];
        let base_at = body.iter().position(|l| is_marker(l, "|||||||"));
        // With a base (diff3, how Nexum merges) the separator comes after it,
        // so a "=======" heading underline on our side isn't taken for it.
        let from = base_at.map_or(0, |b| b + 1);
        let seps: Vec<usize> = (from..body.len())
            .filter(|&k| is_marker(body[k], "======="))
            .collect();
        let [sep] = seps[..] else { return None };
        let (ours, base) = match base_at {
            Some(b) => (&body[..b], Some(&body[b + 1..sep])),
            None => (&body[..sep], None),
        };
        let theirs = &body[sep + 1..];
        let marked = |ls: &[&str]| {
            ls.iter().any(|l| {
                ["<<<<<<<", "|||||||", ">>>>>>>"]
                    .iter()
                    .any(|m| is_marker(l, m))
            })
        };
        if marked(ours) || base.is_some_and(marked) || marked(theirs) {
            return None;
        }
        parts.push(Part::Conflict {
            ours: ours.to_vec(),
            base: base.map(<[&str]>::to_vec),
            theirs: theirs.to_vec(),
            raw: lines[i..=close].to_vec(),
        });
        i = close + 1;
    }
    Some(parts)
}

/// Lines without their endings, for display.
fn bare(lines: &[&str]) -> Vec<String> {
    lines
        .iter()
        .map(|l| l.trim_end_matches(['\r', '\n']).to_string())
        .collect()
}

/// The parts as the frontend shows them: plain runs joined, conflicts apart.
fn segments(parts: &[Part]) -> Vec<Segment> {
    let mut out: Vec<Segment> = Vec::new();
    for p in parts {
        match p {
            Part::Text(l) => match out.last_mut() {
                Some(Segment::Text { lines }) => lines.extend(bare(&[l])),
                _ => out.push(Segment::Text { lines: bare(&[l]) }),
            },
            Part::Conflict {
                ours, base, theirs, ..
            } => out.push(Segment::Conflict {
                ours: bare(ours),
                base: base.as_deref().map(bare),
                theirs: bare(theirs),
            }),
        }
    }
    out
}

/// The file's text when it is a small regular file (never through a symlink).
async fn read_text(top: &Path, path: &str) -> Result<Option<String>, GitError> {
    let (size, bytes) = super::plain(top, path, MAX_FILE).await?;
    let text = size.filter(|s| *s <= MAX_FILE).map(|_| bytes);
    Ok(text.and_then(|b| String::from_utf8(b).ok()))
}

/// What git leaves behind while something waits for its conflicts.
const UNFINISHED: [(&str, &str); 3] = [
    ("MERGE_HEAD", "merge"),
    ("CHERRY_PICK_HEAD", "cherry-pick"),
    ("REVERT_HEAD", "revert"),
];

/// Which of git's own `names` (files or folders in its folder) are there.
async fn in_git(dir: &Path, names: &[&str]) -> Result<Vec<bool>, GitError> {
    let mut args = vec!["rev-parse"];
    for name in names {
        args.extend(["--git-path", name]);
    }
    let out = run(dir, &args, READ_TIMEOUT).await?;
    let paths: Vec<String> = out.lines().map(Into::into).collect();
    let op = Op::There {
        paths: paths.clone(),
    };
    let there = super::on_file(dir, op, vec![]).await?.names;
    Ok(paths.iter().map(|p| there.contains(p)).collect())
}

/// The merge, cherry-pick or revert in progress: its file and its command. Not a rebase's own
/// picks, which only `git rebase` can end.
async fn operation(dir: &Path) -> Option<(&'static str, &'static str)> {
    let names = ["rebase-merge", "rebase-apply"];
    let mut all = names.to_vec();
    all.extend(UNFINISHED.map(|(file, _)| file));
    let there = in_git(dir, &all).await.ok()?;
    let (rebasing, there) = there.split_at_checked(names.len())?;
    let found = UNFINISHED.iter().zip(there).find(|(_, t)| **t)?.0;
    (found.0 == "MERGE_HEAD" || !rebasing.contains(&true)).then_some(*found)
}

/// Whether anything at all waits to be finished, a rebase included.
pub(super) async fn unfinished(dir: &Path) -> Result<bool, GitError> {
    let mut names = vec!["rebase-merge", "rebase-apply"];
    names.extend(UNFINISHED.map(|(file, _)| file));
    Ok(in_git(dir, &names).await?.contains(&true))
}

/// The name of what is being merged in, when a merge is in progress; a commit's short id while
/// it is cherry-picked or reverted, whose conflicts are resolved the same way.
pub async fn merging(dir: &Path) -> Option<String> {
    let (file, _) = operation(dir).await?;
    if file != "MERGE_HEAD" {
        let id = run(dir, &["rev-parse", "--short=7", file], READ_TIMEOUT).await;
        return Some(id.ok()?.trim().into());
    }
    let name = run(
        dir,
        &[
            "name-rev",
            "--name-only",
            "--exclude=refs/tags/*",
            "MERGE_HEAD",
        ],
        READ_TIMEOUT,
    )
    .await
    .unwrap_or_default();
    let name = name.trim();
    let name = name.strip_prefix("remotes/").unwrap_or(name);
    Some(if name.is_empty() || name == "undefined" {
        "MERGE_HEAD".into()
    } else {
        name.into()
    })
}

/// Turns the result of a merging command into "stopped on conflicts" (true)
/// or done (false): a conflict leaves MERGE_HEAD behind and is not an error.
async fn outcome(dir: &Path, result: Result<String, GitError>) -> Result<bool, GitError> {
    match result {
        Ok(_) => Ok(false),
        Err(_) if merging(dir).await.is_some() => Ok(true),
        Err(e) => Err(e),
    }
}

/// Merges `branch` into the branch checked out in `dir` with a merge commit.
pub async fn merge(dir: &Path, branch: &str) -> Result<bool, GitError> {
    not_merging(dir).await?;
    let r = run(
        dir,
        &["-c", DIFF3, "merge", "--no-ff", "--no-edit", branch],
        WRITE_TIMEOUT,
    )
    .await;
    outcome(dir, r).await
}

/// Cancels the merge, cherry-pick or revert in progress, back to before it started.
pub async fn abort(dir: &Path) -> Result<(), GitError> {
    let op = operation(dir).await.map_or("merge", |(_, op)| op);
    run(dir, &[op, "--abort"], WRITE_TIMEOUT).await.map(|_| ())
}

/// Commits the merge, cherry-pick or revert once every conflict is resolved, with the message
/// git prepared less its list of conflicts (which it only takes out in an editor).
pub async fn finish(dir: &Path) -> Result<(), GitError> {
    let file = run(dir, &["rev-parse", "--git-path", "MERGE_MSG"], READ_TIMEOUT).await?;
    let (_, text) = super::plain(dir, file.trim_end(), MAX_FILE).await?;
    let text = String::from_utf8_lossy(&text);
    // Behind whatever the repository's comment character is.
    let listed = |l: &str| {
        l.strip_suffix(" Conflicts:")
            .is_some_and(|c| c.chars().count() == 1)
    };
    let message: Vec<&str> = text.lines().take_while(|l| !listed(l)).collect();
    let args = ["commit", "-q", "--cleanup=whitespace", "-F", "-"].map(OsStr::new);
    let message = message.join("\n");
    run_full(OsStr::new(GIT), dir, &args, WRITE_TIMEOUT, Some(&message))
        .await
        .map(|_| ())
}

/// One conflicted file's parts.
pub async fn conflict_file(dir: &Path, path: &str) -> Result<ConflictFile, GitError> {
    let top = top_for(dir, path).await?;
    let segments = read_text(&top, path)
        .await?
        .and_then(|t| parse(&t).map(|p| segments(&p)))
        .filter(|s| s.iter().any(|x| matches!(x, Segment::Conflict { .. })))
        .unwrap_or_default();
    Ok(ConflictFile {
        path: path.into(),
        segments,
    })
}

/// Both sides of a conflict as the screen showed them.
pub type Seen = (Vec<String>, Vec<String>);

/// Resolves conflict number `index` of the file with `side`, then stages
/// the file when no conflict is left. With `seen`, the conflict must still
/// have those sides: the file is read again, and an agent or editor may
/// have resolved an earlier one meanwhile, shifting the numbers.
pub async fn resolve(
    dir: &Path,
    path: &str,
    index: usize,
    seen: Option<Seen>,
    side: Side,
) -> Result<(), GitError> {
    let top = top_for(dir, path).await?;
    let text = read_text(&top, path)
        .await?
        .ok_or_else(|| GitError::Failed("can't read the file".into()))?;
    let parts = parse(&text)
        .ok_or_else(|| GitError::Failed("the conflict markers can't be read".into()))?;
    let mut n = 0;
    let mut out = String::with_capacity(text.len());
    let mut left = 0;
    for p in &parts {
        match p {
            Part::Text(l) => out.push_str(l),
            Part::Conflict { ours, theirs, .. } if n == index => {
                n += 1;
                if seen
                    .as_ref()
                    .is_some_and(|(o, t)| *o != bare(ours) || *t != bare(theirs))
                {
                    return Err(GitError::Failed("that conflict changed; reload".into()));
                }
                let chosen: Vec<&str> = match side {
                    Side::Ours => ours.clone(),
                    Side::Theirs => theirs.clone(),
                    Side::Both => ours.iter().chain(theirs).copied().collect(),
                };
                chosen.iter().for_each(|l| out.push_str(l));
            }
            Part::Conflict { raw, .. } => {
                n += 1;
                left += 1;
                raw.iter().for_each(|l| out.push_str(l));
            }
        }
    }
    if index >= n {
        return Err(GitError::Failed("that conflict is gone; reload".into()));
    }
    let op = Op::Write { path: path.into() };
    super::on_file(&top, op, out.into_bytes()).await?;
    if left == 0 {
        run(&top, &["add", "--", &spec(path)], WRITE_TIMEOUT).await?;
    }
    Ok(())
}

/// Resolves a whole file with one side (for files without markers); a side
/// that deleted the file deletes it.
pub async fn resolve_file(dir: &Path, path: &str, side: Side) -> Result<(), GitError> {
    let top = top_for(dir, path).await?;
    let spec = spec(path);
    let (flag, stage) = if side == Side::Theirs {
        ("--theirs", "3")
    } else {
        ("--ours", "2")
    };
    // "mode id stage\tpath" for each side that has the file: a checkout also fails for other
    // reasons (a full disk, Git LFS), and those must not delete it.
    let listed = run(&top, &["ls-files", "-u", "-z", "--", &spec], READ_TIMEOUT).await?;
    let stages: Vec<&str> = listed
        .split('\0')
        .filter_map(|e| e.split_once('\t'))
        .filter(|(_, p)| *p == path)
        .filter_map(|(entry, _)| entry.rsplit(' ').next())
        .collect();
    if stages.is_empty() || stages.contains(&stage) {
        run(&top, &["checkout", flag, "--", &spec], WRITE_TIMEOUT).await?;
        run(&top, &["add", "--", &spec], WRITE_TIMEOUT).await?;
    } else {
        run(&top, &["rm", "-q", "--", &spec], WRITE_TIMEOUT).await?;
    }
    Ok(())
}

/// Marks a file resolved as it is now (fixed by hand or by a chat).
pub async fn mark_resolved(dir: &Path, path: &str) -> Result<(), GitError> {
    let top = top_for(dir, path).await?;
    run(&top, &["add", "--", &spec(path)], WRITE_TIMEOUT)
        .await
        .map(|_| ())
}

/// Fails when a merge is already in progress: git would fail too, and its
/// leftover MERGE_HEAD would read as new conflicts.
async fn not_merging(dir: &Path) -> Result<(), GitError> {
    match merging(dir).await {
        Some(m) => Err(GitError::Failed(format!(
            "a merge of {m} is already in progress"
        ))),
        None => Ok(()),
    }
}

/// Brings the file's conflicts back, undoing its resolutions.
pub async fn restart(dir: &Path, path: &str) -> Result<(), GitError> {
    let top = top_for(dir, path).await?;
    run(
        &top,
        &["-c", DIFF3, "checkout", "-m", "--", &spec(path)],
        WRITE_TIMEOUT,
    )
    .await
    .map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::super::testing::*;
    use super::*;

    /// `main` and `feature` both change line 2 of a.txt; feature also adds b.txt.
    fn diverged() -> tempfile::TempDir {
        let d = repo_with_commit();
        git(d.path(), &["checkout", "-q", "-b", "feature"]);
        std::fs::write(d.path().join("a.txt"), "a\nfeature\n").unwrap();
        std::fs::write(d.path().join("b.txt"), "b\n").unwrap();
        git(d.path(), &["add", "-A"]);
        git(d.path(), &["commit", "-q", "-m", "feature"]);
        git(d.path(), &["checkout", "-q", "main"]);
        std::fs::write(d.path().join("a.txt"), "a\nmain\n").unwrap();
        git(d.path(), &["commit", "-q", "-am", "main"]);
        d
    }

    #[test]
    fn parse_reads_two_way_and_diff3_conflicts() {
        let text = "top\n<<<<<<< HEAD\nours\n||||||| base\nold\n=======\ntheirs\n>>>>>>> feature\nmid\n<<<<<<< HEAD\no2\n=======\nt2\n>>>>>>> feature\n";
        let s = segments(&parse(text).unwrap());
        assert_eq!(
            s,
            [
                Segment::Text {
                    lines: vec!["top".into()]
                },
                Segment::Conflict {
                    ours: vec!["ours".into()],
                    base: Some(vec!["old".into()]),
                    theirs: vec!["theirs".into()]
                },
                Segment::Text {
                    lines: vec!["mid".into()]
                },
                Segment::Conflict {
                    ours: vec!["o2".into()],
                    base: None,
                    theirs: vec!["t2".into()]
                },
            ]
        );
    }

    #[test]
    fn an_unfinished_conflict_stays_plain_text() {
        let s = segments(&parse("<<<<<<< HEAD\nx\n").unwrap());
        assert_eq!(
            s,
            [Segment::Text {
                lines: vec!["<<<<<<< HEAD".into(), "x".into()]
            }]
        );
    }

    #[tokio::test]
    async fn a_clean_merge_makes_a_merge_commit() {
        let d = repo_with_commit();
        git(d.path(), &["checkout", "-q", "-b", "feature"]);
        std::fs::write(d.path().join("b.txt"), "b\n").unwrap();
        git(d.path(), &["add", "-A"]);
        git(d.path(), &["commit", "-q", "-m", "b"]);
        git(d.path(), &["checkout", "-q", "main"]);
        assert!(!merge(d.path(), "feature").await.unwrap());
        assert!(d.path().join("b.txt").exists());
        assert_eq!(merging(d.path()).await, None);
    }

    #[tokio::test]
    async fn conflicts_stop_the_merge_and_show_the_base() {
        let d = diverged();
        assert!(merge(d.path(), "feature").await.unwrap());
        assert_eq!(merging(d.path()).await.as_deref(), Some("feature"));
        let st = super::super::status(d.path()).await.unwrap().unwrap();
        assert!(st.files.iter().any(|f| f.path == "a.txt" && f.code == 'U'));
        let f = conflict_file(d.path(), "a.txt").await.unwrap();
        assert!(f.segments.contains(&Segment::Conflict {
            ours: vec!["main".into()],
            base: Some(vec!["b".into()]),
            theirs: vec!["feature".into()]
        }));
    }

    #[tokio::test]
    async fn resolving_the_last_conflict_stages_the_file_and_finish_commits() {
        let d = diverged();
        merge(d.path(), "feature").await.unwrap();
        resolve(d.path(), "a.txt", 0, None, Side::Both)
            .await
            .unwrap();
        assert_eq!(
            std::fs::read_to_string(d.path().join("a.txt"))
                .unwrap()
                .replace("\r\n", "\n"), // autocrlf on Windows checkouts
            "a\nmain\nfeature\n"
        );
        let st = super::super::status(d.path()).await.unwrap().unwrap();
        assert!(st.files.iter().all(|f| f.code != 'U'));
        finish(d.path()).await.unwrap();
        assert_eq!(merging(d.path()).await, None);
    }

    #[tokio::test]
    async fn start_over_brings_the_conflict_back() {
        let d = diverged();
        merge(d.path(), "feature").await.unwrap();
        resolve(d.path(), "a.txt", 0, None, Side::Theirs)
            .await
            .unwrap();
        restart(d.path(), "a.txt").await.unwrap();
        let f = conflict_file(d.path(), "a.txt").await.unwrap();
        assert!(
            f.segments
                .iter()
                .any(|s| matches!(s, Segment::Conflict { .. }))
        );
    }

    #[tokio::test]
    async fn abort_goes_back_to_before_the_merge() {
        let d = diverged();
        merge(d.path(), "feature").await.unwrap();
        abort(d.path()).await.unwrap();
        assert_eq!(merging(d.path()).await, None);
        assert_eq!(
            std::fs::read_to_string(d.path().join("a.txt"))
                .unwrap()
                .replace("\r\n", "\n"), // autocrlf on Windows checkouts
            "a\nmain\n"
        );
    }

    #[tokio::test]
    async fn a_file_deleted_on_one_side_resolves_whole() {
        let d = repo_with_commit();
        git(d.path(), &["checkout", "-q", "-b", "feature"]);
        git(d.path(), &["rm", "-q", "a.txt"]);
        git(d.path(), &["commit", "-q", "-m", "rm"]);
        git(d.path(), &["checkout", "-q", "main"]);
        std::fs::write(d.path().join("a.txt"), "a\nchanged\n").unwrap();
        git(d.path(), &["commit", "-q", "-am", "edit"]);
        assert!(merge(d.path(), "feature").await.unwrap());
        assert!(
            conflict_file(d.path(), "a.txt")
                .await
                .unwrap()
                .segments
                .is_empty()
        );
        resolve_file(d.path(), "a.txt", Side::Theirs).await.unwrap();
        assert!(!d.path().join("a.txt").exists());
        finish(d.path()).await.unwrap();
    }

    #[tokio::test]
    async fn a_failed_checkout_of_one_side_deletes_nothing() {
        let d = diverged();
        // A required filter that fails, as Git LFS does with its server away.
        git(d.path(), &["config", "filter.bad.clean", "cat"]);
        git(d.path(), &["config", "filter.bad.smudge", "cat"]);
        git(d.path(), &["config", "filter.bad.required", "true"]);
        std::fs::write(d.path().join(".git/info/attributes"), "*.txt filter=bad\n").unwrap();
        assert!(merge(d.path(), "feature").await.unwrap());
        git(d.path(), &["config", "filter.bad.smudge", "false"]);
        assert!(resolve_file(d.path(), "a.txt", Side::Theirs).await.is_err());
        // The conflict is as it was in git, so it works once the filter does.
        let st = super::super::status(d.path()).await.unwrap().unwrap();
        assert!(st.files.iter().any(|f| f.path == "a.txt" && f.code == 'U'));
        git(d.path(), &["config", "filter.bad.smudge", "cat"]);
        resolve_file(d.path(), "a.txt", Side::Theirs).await.unwrap();
        assert!(d.path().join("a.txt").exists());
    }

    #[tokio::test]
    async fn crlf_lines_keep_their_endings() {
        let d = repo_with_commit();
        let file = d.path().join("c.txt");
        std::fs::write(
            &file,
            "x\r\n<<<<<<< a\r\no\r\n=======\r\nt\r\n>>>>>>> b\r\ny\r\n",
        )
        .unwrap();
        // Not a real merge: resolve only rewrites the file and stages it.
        resolve(d.path(), "c.txt", 0, None, Side::Ours)
            .await
            .unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "x\r\no\r\ny\r\n");
    }

    #[test]
    fn a_heading_underline_inside_a_diff3_conflict_is_not_its_separator() {
        let text = "<<<<<<< HEAD\nTitle\n=======\n||||||| base\nOld\n=======\nNew\n>>>>>>> b\n";
        let s = segments(&parse(text).unwrap());
        assert_eq!(
            s,
            [Segment::Conflict {
                ours: vec!["Title".into(), "=======".into()],
                base: Some(vec!["Old".into()]),
                theirs: vec!["New".into()]
            }]
        );
    }

    #[test]
    fn ambiguous_markers_make_the_file_whole_only() {
        // Two-way markers with a second separator: which one is real can't be told.
        assert!(parse("<<<<<<< a\nx\n=======\ny\n=======\nz\n>>>>>>> b\n").is_none());
    }

    #[tokio::test]
    async fn a_conflict_that_changed_on_disk_is_not_resolved() {
        let d = diverged();
        merge(d.path(), "feature").await.unwrap();
        let stale = Some((vec!["other".to_string()], vec!["feature".to_string()]));
        assert!(
            resolve(d.path(), "a.txt", 0, stale, Side::Ours)
                .await
                .is_err()
        );
        let fresh = Some((vec!["main".to_string()], vec!["feature".to_string()]));
        resolve(d.path(), "a.txt", 0, fresh, Side::Ours)
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn mark_resolved_stages_a_file_fixed_by_hand() {
        let d = diverged();
        merge(d.path(), "feature").await.unwrap();
        std::fs::write(d.path().join("a.txt"), "a\nby hand\n").unwrap();
        mark_resolved(d.path(), "a.txt").await.unwrap();
        finish(d.path()).await.unwrap();
        assert_eq!(
            std::fs::read_to_string(d.path().join("a.txt")).unwrap(),
            "a\nby hand\n"
        );
    }

    #[tokio::test]
    async fn merging_again_mid_merge_is_an_error_not_conflicts() {
        let d = diverged();
        merge(d.path(), "feature").await.unwrap();
        assert!(merge(d.path(), "feature").await.is_err());
    }
}
