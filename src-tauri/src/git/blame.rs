//! Who last changed each line of a file (`git blame`), for the editor (Phase 4 §6.5.3).

use super::{GitError, READ_TIMEOUT, run};
use std::collections::HashMap;
use std::path::Path;

/// A commit that left lines in the file.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BlameCommit {
    /// Empty for lines that aren't committed yet.
    pub hash: String,
    pub author: String,
    /// When it was written, in Unix milliseconds.
    pub time: f64,
    pub summary: String,
}

/// A file's commits, and for each of its lines the index of its commit.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, specta::Type)]
pub struct Blame {
    pub commits: Vec<BlameCommit>,
    pub lines: Vec<u32>,
}

/// Blames `file` as it is on disk; None when git doesn't follow it. Runs in the file's own
/// folder, so a repository inside the project answers for its files.
pub async fn blame(file: &Path) -> Result<Option<Blame>, GitError> {
    let (Some(dir), Some(name)) = (file.parent(), file.file_name()) else {
        return Ok(None);
    };
    let name = name.to_string_lossy();
    // No text conversion: a repository's settings must not get to run a program.
    let args = [
        "-c",
        "blame.ignoreRevsFile=",
        "--literal-pathspecs",
        "blame",
        "--porcelain",
        "--no-textconv",
        "--",
        &name,
    ];
    match run(dir, &args, READ_TIMEOUT).await {
        Ok(out) => Ok(Some(parse(&out))),
        Err(GitError::NotRepo) => Ok(None),
        // "no such path in HEAD", or no commit yet.
        Err(GitError::Failed(e)) if e.contains("no such path") || e.contains("no such ref") => {
            Ok(None)
        }
        Err(e) => Err(e),
    }
}

/// Reads `--porcelain`: a line's hash, its commit's facts the first time, then the line after a tab.
fn parse(out: &str) -> Blame {
    let mut b = Blame::default();
    let mut seen: HashMap<&str, u32> = HashMap::new();
    let mut at = 0;
    for line in out.split('\n') {
        if line.starts_with('\t') {
            b.lines.push(at);
            continue;
        }
        let (key, value) = line.split_once(' ').unwrap_or((line, ""));
        if key.len() >= 40 && key.bytes().all(|c| c.is_ascii_hexdigit()) {
            at = *seen.entry(key).or_insert_with(|| {
                let committed = key.bytes().any(|c| c != b'0');
                b.commits.push(BlameCommit {
                    hash: if committed { key.into() } else { String::new() },
                    ..Default::default()
                });
                b.commits.len() as u32 - 1
            });
        } else if let Some(c) = b.commits.get_mut(at as usize) {
            match key {
                "author" => c.author = value.into(),
                "author-time" => c.time = value.parse::<f64>().unwrap_or(0.0) * 1000.0,
                "summary" => c.summary = value.into(),
                _ => {}
            }
        }
    }
    b
}

#[cfg(test)]
mod tests {
    use super::super::testing::{git, repo_with_commit};
    use super::*;

    #[tokio::test]
    async fn each_line_names_its_commit_and_new_ones_none() {
        let d = repo_with_commit();
        let file = d.path().join("lib/a b.txt");
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, "one\ntwo\n").unwrap();
        assert_eq!(blame(&file).await.unwrap(), None, "not followed yet");
        git(d.path(), &["add", "."]);
        git(d.path(), &["commit", "-q", "-m", "add both"]);
        std::fs::write(&file, "one\nnew\n\ttabbed\ntwo\n").unwrap();
        let b = blame(&file).await.unwrap().unwrap();
        assert_eq!(b.lines.len(), 4);
        let of = |line: usize| &b.commits[b.lines[line] as usize];
        assert_eq!(of(0).summary, "add both");
        assert!(of(0).time > 1e12 && of(0).hash.len() >= 40 && !of(0).author.is_empty());
        assert_eq!((of(1).hash.as_str(), of(2).hash.as_str()), ("", ""));
        assert_eq!(b.lines[0], b.lines[3]);
        let plain = tempfile::tempdir().unwrap();
        std::fs::write(plain.path().join("x"), "x").unwrap();
        assert_eq!(blame(&plain.path().join("x")).await.unwrap(), None);
    }
}
