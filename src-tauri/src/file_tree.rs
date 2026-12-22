//! The Files tab's work on a project's folder (Phase 4 §6.5.5): listing, creating, renaming,
//! moving, copying and trashing. Every path stays inside the folder and out of the CLIs' own
//! settings (`files.rs`), nothing is ever written over, and nothing is erased for good.

use crate::files::{self, FileError};
use crate::git::{self, GitError};
use std::ffi::OsStr;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

/// How long `git check-ignore` may take for one folder.
const TIMEOUT: Duration = Duration::from_secs(10);

/// A file or folder of a listed folder.
#[derive(Debug, Clone, PartialEq, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    pub is_folder: bool,
    /// Git doesn't follow it.
    pub ignored: bool,
}

/// Where a project's paths are looked up, and what stays closed.
pub struct Place<'a> {
    pub dir: &'a Path,
    pub home: &'a Path,
    pub extra: &'a [PathBuf],
}

impl Place<'_> {
    /// An existing file or folder to change: not the project's folder itself, nor git's own.
    fn existing(&self, rel: &str) -> Result<PathBuf, FileError> {
        plain(rel)?;
        files::resolve(self.dir, rel, self.home, self.extra)
    }

    /// Where a new file or folder goes; an answer of `Exists` when something is there.
    fn free(&self, rel: &str) -> Result<PathBuf, FileError> {
        plain(rel)?;
        let path = files::resolve_new(self.dir, rel, self.home, self.extra)?;
        if path.symlink_metadata().is_ok() {
            return Err(FileError::Exists);
        }
        Ok(path)
    }

    /// The folder `rel` ('' is the project's own).
    fn folder(&self, rel: &str) -> Result<PathBuf, FileError> {
        let path = if rel.is_empty() {
            self.dir.to_path_buf()
        } else {
            plain(rel)?;
            files::inside(self.dir, rel).ok_or(FileError::Outside)?
        };
        if files::is_private(&path, self.home, self.extra) {
            return Err(FileError::Private);
        }
        Ok(path)
    }
}

/// Refuses a path that isn't made of plain names, or that goes into a `.git` folder.
fn plain(rel: &str) -> Result<(), FileError> {
    let mut parts = Path::new(rel).components().peekable();
    if parts.peek().is_none()
        || parts.any(|c| !matches!(c, Component::Normal(n) if !n.eq_ignore_ascii_case(".git")))
    {
        return Err(FileError::Outside);
    }
    Ok(())
}

/// What is in a folder ('' is the project's own), without git's folder and the private ones.
pub async fn list(at: &Place<'_>, folder: &str) -> Result<Vec<FileEntry>, FileError> {
    let dir = at.folder(folder)?;
    let mut out = Vec::new();
    for entry in std::fs::read_dir(&dir)? {
        let path = entry?.path();
        let Some(name) = path.file_name().and_then(OsStr::to_str) else {
            // A name that isn't Unicode can't be asked for again.
            continue;
        };
        // A link that leads nowhere is still a file to see; `is_private` can't judge it.
        if name == ".git" || (path.exists() && files::is_private(&path, at.home, at.extra)) {
            continue;
        }
        out.push(FileEntry {
            name: name.to_string(),
            is_folder: path.is_dir(),
            ignored: false,
        });
    }
    let ignored = ignored(&dir, &out).await;
    for e in &mut out {
        e.ignored = ignored.contains(&e.name);
    }
    Ok(out)
}

/// The names in `dir` that git ignores; none outside git or when it can't say.
async fn ignored(dir: &Path, entries: &[FileEntry]) -> Vec<String> {
    let names: String = entries.iter().map(|e| format!("./{}\0", e.name)).collect();
    let args = ["check-ignore", "-z", "--stdin"].map(OsStr::new);
    let found: Result<String, GitError> =
        git::run_full(OsStr::new(git::GIT), dir, &args, TIMEOUT, Some(&names)).await;
    found
        .unwrap_or_default()
        .split('\0')
        .filter_map(|p| p.strip_prefix("./").map(str::to_string))
        .collect()
}

/// Makes an empty file, or a folder; folders named on the way are made too.
pub fn create(at: &Place, rel: &str, folder: bool) -> Result<(), FileError> {
    plain(rel)?;
    let names: Vec<&str> = rel.split('/').collect();
    for i in 1..names.len() {
        let parent = names[..i].join("/");
        if !at.dir.join(&parent).is_dir() {
            std::fs::create_dir(at.free(&parent)?)?;
        }
    }
    let path = at.free(rel)?;
    if folder {
        std::fs::create_dir(path)?;
    } else {
        std::fs::File::create_new(path)?;
    }
    Ok(())
}

/// Renames or moves a file or folder, never over another one.
pub fn rename(at: &Place, from: &str, to: &str) -> Result<(), FileError> {
    let old = at.existing(from)?;
    let new = match at.free(to) {
        // The same name in other letters (`Readme` → `README`) finds itself where case is ignored.
        Err(FileError::Exists) if from.to_lowercase() == to.to_lowercase() && from != to => {
            let new = files::resolve_new(at.dir, to, at.home, at.extra)?;
            if old.canonicalize()? != new.canonicalize()? {
                return Err(FileError::Exists);
            }
            new
        }
        other => other?,
    };
    // Into itself: the system's own error for that says little.
    if old.is_dir()
        && new.starts_with(&old)
        && new != old
        && from.to_lowercase() != to.to_lowercase()
    {
        return Err(FileError::Outside);
    }
    Ok(std::fs::rename(old, new)?)
}

/// `name` with a number no file in `parent` (a project path, '' the top) has: `limit 2.ts`.
fn numbered(at: &Place, parent: &str, name: &str) -> Result<(String, PathBuf), FileError> {
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => name.split_at(i),
        _ => (name, ""),
    };
    for n in 2..1000 {
        let rel = join(parent, &format!("{stem} {n}{ext}"));
        match at.free(&rel) {
            Err(FileError::Exists) => {}
            other => return other.map(|path| (rel, path)),
        }
    }
    Err(FileError::Exists)
}

/// A project path in a folder.
fn join(parent: &str, name: &str) -> String {
    if parent.is_empty() {
        name.into()
    } else {
        format!("{parent}/{name}")
    }
}

/// Copies a file or folder beside itself; its new path.
pub fn duplicate(at: &Place, rel: &str) -> Result<String, FileError> {
    let from = at.existing(rel)?;
    let (parent, name) = rel.rsplit_once('/').unwrap_or(("", rel));
    let (made, to) = numbered(at, parent, name)?;
    copy(&from, &to)?;
    Ok(made)
}

/// Copies a file, or a folder with what is in it. Links inside a folder are left out: what they
/// lead to may be outside the project.
fn copy(from: &Path, to: &Path) -> io::Result<()> {
    if !from.is_dir() {
        return std::fs::copy(from, to).map(drop);
    }
    // Read first: the copy goes beside, never inside, but the list must not grow as it is walked.
    let entries = std::fs::read_dir(from)?.collect::<io::Result<Vec<_>>>()?;
    std::fs::create_dir(to)?;
    for e in entries {
        if !e.file_type()?.is_symlink() {
            copy(&e.path(), &to.join(e.file_name()))?;
        }
    }
    Ok(())
}

/// Writes a file dropped from outside in a folder ('' the top); its path. A name already taken
/// gets a number.
pub fn import(at: &Place, folder: &str, name: &str, bytes: &[u8]) -> Result<String, FileError> {
    use std::io::Write;
    if name.contains(['/', '\\']) {
        return Err(FileError::Outside);
    }
    let rel = join(folder, name);
    let (rel, path) = match at.free(&rel) {
        Err(FileError::Exists) => numbered(at, folder, name)?,
        other => (rel, other?),
    };
    std::fs::File::create_new(path)?.write_all(bytes)?;
    Ok(rel)
}

/// Moves a file or folder to the system's Trash.
pub fn trash(at: &Place, rel: &str) -> Result<(), FileError> {
    let path = at.existing(rel)?;
    #[allow(unused_mut)]
    let mut bin = trash::TrashContext::new();
    #[cfg(target_os = "macos")]
    {
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        // Not through Finder: that asks the user to let Nexum control it.
        bin.set_delete_method(DeleteMethod::NsFileManager);
    }
    bin.delete(path)
        .map_err(|e| FileError::Io(io::Error::other(e.to_string())))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::testing::repo;

    /// A place whose home and private folders are elsewhere.
    fn place(dir: &Path) -> Place<'_> {
        Place {
            dir,
            home: Path::new("/nowhere/home"),
            extra: &[],
        }
    }

    #[tokio::test]
    async fn a_folder_lists_its_files_and_says_which_git_ignores() {
        let d = repo();
        std::fs::create_dir(d.path().join("dist")).unwrap();
        std::fs::create_dir(d.path().join("empty é")).unwrap();
        std::fs::write(d.path().join("dist/a.js"), "").unwrap();
        std::fs::write(d.path().join(".gitignore"), "dist\n").unwrap();
        let mut top = list(&place(d.path()), "").await.unwrap();
        top.sort_by(|a, b| a.name.cmp(&b.name));
        let seen: Vec<_> = top
            .iter()
            .map(|e| (e.name.as_str(), e.is_folder, e.ignored))
            .collect();
        assert_eq!(
            seen,
            [
                (".gitignore", false, false),
                ("dist", true, true),
                ("empty é", true, false)
            ]
        );
        assert!(list(&place(d.path()), "dist").await.unwrap()[0].ignored);
        for bad in ["..", ".git", "/", "dist/../.."] {
            assert!(list(&place(d.path()), bad).await.is_err(), "{bad}");
        }
        // Outside git nothing is ignored.
        let plain = tempfile::tempdir().unwrap();
        std::fs::write(plain.path().join("x"), "").unwrap();
        assert!(!list(&place(plain.path()), "").await.unwrap()[0].ignored);
    }

    #[test]
    fn creating_and_renaming_never_replace_anything() {
        let d = tempfile::tempdir().unwrap();
        let at = place(d.path());
        create(&at, "a/b/c.ts", false).unwrap();
        create(&at, "a/d", true).unwrap();
        assert!(d.path().join("a/b/c.ts").is_file() && d.path().join("a/d").is_dir());
        let exists = |r: Result<(), FileError>| matches!(r, Err(FileError::Exists));
        assert!(exists(create(&at, "a/b/c.ts", false)));
        assert!(exists(create(&at, "a", true)));
        create(&at, "x.ts", false).unwrap();
        std::fs::write(d.path().join("x.ts"), "x").unwrap();
        assert!(exists(rename(&at, "x.ts", "a/b/c.ts")));
        rename(&at, "x.ts", "a/x.ts").unwrap();
        rename(&at, "a/x.ts", "a/X.ts").unwrap();
        assert_eq!(
            std::fs::read_to_string(d.path().join("a/X.ts")).unwrap(),
            "x"
        );
        rename(&at, "a", "z").unwrap();
        assert!(d.path().join("z/X.ts").is_file());
        assert!(rename(&at, "z", "z/in").is_err());
        assert!(d.path().join("z/X.ts").is_file());
    }

    #[test]
    fn only_plain_paths_inside_the_project_are_changed() {
        let outer = tempfile::tempdir().unwrap();
        let dir = outer.path().join("p");
        std::fs::create_dir_all(dir.join(".git")).unwrap();
        std::fs::create_dir_all(dir.join("own/.codex")).unwrap();
        std::fs::write(dir.join("a"), "").unwrap();
        let home = dir.join("own");
        let at = Place {
            dir: &dir,
            home: &home,
            extra: &[],
        };
        for bad in [
            "",
            ".",
            "..",
            "../q",
            "/etc",
            ".git",
            ".git/config",
            ".GIT/x",
            "a/../b",
        ] {
            assert!(create(&at, bad, true).is_err(), "create {bad}");
            assert!(rename(&at, "a", bad).is_err(), "rename to {bad}");
            assert!(rename(&at, bad, "b").is_err(), "rename {bad}");
            assert!(duplicate(&at, bad).is_err(), "duplicate {bad}");
            assert!(trash(&at, bad).is_err(), "trash {bad}");
        }
        // A CLI's own settings, and a folder that holds them.
        for bad in ["own/.codex", "own"] {
            assert!(rename(&at, bad, "b").is_err(), "{bad}");
            assert!(trash(&at, bad).is_err(), "{bad}");
        }
        assert!(create(&at, "own/.codex/x", false).is_err());
        assert!(import(&at, "own/.codex", "x", b"").is_err());
        assert!(import(&at, "", "../x", b"").is_err());
        assert!(dir.join("own/.codex").is_dir() && dir.join("a").is_file());
    }

    #[test]
    fn copies_get_a_number_and_leave_links_out() {
        let d = tempfile::tempdir().unwrap();
        let at = place(d.path());
        std::fs::create_dir(d.path().join("src")).unwrap();
        std::fs::write(d.path().join("src/a.test.ts"), "a").unwrap();
        assert_eq!(duplicate(&at, "src/a.test.ts").unwrap(), "src/a.test 2.ts");
        assert_eq!(duplicate(&at, "src/a.test.ts").unwrap(), "src/a.test 3.ts");
        #[cfg(unix)]
        std::os::unix::fs::symlink("/etc", d.path().join("src/link")).unwrap();
        assert_eq!(duplicate(&at, "src").unwrap(), "src 2");
        assert!(d.path().join("src 2/a.test.ts").is_file());
        assert!(d.path().join("src 2/link").symlink_metadata().is_err());
        assert_eq!(import(&at, "src", "n.png", b"1").unwrap(), "src/n.png");
        assert_eq!(import(&at, "src", "n.png", b"2").unwrap(), "src/n 2.png");
        assert_eq!(import(&at, "", ".env", b"").unwrap(), ".env");
        assert_eq!(import(&at, "", ".env", b"").unwrap(), ".env 2");
        assert_eq!(std::fs::read(d.path().join("src/n.png")).unwrap(), b"1");
    }
}
