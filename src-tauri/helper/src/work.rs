//! Work on the files of a project, done where they are (Phase 4 §6.8.5): by the app for this
//! computer, and by `nexum-helper files` for a host, with the same checks. A request is a line of
//! JSON and then a file's bytes, if it brings some; so is the answer.

use crate::files::{self, FileError};
use crate::tree::{self, Entry, Place};
use crate::undo::{self, UndoError};
use serde::{Deserialize, Serialize};
use std::io::{self, Read, Write};
use std::path::Path;

/// What a file is read as; each has its own limit.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub enum Kind {
    Text,
    Image,
    Pdf,
    Data,
}

/// What to do. Paths are in the project's folder, except where it says otherwise.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum Op {
    Read {
        path: String,
        kind: Kind,
    },
    /// Brings the text.
    Save {
        path: String,
        expected: Option<String>,
    },
    List {
        folder: String,
    },
    Create {
        path: String,
        folder: bool,
    },
    Rename {
        path: String,
        to: String,
    },
    Duplicate {
        path: String,
    },
    Trash {
        path: String,
    },
    /// Brings the bytes.
    Import {
        folder: String,
        name: String,
    },
    /// Only checks that the file may be used.
    Check {
        path: String,
    },
    /// The pathspecs git must leave out of a search.
    Closed,
    /// Which of `paths` are private.
    Private {
        paths: Vec<String>,
    },
    /// Puts back what a reply changed: files by their full path, and each change.
    Undo {
        diffs: Vec<(String, String)>,
    },
    /// Git's own reading of a file it named: never through a link, nor more than `max` bytes.
    Plain {
        path: String,
        max: u64,
    },
    /// Writes such a file; brings the bytes.
    Write {
        path: String,
    },
    Remove {
        path: String,
    },
    /// Which of `paths` are there.
    There {
        paths: Vec<String>,
    },
    /// Puts a file dropped on a terminal in a folder of its own among the temporary ones; brings
    /// the bytes.
    Drop {
        name: String,
    },
}

/// What came of it.
#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Answer {
    /// The path of what was made.
    pub path: String,
    pub names: Vec<String>,
    pub entries: Vec<Entry>,
    /// How big a plain file is; None when it is no such file.
    pub size: Option<u64>,
    #[serde(skip)]
    pub bytes: Vec<u8>,
}

/// Does `op` in a project's folder. `bytes` is what the request brings.
pub fn run(at: &Place, op: &Op, bytes: &[u8]) -> Result<Answer, FileError> {
    let (dir, home, extra) = (at.dir, at.home, at.extra);
    let read = |bytes| Answer {
        bytes,
        ..Answer::default()
    };
    let made = |path| Answer {
        path,
        ..Answer::default()
    };
    let names = |names| Answer {
        names,
        ..Answer::default()
    };
    let done = |()| Answer::default();
    match op {
        Op::Read { path, kind } => match kind {
            Kind::Text => files::read_text(dir, path, home, extra).map(String::into_bytes),
            Kind::Image => files::read_image(dir, path, home, extra),
            Kind::Pdf => files::read_pdf(dir, path, home, extra),
            Kind::Data => files::read_data(dir, path, home, extra),
        }
        .map(read),
        Op::Save { path, expected } => {
            let text = std::str::from_utf8(bytes).map_err(|_| FileError::NotText)?;
            files::save_text(dir, path, home, extra, text, expected.as_deref()).map(done)
        }
        Op::List { folder } => Ok(Answer {
            entries: tree::list(at, folder)?,
            ..Answer::default()
        }),
        Op::Create { path, folder } => tree::create(at, path, *folder).map(done),
        Op::Rename { path, to } => tree::rename(at, path, to).map(done),
        Op::Duplicate { path } => tree::duplicate(at, path).map(made),
        Op::Trash { path } => tree::trash(at, path).map(done),
        Op::Import { folder, name } => tree::import(at, folder, name, bytes).map(made),
        Op::Check { path } => files::resolve(dir, path, home, extra).map(|_| Answer::default()),
        Op::Closed if files::is_private(dir, home, extra) => Err(FileError::Private),
        Op::Closed => Ok(names(files::private_within(dir, home, extra))),
        Op::Private { paths } => {
            let private = |p: &&String| files::is_private(&dir.join(p), home, extra);
            Ok(names(paths.iter().filter(private).cloned().collect()))
        }
        Op::Undo { diffs } => undo_all(at, diffs).map(done),
        Op::Plain { path, max } => Ok(plain(&dir.join(path), *max)),
        Op::Write { path } => Ok(done(std::fs::write(dir.join(path), bytes)?)),
        Op::Remove { path } => Ok(done(std::fs::remove_file(dir.join(path))?)),
        Op::There { paths } => {
            let there = |p: &&String| dir.join(p).exists();
            Ok(names(paths.iter().filter(there).cloned().collect()))
        }
        Op::Drop { name } => Ok(made(dropped(name, bytes)?)),
    }
}

/// Each file must be inside the project's folder and not private, and nothing is written unless
/// every one still holds what the reply left.
fn undo_all(at: &Place, diffs: &[(String, String)]) -> Result<(), FileError> {
    let root = at.dir.canonicalize().map_err(|_| FileError::Outside)?;
    let mut checked = Vec::new();
    for (path, unified) in diffs {
        // Canonical on both sides, so a folder behind a link (macOS /var) still matches.
        let full = Path::new(path)
            .canonicalize()
            .map_err(|_| FileError::Outside)?;
        let rel = full.strip_prefix(&root).map_err(|_| FileError::Outside)?;
        let path = files::resolve(at.dir, &rel.to_string_lossy(), at.home, at.extra)?;
        checked.push((path, unified.clone()));
    }
    undo::undo(&checked).map_err(|e| match e {
        UndoError::Changed(name) => FileError::Edited(name),
        e => FileError::Io(io::Error::other(e.to_string())),
    })
}

/// Writes a dropped file; its full path. Only its bare name counts, so it can't point elsewhere.
fn dropped(name: &str, bytes: &[u8]) -> io::Result<String> {
    let name = Path::new(name).file_name().and_then(|n| n.to_str());
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
    let own = format!(
        "nexum-drop-{}-{}",
        std::process::id(),
        now.unwrap_or_default().as_nanos()
    );
    let folder = std::env::temp_dir().join(own);
    #[cfg_attr(windows, expect(unused_mut))]
    let mut make = std::fs::DirBuilder::new();
    // Others may use the same computer.
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut make, 0o700);
    make.create(&folder)?;
    let path = folder.join(name.unwrap_or("file"));
    std::fs::write(&path, bytes)?;
    Ok(path.to_string_lossy().into_owned())
}

/// A regular file's size, and its bytes when it is small enough. A link could point at anything,
/// a sign-in included, and a pipe or a device would block or never end.
fn plain(file: &Path, max: u64) -> Answer {
    let size = std::fs::symlink_metadata(file)
        .ok()
        .filter(|m| m.is_file())
        .map(|m| m.len());
    let mut bytes = Vec::new();
    let read = size.filter(|size| *size <= max).and_then(|_| {
        let file = std::fs::File::open(file).ok()?;
        // It may have grown since.
        file.take(max).read_to_end(&mut bytes).ok()
    });
    Answer {
        // One that can't be read is no file to show.
        size: size.filter(|size| *size > max || read.is_some()),
        bytes,
        ..Answer::default()
    }
}

/// A request as it is sent to a host. The folder is the one the helper is started in.
pub fn request(op: &Op, bytes: &[u8]) -> Vec<u8> {
    framed(op, bytes)
}

/// A line of JSON, then the bytes.
fn framed(head: &impl Serialize, bytes: &[u8]) -> Vec<u8> {
    let mut all = serde_json::to_vec(head).expect("plain data");
    all.push(b'\n');
    all.extend_from_slice(bytes);
    all
}

/// The two parts of a request or an answer; None when it is neither.
fn parts<T: for<'d> Deserialize<'d>>(all: &[u8]) -> Option<(T, &[u8])> {
    let end = all.iter().position(|b| *b == b'\n')?;
    Some((serde_json::from_slice(&all[..end]).ok()?, &all[end + 1..]))
}

/// The answer a host sent.
pub fn answer(all: &[u8]) -> Result<Answer, FileError> {
    let (head, bytes) = parts::<Result<Answer, FileError>>(all)
        .ok_or_else(|| io::Error::other("the helper gave no answer"))?;
    head.map(|a| Answer {
        bytes: bytes.to_vec(),
        ..a
    })
}

/// `nexum-helper files`: one request from stdin, about the folder it was started in.
pub fn serve(home: &Path) -> io::Result<()> {
    let mut all = Vec::new();
    io::stdin().read_to_end(&mut all)?;
    let dir = std::env::current_dir()?;
    let at = Place {
        dir: &dir,
        home,
        extra: &[],
    };
    let done = match parts::<Op>(&all) {
        Some((op, bytes)) => run(&at, &op, bytes),
        None => Err(io::Error::other("not a request").into()),
    };
    let said = match &done {
        Ok(a) => framed(&done, &a.bytes),
        Err(_) => framed(&done, &[]),
    };
    let mut out = io::stdout().lock();
    out.write_all(&said)?;
    out.flush()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Does `op` in `dir`, as a host would: through a request and an answer.
    fn far(dir: &Path, op: Op, bytes: &[u8]) -> Result<Answer, FileError> {
        let sent = request(&op, bytes);
        let (op, bytes) = parts::<Op>(&sent).unwrap();
        let at = Place {
            dir,
            home: Path::new("/nowhere/home"),
            extra: &[],
        };
        let done = run(&at, &op, bytes);
        let bytes = done.as_ref().map(|a| a.bytes.clone()).unwrap_or_default();
        answer(&framed(&done, &bytes))
    }

    #[test]
    fn a_file_goes_there_and_back_whole() {
        let d = tempfile::tempdir().unwrap();
        let save = |expected: Option<&str>| Op::Save {
            path: "a.txt".into(),
            expected: expected.map(Into::into),
        };
        far(d.path(), save(None), b"one\ntwo\n").unwrap();
        let read = |path: &str| {
            let path = path.into();
            far(
                d.path(),
                Op::Read {
                    path,
                    kind: Kind::Text,
                },
                b"",
            )
        };
        assert_eq!(read("a.txt").unwrap().bytes, b"one\ntwo\n");
        assert!(matches!(
            far(d.path(), save(Some("other")), b"x"),
            Err(FileError::Changed)
        ));
        assert!(matches!(read("../a.txt"), Err(FileError::Outside)));
        assert!(matches!(answer(b"motd"), Err(FileError::Io(_))));
    }

    #[test]
    fn a_plain_file_is_never_a_link_and_a_big_one_only_says_its_size() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("a"), "12345").unwrap();
        let plain = |path: &str, max| {
            let path = path.into();
            let a = far(d.path(), Op::Plain { path, max }, b"").unwrap();
            (a.size, a.bytes)
        };
        assert_eq!(plain("a", 5), (Some(5), b"12345".to_vec()));
        assert_eq!(plain("a", 4), (Some(5), vec![]));
        assert_eq!(plain("none", 4), (None, vec![]));
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink("a", d.path().join("link")).unwrap();
            assert_eq!(plain("link", 9), (None, vec![]));
        }
    }

    #[test]
    fn a_reply_is_undone_only_inside_the_folder() {
        let d = tempfile::tempdir().unwrap();
        let dir = d.path().join("p");
        std::fs::create_dir(&dir).unwrap();
        std::fs::write(dir.join("a"), "new\n").unwrap();
        std::fs::write(d.path().join("b"), "new\n").unwrap();
        let undo = |path: std::path::PathBuf| Op::Undo {
            diffs: vec![(
                path.to_string_lossy().into_owned(),
                "@@ -1,1 +1,1 @@\n-old\n+new\n".into(),
            )],
        };
        far(&dir, undo(dir.join("a")), b"").unwrap();
        assert_eq!(std::fs::read(dir.join("a")).unwrap(), b"old\n");
        let again = far(&dir, undo(dir.join("a")), b"");
        assert!(matches!(again, Err(FileError::Edited(name)) if name == "a"));
        let out = far(&dir, undo(d.path().join("b")), b"");
        assert!(matches!(out, Err(FileError::Outside)));
    }
}
