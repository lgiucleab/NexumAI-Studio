//! `git status --porcelain=v2 --branch -z`, parsed: branch, upstream,
//! ahead/behind and the changed files with one status letter each.

use serde::Serialize;

/// Lines added and removed in one side of a file (binary files count 0).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, specta::Type)]
pub struct LineCount {
    pub added: u32,
    pub removed: u32,
}

/// One changed file: its path (the new one for a rename) and one letter:
/// M modified, A added, D deleted, R renamed, U conflict, ? untracked.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    pub path: String,
    pub code: char,
    /// Review: something of it is kept (staged).
    pub staged: bool,
    /// Review: something of it isn't kept yet (unstaged or untracked).
    pub unstaged: bool,
    /// Source Control: the staged side's letter (A, M, D, R), if staged.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub index: Option<char>,
    /// Source Control: the working side's letter (M, D; `?` untracked; `U` conflict), if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub work: Option<char>,
    /// Lines of the staged side, filled by `status_full`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lines_staged: Option<LineCount>,
    /// Lines of the working side (tracked files), filled by `status_full`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lines_work: Option<LineCount>,
}

/// A working folder's git state.
#[derive(Debug, Clone, Default, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    /// None when HEAD is detached.
    pub branch: Option<String>,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    /// False before the first commit (worktrees need one).
    pub has_commits: bool,
    pub files: Vec<ChangedFile>,
    /// What is being merged in (branch name), while a merge is in progress.
    pub merging: Option<String>,
    /// HEAD is already on the upstream (Amend then asks first); filled by `status_full`.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub head_pushed: bool,
    /// Every commit only the upstream has is a copy of a local one (after a
    /// rebase): Force Push with lease is the way on. Filled by `status_full`.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub behind_patch_equivalent: bool,
    /// The folder has no remote, so there is nowhere to push. Filled by `status_full`.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub no_remote: bool,
}

/// The letter shown for an entry's `XY` pair: the working-tree change if
/// any, else the staged one, folded into the letters the panel uses.
fn letter(xy: &str) -> char {
    let mut c = xy.chars();
    let (x, y) = (c.next().unwrap_or('.'), c.next().unwrap_or('.'));
    match if y != '.' { y } else { x } {
        'A' | 'C' => 'A',
        'D' => 'D',
        'R' => 'R',
        _ => 'M',
    }
}

/// One side's letter of an `XY` pair ('.' is none).
fn side(c: char) -> Option<char> {
    match c {
        '.' => None,
        'A' | 'C' => Some('A'),
        'D' => Some('D'),
        'R' => Some('R'),
        _ => Some('M'),
    }
}

/// Parses `git status --porcelain=v2 --branch -z` output.
pub fn parse(out: &str) -> GitStatus {
    let mut s = GitStatus {
        has_commits: true,
        ..Default::default()
    };
    let mut fields = out.split('\0');
    while let Some(entry) = fields.next() {
        if let Some(header) = entry.strip_prefix("# ") {
            let (key, value) = header.split_once(' ').unwrap_or((header, ""));
            match key {
                "branch.oid" => s.has_commits = value != "(initial)",
                "branch.head" if value != "(detached)" => s.branch = Some(value.into()),
                "branch.upstream" => s.upstream = Some(value.into()),
                "branch.ab" => {
                    for part in value.split(' ') {
                        let n = part[1..].parse().unwrap_or(0);
                        if part.starts_with('+') {
                            s.ahead = n;
                        } else {
                            s.behind = n;
                        }
                    }
                }
                _ => {}
            }
            continue;
        }
        // `XY`: the staged and the unstaged change ('.' = none); untracked is "??".
        let xy = entry.split(' ').nth(1).unwrap_or("..");
        let xy = if entry.starts_with('?') { ".?" } else { xy };
        // The path is the last field and may contain spaces, hence splitn.
        let (code, path) = match entry.split(' ').next() {
            Some("1") => entry
                .splitn(9, ' ')
                .collect::<Vec<_>>()
                .get(1..)
                .map(|f| (letter(f[0]), f[7]))
                .unwrap_or(('M', "")),
            Some("2") => {
                fields.next(); // the original path of a rename or copy
                entry
                    .splitn(10, ' ')
                    .collect::<Vec<_>>()
                    .get(1..)
                    .map(|f| (letter(f[0]), f[8]))
                    .unwrap_or(('R', ""))
            }
            Some("u") => ('U', entry.splitn(11, ' ').last().unwrap_or("")),
            Some("?") => ('?', &entry[2..]),
            _ => continue,
        };
        let mut c = xy.chars();
        let (x, y) = (c.next().unwrap_or('.'), c.next().unwrap_or('.'));
        let (index, work) = match code {
            'U' => (None, Some('U')),
            '?' => (None, Some('?')),
            _ => (side(x), side(y)),
        };
        s.files.push(ChangedFile {
            path: path.into(),
            code,
            staged: !xy.starts_with('.'),
            unstaged: !xy.ends_with('.'),
            index,
            work,
            lines_staged: None,
            lines_work: None,
        });
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_side_gets_its_own_letter() {
        let out = [
            "1 MM N... 100644 100644 100644 aaa bbb both.rs",
            "1 A. N... 000000 100644 100644 000 ccc added.rs",
            "1 .D N... 100644 100644 000000 ddd ddd gone.rs",
            "u UU N... 100644 100644 100644 100644 f g h conflict.rs",
            "? new.txt",
            "",
        ]
        .join("\0");
        let sides: Vec<(Option<char>, Option<char>)> = parse(&out)
            .files
            .iter()
            .map(|f| (f.index, f.work))
            .collect();
        assert_eq!(
            sides,
            [
                (Some('M'), Some('M')),
                (Some('A'), None),
                (None, Some('D')),
                (None, Some('U')),
                (None, Some('?')),
            ]
        );
    }

    #[test]
    fn parse_reads_branch_ahead_behind_and_files() {
        let out = [
            "# branch.oid 1234",
            "# branch.head main",
            "# branch.upstream origin/main",
            "# branch.ab +2 -1",
            "1 .M N... 100644 100644 100644 aaa bbb src/a b.rs",
            "1 A. N... 000000 100644 100644 000 ccc added.rs",
            "1 D. N... 100644 000000 000000 ddd 000 gone.rs",
            "2 R. N... 100644 100644 100644 eee eee R100 new name.rs",
            "old name.rs",
            "u UU N... 100644 100644 100644 100644 f g h both.rs",
            "? new.txt",
            "",
        ]
        .join("\0");
        let s = parse(&out);
        assert_eq!(s.branch.as_deref(), Some("main"));
        assert_eq!(s.upstream.as_deref(), Some("origin/main"));
        assert_eq!((s.ahead, s.behind, s.has_commits), (2, 1, true));
        let files: Vec<(&str, char)> = s.files.iter().map(|f| (f.path.as_str(), f.code)).collect();
        let kept: Vec<(bool, bool)> = s.files.iter().map(|f| (f.staged, f.unstaged)).collect();
        assert_eq!(
            kept,
            [
                (false, true),
                (true, false),
                (true, false),
                (true, false),
                (true, true),
                (false, true)
            ]
        );
        assert_eq!(
            files,
            [
                ("src/a b.rs", 'M'),
                ("added.rs", 'A'),
                ("gone.rs", 'D'),
                ("new name.rs", 'R'),
                ("both.rs", 'U'),
                ("new.txt", '?'),
            ]
        );
    }

    #[test]
    fn parse_unborn_and_detached() {
        let s = parse("# branch.oid (initial)\0# branch.head main\0");
        assert!(!s.has_commits);
        assert_eq!(s.branch.as_deref(), Some("main"));
        let d = parse("# branch.oid 99\0# branch.head (detached)\0");
        assert_eq!(d.branch, None);
        assert!(d.has_commits);
    }
}
