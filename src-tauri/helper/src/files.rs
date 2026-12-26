//! Project files for the Changes view's file tree: path checks that keep
//! every open and search inside the project folder and out of the CLIs'
//! private folders (rule 2).

use serde::{Deserialize, Serialize};
use std::io;
use std::path::{Path, PathBuf};

/// Why a project file can't be read or saved.
#[derive(Debug, thiserror::Error, Serialize, Deserialize)]
pub enum FileError {
    #[error("not a file of this project")]
    Outside,
    #[error("this file belongs to a CLI's own settings")]
    Private,
    #[error("file too large to preview")]
    TooLarge,
    #[error("file too large to save")]
    TooBig,
    #[error("the file changed on disk")]
    Changed,
    #[error("something with that name is already there")]
    Exists,
    #[error("not a text file")]
    NotText,
    #[error("not an image")]
    NotImage,
    #[error("not a PDF")]
    WrongKind,
    /// The file no longer holds what a reply left there.
    #[error("{0} changed since the reply")]
    Edited(String),
    #[error(transparent)]
    Io(
        #[from]
        #[serde(with = "said")]
        io::Error,
    ),
}

/// The system's errors go from a host to the app as what they say.
mod said {
    use serde::{Deserialize, Deserializer, Serializer};
    use std::io;

    pub fn serialize<S: Serializer>(e: &io::Error, s: S) -> Result<S::Ok, S::Error> {
        s.collect_str(e)
    }

    pub fn deserialize<'d, D: Deserializer<'d>>(d: D) -> Result<io::Error, D::Error> {
        String::deserialize(d).map(io::Error::other)
    }
}

/// `rel` under `dir`, if it is a relative path to an existing file or folder
/// that stays inside `dir` once links and `..` are resolved. Returns the
/// joined path (not the canonical one: on Windows that is a `\\?\` path some
/// apps can't open).
pub fn inside(dir: &Path, rel: &str) -> Option<PathBuf> {
    if Path::new(rel).is_absolute() {
        return None;
    }
    let joined = dir.join(rel);
    let full = joined.canonicalize().ok()?;
    full.starts_with(dir.canonicalize().ok()?).then_some(joined)
}

/// Whether `path` is in a folder where a CLI (or Nexum) keeps its own settings
/// and sign-in, or is one of the `.claude*` files in the home folder. Nexum
/// never reads or writes those, even when a project folder contains them.
/// `extra` are more such folders: Nexum's data folder and account folders.
pub fn is_private(path: &Path, home: &Path, extra: &[PathBuf]) -> bool {
    match path.canonicalize() {
        Ok(path) => private_canonical(&path, home, extra),
        Err(_) => true,
    }
}

/// The private folders, canonical: the CLIs' own, then `extra`. One that
/// doesn't exist yet is placed under the canonical home folder, so it still
/// compares right where home is behind a link (macOS `/var`).
fn private_roots(home: &Path, extra: &[PathBuf]) -> Vec<PathBuf> {
    let canon_home = canon(home);
    let canon = |p: &Path| {
        p.canonicalize().unwrap_or_else(|_| {
            p.strip_prefix(home)
                .map(|rel| canon_home.join(rel))
                .unwrap_or_else(|_| p.to_path_buf())
        })
    };
    [
        home.join(".claude"),
        home.join(".codex"),
        home.join(".gemini"),
        home.join(".config").join("opencode"),
        home.join(".local").join("share").join("opencode"),
    ]
    .iter()
    .chain(extra)
    .map(|r| canon(r))
    .collect()
}

/// `p` canonical, or as given when it doesn't exist.
fn canon(p: &Path) -> PathBuf {
    p.canonicalize().unwrap_or_else(|_| p.to_path_buf())
}

/// `is_private` for a path that is already canonical (or will be, once created).
fn private_canonical(path: &Path, home: &Path, extra: &[PathBuf]) -> bool {
    if private_roots(home, extra)
        .iter()
        .any(|r| path.starts_with(r))
    {
        return true;
    }
    path.parent() == Some(&canon(home))
        && path
            .file_name()
            .is_some_and(|n| n.to_string_lossy().starts_with(".claude"))
}

/// Git pathspecs that leave out every private folder (and the home `.claude*`
/// files) found inside `dir`, so a search never makes git read them.
pub fn private_within(dir: &Path, home: &Path, extra: &[PathBuf]) -> Vec<String> {
    let dir = canon(dir);
    // Pathspecs use `/` on every OS.
    let slash = |rel: &Path| {
        rel.components()
            .map(|c| c.as_os_str().to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join("/")
    };
    let mut out: Vec<String> = private_roots(home, extra)
        .iter()
        .filter_map(|r| r.strip_prefix(&dir).ok())
        .filter(|rel| !rel.as_os_str().is_empty())
        .map(|rel| format!(":(exclude,literal){}", slash(rel)))
        .collect();
    if let Ok(rel) = canon(home).strip_prefix(&dir) {
        let at = slash(rel);
        out.push(if at.is_empty() {
            ":(exclude,glob).claude*".into()
        } else {
            format!(":(exclude,glob){at}/.claude*")
        });
    }
    out
}

/// Resolves `rel` in `dir` for a read or a save, refusing private files.
pub fn resolve(
    dir: &Path,
    rel: &str,
    home: &Path,
    extra: &[PathBuf],
) -> Result<PathBuf, FileError> {
    let path = inside(dir, rel).ok_or(FileError::Outside)?;
    if is_private(&path, home, extra) {
        return Err(FileError::Private);
    }
    // A folder holding a private one: renaming or trashing it would take that along.
    let full = canon(&path);
    if private_roots(home, extra)
        .iter()
        .any(|r| r.starts_with(&full))
    {
        return Err(FileError::Private);
    }
    Ok(path)
}

/// The largest file the right panel previews (1 MiB).
pub const MAX_PREVIEW: u64 = 1024 * 1024;

/// A project file's text for the read-only preview: resolved like `resolve`
/// (inside `dir`, links followed, private files refused), at most
/// `MAX_PREVIEW` bytes and valid UTF-8.
pub fn read_text(
    dir: &Path,
    rel: &str,
    home: &Path,
    extra: &[PathBuf],
) -> Result<String, FileError> {
    let path = resolve(dir, rel, home, extra)?;
    let meta = std::fs::metadata(&path)?;
    if !meta.is_file() {
        return Err(FileError::NotText);
    }
    if meta.len() > MAX_PREVIEW {
        return Err(FileError::TooLarge);
    }
    String::from_utf8(std::fs::read(&path)?).map_err(|_| FileError::NotText)
}

/// `rel` in `dir` for a file or folder that isn't there yet: its folder must be inside `dir` and
/// not private, and its own name must be a plain one.
pub fn resolve_new(
    dir: &Path,
    rel: &str,
    home: &Path,
    extra: &[PathBuf],
) -> Result<PathBuf, FileError> {
    let rel = Path::new(rel);
    let (Some(parent), Some(name)) = (rel.parent(), rel.file_name()) else {
        return Err(FileError::Outside);
    };
    let parent = inside(dir, &parent.to_string_lossy()).ok_or(FileError::Outside)?;
    // Canonical folder and plain name: that is where it will be, so it can be checked before it is.
    if !parent.is_dir() {
        return Err(FileError::Outside);
    }
    if private_canonical(&canon(&parent).join(name), home, extra) {
        return Err(FileError::Private);
    }
    Ok(parent.join(name))
}

/// Saves a project file's text. `expected` is the text the caller last read or wrote: when the
/// file holds anything else by now (or is gone), nothing is written and the answer is `Changed`.
/// None saves whatever is there. Written in place, so links, permissions and owner stay.
pub fn save_text(
    dir: &Path,
    rel: &str,
    home: &Path,
    extra: &[PathBuf],
    text: &str,
    expected: Option<&str>,
) -> Result<(), FileError> {
    if text.len() as u64 > MAX_PREVIEW {
        return Err(FileError::TooBig);
    }
    // A dangling link is not "gone": writing through it would leave the folder.
    if dir.join(rel).symlink_metadata().is_err() {
        let path = resolve_new(dir, rel, home, extra)?;
        if expected.is_some() {
            return Err(FileError::Changed);
        }
        return Ok(std::fs::write(path, text)?);
    }
    let path = resolve(dir, rel, home, extra)?;
    if !path.is_file() {
        return Err(FileError::NotText);
    }
    if let Some(expected) = expected
        && std::fs::read(&path)? != expected.as_bytes()
    {
        return Err(FileError::Changed);
    }
    Ok(std::fs::write(path, text)?)
}

/// The largest image a Markdown preview shows (10 MiB).
pub const MAX_IMAGE: u64 = 10 * 1024 * 1024;

/// Extensions of the images a webview can show.
const IMAGE_EXTENSIONS: [&str; 9] = [
    "png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "bmp", "ico",
];

/// A project image's bytes for a Markdown preview: resolved like `resolve` (inside `dir`, links
/// followed, private files refused), an image by its extension, at most `MAX_IMAGE` bytes.
pub fn read_image(
    dir: &Path,
    rel: &str,
    home: &Path,
    extra: &[PathBuf],
) -> Result<Vec<u8>, FileError> {
    let path = resolve(dir, rel, home, extra)?;
    read_kind(&path, &IMAGE_EXTENSIONS, MAX_IMAGE, FileError::NotImage)
}

/// The largest PDF the file panel shows (64 MiB): pdf.js gets the whole file at once.
pub const MAX_PDF: u64 = 64 * 1024 * 1024;

/// A project PDF's bytes for the file panel's viewer, resolved and checked like `read_image`.
pub fn read_pdf(
    dir: &Path,
    rel: &str,
    home: &Path,
    extra: &[PathBuf],
) -> Result<Vec<u8>, FileError> {
    let path = resolve(dir, rel, home, extra)?;
    read_kind(&path, &["pdf"], MAX_PDF, FileError::WrongKind)
}

/// Extensions of the sound and video files a webview may play.
const MEDIA_EXTENSIONS: [&str; 14] = [
    "mp4", "m4v", "mov", "webm", "ogv", "mp3", "m4a", "aac", "wav", "ogg", "oga", "opus", "flac",
    "weba",
];

/// The largest sound or video the file panel plays (256 MiB): the webview gets all of it at once.
pub const MAX_MEDIA: u64 = 256 * 1024 * 1024;

/// The largest table or notebook shown without editing (50 MiB).
pub const MAX_TABLE: u64 = 50 * 1024 * 1024;

/// A project's sound or video, resolved and checked like `read_image`; or a table or
/// notebook too big to edit, or in an encoding `read_text` refuses.
pub fn read_data(
    dir: &Path,
    rel: &str,
    home: &Path,
    extra: &[PathBuf],
) -> Result<Vec<u8>, FileError> {
    let path = resolve(dir, rel, home, extra)?;
    match read_kind(
        &path,
        &["csv", "tsv", "ipynb"],
        MAX_TABLE,
        FileError::WrongKind,
    ) {
        Err(FileError::WrongKind) => {
            read_kind(&path, &MEDIA_EXTENSIONS, MAX_MEDIA, FileError::WrongKind)
        }
        read => read,
    }
}

/// `path`'s bytes when it is a file with one of `extensions` (any case) of at most `max` bytes;
/// `wrong` when it isn't that kind of file.
fn read_kind(
    path: &Path,
    extensions: &[&str],
    max: u64,
    wrong: FileError,
) -> Result<Vec<u8>, FileError> {
    let fits = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| extensions.contains(&e.to_ascii_lowercase().as_str()));
    let meta = std::fs::metadata(path)?;
    if !fits || !meta.is_file() {
        return Err(wrong);
    }
    if meta.len() > max {
        return Err(FileError::TooLarge);
    }
    Ok(std::fs::read(path)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// `read_text` on `rel` in `d`, with no private folders but the CLIs' own.
    fn read(d: &Path, rel: &str) -> Result<String, FileError> {
        let none: [PathBuf; 0] = [];
        read_text(d, rel, Path::new("/nonexistent-home"), &none)
    }

    /// `read_image` on `rel` in `d`, with no private folders but the CLIs' own.
    fn image(d: &Path, rel: &str) -> Result<Vec<u8>, FileError> {
        let none: [PathBuf; 0] = [];
        read_image(d, rel, Path::new("/nonexistent-home"), &none)
    }

    #[test]
    fn read_image_reads_a_project_image_by_its_extension() {
        let (_t, d) = setup();
        fs::write(d.join("logo.PNG"), [0x89, b'P', b'N', b'G']).unwrap();
        assert_eq!(image(&d, "logo.PNG").unwrap(), vec![0x89, b'P', b'N', b'G']);
    }

    #[test]
    fn read_image_refuses_other_files_big_images_and_paths_out_of_the_folder() {
        let (_t, d) = setup();
        assert!(matches!(image(&d, "src/a.ts"), Err(FileError::NotImage)));
        fs::write(d.join("big.png"), vec![0; MAX_IMAGE as usize + 1]).unwrap();
        assert!(matches!(image(&d, "big.png"), Err(FileError::TooLarge)));
        assert!(matches!(
            image(&d, "../outside.png"),
            Err(FileError::Outside)
        ));
    }

    #[test]
    fn read_data_reads_tables_and_media_and_refuses_other_files() {
        let (_t, d) = setup();
        let none: [PathBuf; 0] = [];
        let data = |rel: &str| read_data(&d, rel, Path::new("/nonexistent-home"), &none);
        fs::write(d.join("a.CSV"), b"a,\xe9").unwrap();
        fs::write(d.join("a.mp4"), b"film").unwrap();
        assert_eq!(data("a.CSV").unwrap(), b"a,\xe9");
        assert_eq!(data("a.mp4").unwrap(), b"film");
        assert!(matches!(data("src/a.ts"), Err(FileError::WrongKind)));
        assert!(matches!(data("../outside.mp4"), Err(FileError::Outside)));
        let big = fs::File::create(d.join("big.csv")).unwrap();
        big.set_len(MAX_TABLE + 1).unwrap();
        assert!(matches!(data("big.csv"), Err(FileError::TooLarge)));
    }

    #[test]
    fn read_pdf_reads_a_project_pdf_and_refuses_other_files() {
        let (_t, d) = setup();
        let none: [PathBuf; 0] = [];
        let home = Path::new("/nonexistent-home");
        fs::write(d.join("spec.PDF"), b"%PDF-1.7").unwrap();
        assert_eq!(read_pdf(&d, "spec.PDF", home, &none).unwrap(), b"%PDF-1.7");
        assert!(matches!(
            read_pdf(&d, "src/a.ts", home, &none),
            Err(FileError::WrongKind)
        ));
        assert!(matches!(
            read_pdf(&d, "../outside.pdf", home, &none),
            Err(FileError::Outside)
        ));
    }

    #[test]
    fn read_text_reads_a_project_file() {
        let (_t, d) = setup();
        assert_eq!(read(&d, "src/a.ts").unwrap(), "let a = 1;\n");
    }

    #[test]
    fn read_text_refuses_dot_dot_and_absolute_paths() {
        let (_t, d) = setup();
        assert!(matches!(
            read(&d, "../outside.txt"),
            Err(FileError::Outside)
        ));
        let abs = d.join("src/a.ts").to_string_lossy().into_owned();
        assert!(matches!(read(&d, &abs), Err(FileError::Outside)));
    }

    #[cfg(unix)]
    #[test]
    fn read_text_refuses_a_link_out_of_the_folder() {
        let (t, d) = setup();
        std::os::unix::fs::symlink(t.path().join("outside.txt"), d.join("link.txt")).unwrap();
        assert!(matches!(read(&d, "link.txt"), Err(FileError::Outside)));
    }

    #[test]
    fn read_text_refuses_big_and_binary_files() {
        let (_t, d) = setup();
        fs::write(d.join("big.txt"), vec![b'a'; MAX_PREVIEW as usize + 1]).unwrap();
        assert!(matches!(read(&d, "big.txt"), Err(FileError::TooLarge)));
        fs::write(d.join("bin.dat"), [0xff, 0xfe, 0x00, 0x01]).unwrap();
        assert!(matches!(read(&d, "bin.dat"), Err(FileError::NotText)));
        assert!(
            matches!(read(&d, "src"), Err(FileError::NotText)),
            "a folder is no text"
        );
    }

    /// `save_text` on `rel` in `d`, with no private folders but the CLIs' own.
    fn save(d: &Path, rel: &str, text: &str, expected: Option<&str>) -> Result<(), FileError> {
        let none: [PathBuf; 0] = [];
        save_text(
            d,
            rel,
            Path::new("/nonexistent-home"),
            &none,
            text,
            expected,
        )
    }

    #[test]
    fn a_save_replaces_only_the_text_it_was_based_on() {
        let (_t, d) = setup();
        save(&d, "src/a.ts", "let a = 2;\n", Some("let a = 1;\n")).unwrap();
        assert_eq!(read(&d, "src/a.ts").unwrap(), "let a = 2;\n");
        // An agent wrote since: its text stays until the user says otherwise.
        fs::write(d.join("src/a.ts"), "agent").unwrap();
        assert!(matches!(
            save(&d, "src/a.ts", "mine", Some("let a = 2;\n")),
            Err(FileError::Changed)
        ));
        assert_eq!(read(&d, "src/a.ts").unwrap(), "agent");
        save(&d, "src/a.ts", "mine", None).unwrap();
        assert_eq!(read(&d, "src/a.ts").unwrap(), "mine");
    }

    #[test]
    fn a_file_that_is_gone_is_a_change_and_comes_back_only_when_asked() {
        let (_t, d) = setup();
        fs::remove_file(d.join("src/a.ts")).unwrap();
        let gone = save(&d, "src/a.ts", "mine", Some("let a = 1;\n"));
        assert!(matches!(gone, Err(FileError::Changed)));
        save(&d, "src/a.ts", "mine", None).unwrap();
        assert_eq!(read(&d, "src/a.ts").unwrap(), "mine");
    }

    #[test]
    fn a_save_stays_in_the_folder_and_out_of_private_ones() {
        let (t, d) = setup();
        for bad in ["../outside.txt", "../new.txt", "missing/a.ts", ".."] {
            assert!(matches!(save(&d, bad, "x", None), Err(FileError::Outside)));
        }
        assert!(matches!(
            save(&d, "src", "x", None),
            Err(FileError::NotText)
        ));
        let big = "a".repeat(MAX_PREVIEW as usize + 1);
        assert!(matches!(
            save(&d, "src/a.ts", &big, None),
            Err(FileError::TooBig)
        ));
        // A project at the home folder: a CLI's files can't be made either.
        let home = t.path();
        fs::create_dir_all(home.join(".codex")).unwrap();
        let none: [PathBuf; 0] = [];
        for private in [".codex/new.toml", ".claude.json"] {
            let made = save_text(home, private, home, &none, "x", None);
            assert!(matches!(made, Err(FileError::Private)), "{private}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_save_does_not_follow_a_link_out_of_the_folder() {
        let (t, d) = setup();
        std::os::unix::fs::symlink(t.path().join("not-yet.txt"), d.join("link.txt")).unwrap();
        assert!(matches!(
            save(&d, "link.txt", "x", None),
            Err(FileError::Outside)
        ));
        assert!(!t.path().join("not-yet.txt").exists());
    }

    /// A temp folder with a `project` folder holding `src/a.ts`, and a file beside it.
    fn setup() -> (tempfile::TempDir, PathBuf) {
        let t = tempfile::tempdir().unwrap();
        let d = t.path().join("project");
        fs::create_dir_all(d.join("src")).unwrap();
        fs::write(d.join("src/a.ts"), "let a = 1;\n").unwrap();
        fs::write(t.path().join("outside.txt"), "").unwrap();
        (t, d)
    }

    #[test]
    fn inside_keeps_paths_in_the_folder() {
        let (_t, d) = setup();
        assert_eq!(inside(&d, "src/a.ts"), Some(d.join("src/a.ts")));
        assert!(inside(&d, "../outside.txt").is_none());
        assert!(inside(&d, "missing.ts").is_none());
        let abs = d.join("src/a.ts").to_string_lossy().into_owned();
        assert!(inside(&d, &abs).is_none(), "absolute paths are refused");
    }

    #[test]
    fn cli_folders_and_home_claude_files_are_private() {
        let t = tempfile::tempdir().unwrap();
        let home = t.path();
        for f in [
            ".claude/settings.json",
            ".codex/config.toml",
            "data/db",
            "code/a.ts",
        ] {
            fs::create_dir_all(home.join(f).parent().unwrap()).unwrap();
            fs::write(home.join(f), "").unwrap();
        }
        fs::write(home.join(".claude.json"), "").unwrap();
        let extra = [home.join("data")];
        // A project at the home folder still can't reach them.
        let private =
            |rel: &str| matches!(resolve(home, rel, home, &extra), Err(FileError::Private));
        assert!(private(".claude/settings.json"));
        assert!(private(".codex/config.toml"));
        assert!(private(".claude.json"));
        assert!(private("data/db"));
        assert!(resolve(home, "code/a.ts", home, &extra).is_ok());
    }

    #[test]
    fn a_folder_holding_a_private_one_is_private_too() {
        let t = tempfile::tempdir().unwrap();
        let home = t.path();
        fs::create_dir_all(home.join(".config/opencode")).unwrap();
        fs::create_dir_all(home.join(".config/other")).unwrap();
        let none: [PathBuf; 0] = [];
        // Trashing or renaming `.config` would take OpenCode's folder along.
        assert!(matches!(
            resolve(home, ".config", home, &none),
            Err(FileError::Private)
        ));
        assert!(resolve(home, ".config/other", home, &none).is_ok());
        assert_eq!(
            private_within(home, home, &none).len(),
            6,
            "5 CLI roots + home .claude* files"
        );
    }
}
