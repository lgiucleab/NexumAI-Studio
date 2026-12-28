//! Chat attachments: images, PDF and text files the user attaches to a message. Any other file is
//! not copied: the message says where it is, and the agent opens it there.
//! On send they are checked (type, size, count) and copied into Nexum's data
//! folder, so the chat keeps showing them and pasted images get a file. Only
//! files inside that folder can be read back for display.

use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// Most attachments in one message.
pub const MAX_COUNT: usize = 100;
/// Size limits in bytes, from Claude's own limits.
pub const MAX_IMAGE: u64 = 5 * 1024 * 1024;
pub const MAX_PDF: u64 = 32 * 1024 * 1024;
pub const MAX_TEXT: u64 = 1024 * 1024;
/// All the images of one message together.
const MAX_IMAGES: usize = 80 * 1024 * 1024;
/// What sealing adds to a staged file, at most.
const SEAL: u64 = 64;

/// Where an attachment comes from: a file the user picked or dropped, or
/// bytes they pasted (a screenshot has no file).
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
#[serde(deny_unknown_fields)] // A command input: a wrong key fails instead of being dropped.
pub enum AttachmentSource {
    Path { path: PathBuf },
    Bytes { name: String, bytes: Vec<u8> },
}

/// A saved attachment, as stored on the user message. `path` is the copy in
/// Nexum's data folder; it is left out of sync, so other devices get none.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
pub struct AttachmentRef {
    pub name: String,
    pub mime: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<PathBuf>,
}

/// Why an attachment can't be used.
#[derive(Debug, thiserror::Error)]
pub enum AttachmentError {
    #[error("not a picture, PDF or text file: {0}")]
    Type(String),
    #[error("{0} is too big")]
    TooBig(String),
    #[error("at most {MAX_COUNT} files per message")]
    TooMany,
    #[error("the images are over 80 MB together")]
    TooMuch,
    #[error("only images, PDF and text can go to an SSH host: {0}")]
    Remote(String),
    #[error("not an attachment of Nexum")]
    Outside,
    #[error("{0} was moved or deleted")]
    Missing(String),
    #[error(transparent)]
    Io(#[from] io::Error),
}

impl AttachmentError {
    /// The code the frontend translates.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Type(_) => "attachment.type",
            Self::TooBig(_) => "attachment.too_big",
            Self::TooMany => "attachment.too_many",
            Self::TooMuch => "attachment.too_much",
            Self::Remote(_) => "attachment.remote",
            Self::Outside => "attachment.outside",
            Self::Missing(_) => "attachment.missing",
            Self::Io(_) => "attachment.failed",
        }
    }
}

/// Paths the file picker returned. Only these can be sent from disk, so the
/// webview can't name a file the user didn't pick. They stay allowed, so a
/// failed send can be retried.
#[derive(Default)]
pub struct Picked(std::sync::Mutex<std::collections::HashSet<PathBuf>>);

impl Picked {
    /// Records paths the user picked.
    pub fn grant(&self, paths: Vec<PathBuf>) {
        self.0.lock().unwrap().extend(paths);
    }

    /// Checks that every path source was picked.
    pub fn check(&self, sources: &[AttachmentSource]) -> Result<(), AttachmentError> {
        let set = self.0.lock().unwrap();
        let paths: Vec<&PathBuf> = sources
            .iter()
            .filter_map(|s| match s {
                AttachmentSource::Path { path } => Some(path),
                AttachmentSource::Bytes { .. } => None,
            })
            .collect();
        if paths.iter().all(|p| set.contains(*p)) {
            Ok(())
        } else {
            Err(AttachmentError::Outside)
        }
    }
}

/// The MIME type for a file name with a type of its own, by extension. The others are plain text or
/// opened where they are (see [`split`]).
pub fn mime_of(name: &str) -> Option<&'static str> {
    let ext = Path::new(name).extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "md" => "text/markdown",
        "pdf" => "application/pdf",
        _ => return None,
    })
}

/// The size limit for a MIME type.
fn limit(mime: &str) -> u64 {
    match mime {
        "application/pdf" => MAX_PDF,
        "text/markdown" => MAX_TEXT,
        _ => MAX_IMAGE,
    }
}

/// Whether the contents match the type the name claims, so a renamed file
/// isn't sent to a CLI as something it isn't.
fn contents_match(mime: &str, b: &[u8]) -> bool {
    match mime {
        "image/png" => b.starts_with(b"\x89PNG"),
        "image/jpeg" => b.starts_with(&[0xFF, 0xD8, 0xFF]),
        "image/gif" => b.starts_with(b"GIF8"),
        "image/webp" => b.len() >= 12 && &b[..4] == b"RIFF" && &b[8..12] == b"WEBP",
        "application/pdf" => b.starts_with(b"%PDF"),
        "text/markdown" => std::str::from_utf8(b).is_ok(),
        _ => false,
    }
}

/// Whether the contents are text an agent can read in the message.
fn is_text(b: &[u8]) -> bool {
    !b.contains(&0) && std::str::from_utf8(b).is_ok()
}

/// Whether a file of this name is known to hold passwords or keys.
fn holds_secrets(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    let sample = ["example", "sample", "template"];
    let ext = Path::new(&name).extension().and_then(|e| e.to_str());
    (name.starts_with(".env") && !sample.iter().any(|s| name.ends_with(s)))
        || (name.starts_with("id_") && ext.is_none())
        || [".netrc", "_netrc", ".npmrc", ".pypirc", ".pgpass"].contains(&name.as_str())
        || name.contains("credentials")
        || ext.is_some_and(|e| {
            ["pem", "key", "ppk", "p12", "pfx", "jks", "keystore", "kdbx"].contains(&e)
        })
}

/// Whether a file may never be sent or named to an agent (rule 2): one in a CLI's or this app's own
/// folder (`private`), one that holds passwords or keys, or one of a program's hidden folder in the
/// home folder, where the other CLIs keep their sign-in. What the user pasted is staged in the
/// app's folder and may go.
pub fn blocked(path: &Path, data_dir: &Path, home: &Path, private: &[PathBuf]) -> bool {
    if path.starts_with(data_dir.join("attachments").join("staging")) {
        return false;
    }
    let Ok(full) = path.canonicalize() else {
        return true;
    };
    let name = full.file_name().unwrap_or_default().to_string_lossy();
    if crate::files::is_private(path, home, private) || holds_secrets(&name) {
        return true;
    }
    // Pictures, PDF and Markdown hold no sign-in, and could always be sent.
    let hidden = |p: &Path| {
        let first = p
            .components()
            .next()
            .map(|c| c.as_os_str().to_string_lossy());
        first.is_some_and(|f| f.starts_with('.') || f == "AppData")
    };
    let home = home.canonicalize().unwrap_or_else(|_| home.to_path_buf());
    mime_of(&name).is_none() && full.strip_prefix(&home).is_ok_and(hidden)
}

/// Whether a file is left where it is: one that is neither a picture, a PDF nor a short text.
pub fn in_place(path: &Path) -> Result<bool, AttachmentError> {
    let name = path.to_string_lossy();
    if mime_of(&name).is_some() {
        return Ok(false);
    }
    let meta = fs::metadata(path)?;
    if !meta.is_file() {
        return Err(AttachmentError::Type(name.into_owned()));
    }
    // Size first, so a huge file is never read into memory.
    if meta.len() > MAX_TEXT + SEAL {
        return Ok(true);
    }
    let bytes = crate::sealed::read(path)?;
    Ok(bytes.len() as u64 > MAX_TEXT || !is_text(&bytes))
}

/// Takes the files that are left where they are out of `sources`, checked like the others. They can
/// not go to an agent on another computer (`remote`).
pub fn split(
    sources: Vec<AttachmentSource>,
    remote: bool,
    blocked: &dyn Fn(&Path) -> bool,
) -> Result<(Vec<AttachmentSource>, Vec<PathBuf>), AttachmentError> {
    if sources.len() > MAX_COUNT {
        return Err(AttachmentError::TooMany);
    }
    let (mut copied, mut left) = (Vec::new(), Vec::new());
    for source in sources {
        match source {
            AttachmentSource::Path { path } if path.exists() => {
                if blocked(&path) {
                    return Err(AttachmentError::Outside);
                }
                if !in_place(&path)? {
                    copied.push(AttachmentSource::Path { path });
                } else if remote {
                    return Err(AttachmentError::Remote(path.to_string_lossy().into_owned()));
                } else {
                    left.push(path);
                }
            }
            // A missing one: `save` says so.
            other => copied.push(other),
        }
    }
    Ok((copied, left))
}

/// Checks a file's name, size and contents; returns its bare file name (a
/// pasted name can't point elsewhere) and its type.
fn check(name: &str, bytes: &[u8]) -> Result<(String, &'static str), AttachmentError> {
    let name = Path::new(name)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default()
        .to_string();
    if holds_secrets(&name) {
        return Err(AttachmentError::Outside);
    }
    let Some(mime) = mime_of(&name) else {
        let fits = bytes.len() as u64 <= MAX_TEXT && is_text(bytes);
        return match fits {
            true => Ok((name, "text/plain")),
            false => Err(AttachmentError::Type(name)),
        };
    };
    if bytes.len() as u64 > limit(mime) {
        return Err(AttachmentError::TooBig(name));
    }
    if !contents_match(mime, bytes) {
        return Err(AttachmentError::Type(name));
    }
    Ok((name, mime))
}

/// Decodes `%XX` escapes (the frontend's `encodeURIComponent`); a broken
/// escape is kept as it is.
pub fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = b
            .get(i + 1..i + 3)
            .and_then(|h| std::str::from_utf8(h).ok());
        match (b[i], hex.and_then(|h| u8::from_str_radix(h, 16).ok())) {
            (b'%', Some(v)) => {
                out.push(v);
                i += 3;
            }
            (c, _) => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Writes pasted or dropped bytes into `dir` (the staging folder) after the
/// same checks as [`save`], so they can then be sent like a picked file.
pub fn stage(dir: &Path, name: &str, bytes: &[u8]) -> Result<PathBuf, AttachmentError> {
    let (name, _) = check(name, bytes)?;
    let folder = dir.join(uuid::Uuid::now_v7().to_string());
    fs::create_dir_all(&folder)?;
    let path = folder.join(name);
    crate::sealed::write(&path, bytes)?;
    Ok(path)
}

/// Checks every source, then copies them into `dir` (created if needed).
/// `blocked` says which paths may never be read (CLI settings and sign-in
/// folders). Nothing is written unless every source passes; a failed write
/// removes what was already written.
pub fn save(
    dir: &Path,
    sources: &[AttachmentSource],
    blocked: &dyn Fn(&Path) -> bool,
) -> Result<Vec<AttachmentRef>, AttachmentError> {
    if sources.len() > MAX_COUNT {
        return Err(AttachmentError::TooMany);
    }
    let mut checked = Vec::with_capacity(sources.len());
    for source in sources {
        let (name, bytes) = match source {
            AttachmentSource::Path { path } => {
                let name = path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or_default()
                    .to_string();
                // Checked first: a missing file would otherwise look "blocked".
                if !path.exists() {
                    return Err(AttachmentError::Missing(name));
                }
                if blocked(path) {
                    return Err(AttachmentError::Outside);
                }
                // Size first, so a huge file is never read into memory.
                if fs::metadata(path)?.len() > mime_of(&name).map_or(MAX_TEXT, limit) + SEAL {
                    return Err(AttachmentError::TooBig(name));
                }
                // A staged paste is sealed; a file the user picked is plain.
                (name, crate::sealed::read(path)?)
            }
            AttachmentSource::Bytes { name, bytes } => (name.clone(), bytes.clone()),
        };
        let (name, mime) = check(&name, &bytes)?;
        checked.push((name, mime, bytes));
    }
    let images = checked.iter().filter(|(_, m, _)| m.starts_with("image/"));
    if images.map(|(_, _, b)| b.len()).sum::<usize>() > MAX_IMAGES {
        return Err(AttachmentError::TooMuch);
    }
    fs::create_dir_all(dir)?;
    let mut saved = Vec::with_capacity(checked.len());
    for (name, mime, bytes) in checked {
        // Each copy in its own folder, so it keeps the user's exact file name.
        let path = dir.join(uuid::Uuid::now_v7().to_string()).join(&name);
        let written = fs::create_dir(path.parent().expect("has a folder"))
            .and_then(|()| crate::sealed::write(&path, &bytes));
        if let Err(e) = written {
            remove(&saved);
            return Err(e.into());
        }
        saved.push(AttachmentRef {
            name,
            mime: mime.to_string(),
            path: Some(path),
        });
    }
    Ok(saved)
}

/// Removes saved copies (a send that failed after saving).
pub fn remove(saved: &[AttachmentRef]) {
    for p in saved.iter().filter_map(|a| a.path.as_ref()) {
        let _ = fs::remove_file(p);
        if let Some(folder) = p.parent() {
            let _ = fs::remove_dir(folder);
        }
    }
}

/// Reads a saved attachment for display: only inside `<data_dir>/attachments`,
/// checked on the canonical path so `..` and links can't leave it.
pub fn read(data_dir: &Path, path: &Path) -> Result<Vec<u8>, AttachmentError> {
    // No folder yet: nothing in it either.
    let root = data_dir
        .join("attachments")
        .canonicalize()
        .map_err(|_| AttachmentError::Outside)?;
    let full = path.canonicalize().map_err(|_| AttachmentError::Outside)?;
    if !full.starts_with(&root) {
        return Err(AttachmentError::Outside);
    }
    Ok(crate::sealed::read(&full)?)
}

/// A picked image's bytes, for its thumbnail before it is sent. The caller checks it was picked.
pub fn read_picked(path: &Path) -> Result<Vec<u8>, AttachmentError> {
    let name = path.to_string_lossy();
    if !mime_of(&name).is_some_and(|m| m.starts_with("image/")) {
        return Err(AttachmentError::Type(name.into_owned()));
    }
    if fs::metadata(path)?.len() > MAX_IMAGE {
        return Err(AttachmentError::TooBig(name.into_owned()));
    }
    Ok(fs::read(path)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nrest";
    const PDF: &[u8] = b"%PDF-1.4 rest";

    /// A source of pasted bytes.
    fn bytes(name: &str, b: &[u8]) -> AttachmentSource {
        AttachmentSource::Bytes {
            name: name.into(),
            bytes: b.to_vec(),
        }
    }
    const OPEN: &dyn Fn(&Path) -> bool = &|_| false;

    #[test]
    fn only_a_picked_file_that_is_a_small_image_has_a_thumbnail() {
        let d = tempfile::tempdir().unwrap();
        let (png, md) = (d.path().join("a.png"), d.path().join("a.md"));
        fs::write(&png, PNG).unwrap();
        fs::write(&md, "# hi").unwrap();
        assert_eq!(read_picked(&png).unwrap(), PNG);
        assert!(matches!(read_picked(&md), Err(AttachmentError::Type(_))));
        fs::write(&png, vec![0; MAX_IMAGE as usize + 1]).unwrap();
        assert!(matches!(read_picked(&png), Err(AttachmentError::TooBig(_))));
    }

    #[test]
    fn saves_paths_and_bytes_with_their_mime() {
        let t = tempfile::tempdir().unwrap();
        let src = t.path().join("notes.md");
        fs::write(&src, "# hi").unwrap();
        let dir = t.path().join("att");
        let saved = save(
            &dir,
            &[
                AttachmentSource::Path { path: src },
                bytes("shot.png", PNG),
                bytes("a.pdf", PDF),
            ],
            OPEN,
        )
        .unwrap();
        let mimes: Vec<_> = saved.iter().map(|a| a.mime.as_str()).collect();
        assert_eq!(mimes, ["text/markdown", "image/png", "application/pdf"]);
        for a in &saved {
            assert!(a.path.as_ref().unwrap().starts_with(&dir));
        }
        let png = saved[1].path.as_ref().unwrap();
        // Encrypted on disk, the original through `sealed::read`.
        assert_ne!(fs::read(png).unwrap(), PNG);
        assert_eq!(crate::sealed::read(png).unwrap(), PNG);
    }

    #[test]
    fn refuses_wrong_type_too_big_and_too_many() {
        let t = tempfile::tempdir().unwrap();
        let code = |s: &[AttachmentSource]| save(t.path(), s, OPEN).unwrap_err().code();
        assert_eq!(code(&[bytes("a.docx", b"PK\x03\0")]), "attachment.type");
        // A PNG name with other contents is refused too.
        assert_eq!(code(&[bytes("a.png", b"not an image")]), "attachment.type");
        let big = [PNG, &vec![0; MAX_IMAGE as usize][..]].concat();
        assert_eq!(code(&[bytes("big.png", &big)]), "attachment.too_big");
        let many: Vec<_> = (0..=MAX_COUNT)
            .map(|i| bytes(&format!("{i}.png"), PNG))
            .collect();
        assert_eq!(code(&many), "attachment.too_many");
    }

    #[test]
    fn staged_bytes_become_a_checked_file() {
        let t = tempfile::tempdir().unwrap();
        let path = stage(t.path(), "../shot.png", PNG).unwrap();
        // Only the file name is kept, inside the staging folder.
        assert!(path.starts_with(t.path()));
        assert_eq!(path.file_name().unwrap(), "shot.png");
        assert_ne!(fs::read(&path).unwrap(), PNG);
        assert_eq!(crate::sealed::read(&path).unwrap(), PNG);
        let code = |name: &str, b: &[u8]| stage(t.path(), name, b).unwrap_err().code();
        assert_eq!(code("a.docx", b"PK\x03\0"), "attachment.type");
        assert_eq!(code("a.png", b"not png"), "attachment.type");
        let big = [PNG, &vec![0; MAX_IMAGE as usize][..]].concat();
        assert_eq!(code("big.png", &big), "attachment.too_big");
    }

    #[test]
    fn a_pasted_file_can_be_sent_though_the_data_folder_is_private() {
        let t = tempfile::tempdir().unwrap();
        let data = t.path().join("data");
        let staged = stage(&data.join("attachments/staging"), "shot.png", PNG).unwrap();
        let source = [AttachmentSource::Path { path: staged }];
        let private = |p: &Path| blocked(p, &data, t.path(), std::slice::from_ref(&data));
        save(&data.join("attachments/c1"), &source, &private).unwrap();
    }

    #[test]
    fn text_goes_in_the_message_and_other_files_stay_where_they_are() {
        let t = tempfile::tempdir().unwrap();
        let put = |name: &str, b: &[u8]| {
            let path = t.path().join(name);
            fs::write(&path, b).unwrap();
            AttachmentSource::Path { path }
        };
        let long = vec![b'a'; MAX_TEXT as usize + 1];
        let files = || {
            vec![
                put("orders.csv", b"a,b"),
                put("Makefile", b"all:"),
                put("report.xlsx", b"PK\x03\x04\0"),
                put("server.log", &long),
            ]
        };
        let (copied, left) = split(files(), false, OPEN).unwrap();
        let names: Vec<_> = left.iter().map(|p| p.file_name().unwrap()).collect();
        assert_eq!(names, ["report.xlsx", "server.log"]);
        let saved = save(&t.path().join("att"), &copied, OPEN).unwrap();
        assert!(saved.iter().all(|a| a.mime == "text/plain"));
        assert_eq!(saved.len(), 2);
        let code = |r: Result<(Vec<AttachmentSource>, Vec<PathBuf>), AttachmentError>| {
            r.err().unwrap().code()
        };
        assert_eq!(code(split(files(), true, OPEN)), "attachment.remote");
        assert_eq!(code(split(files(), false, &|_| true)), "attachment.outside");
    }

    #[test]
    fn a_file_with_passwords_or_keys_is_blocked() {
        let t = tempfile::tempdir().unwrap();
        let (home, data, account) = (
            t.path().join("home"),
            t.path().join("data"),
            t.path().join("work-account"),
        );
        let no = |rel: &str| {
            let path = t.path().join(rel);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, "x").unwrap();
            blocked(&path, &data, &home, &[data.clone(), account.clone()])
        };
        for rel in [
            "home/.ssh/config",
            "home/.some-cli/sign-in",
            "home/web/.env.local",
            "home/web/server.pem",
            "home/web/id_ed25519",
            "work-account/settings",
            "data/app.db",
        ] {
            assert!(no(rel), "{rel}");
        }
        for rel in [
            "home/web/a.csv",
            "home/web/.env.example",
            "home/.pics/a.png",
        ] {
            assert!(!no(rel), "{rel}");
        }
        let pasted = stage(t.path(), ".env", b"KEY=1").unwrap_err();
        assert_eq!(pasted.code(), "attachment.outside");
    }

    #[test]
    fn percent_decode_reads_encoded_names() {
        assert_eq!(percent_decode("my%20notes%20%231.md"), "my notes #1.md");
        assert_eq!(percent_decode("caf%C3%A9.png"), "café.png");
        assert_eq!(percent_decode("100%.png"), "100%.png");
    }

    #[test]
    fn a_moved_file_says_so() {
        let t = tempfile::tempdir().unwrap();
        let gone = AttachmentSource::Path {
            path: t.path().join("gone.png"),
        };
        // Not "a CLI's settings folder": the file just isn't there any more.
        let err = save(t.path(), &[gone], &|_| true).unwrap_err();
        assert_eq!(err.code(), "attachment.missing");
    }

    #[test]
    fn blocked_paths_are_refused() {
        let t = tempfile::tempdir().unwrap();
        let src = t.path().join("CLAUDE.md");
        fs::write(&src, "x").unwrap();
        let err = save(t.path(), &[AttachmentSource::Path { path: src }], &|_| true);
        assert_eq!(err.unwrap_err().code(), "attachment.outside");
    }

    #[test]
    fn same_name_twice_keeps_both_with_their_own_name() {
        let t = tempfile::tempdir().unwrap();
        let saved = save(
            t.path(),
            &[bytes("shot.png", PNG), bytes("shot.png", PNG)],
            OPEN,
        )
        .unwrap();
        assert_ne!(saved[0].path, saved[1].path);
        // The CLI sees the user's file name, not a renamed copy.
        for a in &saved {
            assert_eq!(a.path.as_ref().unwrap().file_name().unwrap(), "shot.png");
        }
    }

    #[test]
    fn failed_send_leaves_no_copies() {
        let t = tempfile::tempdir().unwrap();
        let dir = t.path().join("att");
        let big = [PDF, &vec![0; MAX_PDF as usize][..]].concat();
        assert!(save(&dir, &[bytes("ok.png", PNG), bytes("big.pdf", &big)], OPEN).is_err());
        assert!(!dir.exists() || fs::read_dir(&dir).unwrap().next().is_none());
        // And copies of a send that failed later can be removed.
        let saved = save(&dir, &[bytes("ok.png", PNG)], OPEN).unwrap();
        remove(&saved);
        assert!(!saved[0].path.as_ref().unwrap().exists());
    }

    #[test]
    fn only_picked_paths_can_be_sent() {
        let picked = Picked::default();
        let path = |p: &str| AttachmentSource::Path { path: p.into() };
        picked.grant(vec!["/u/a.png".into()]);
        let err = picked
            .check(&[path("/u/a.png"), path("/u/s.pdf")])
            .unwrap_err();
        assert_eq!(err.code(), "attachment.outside");
        picked
            .check(&[path("/u/a.png"), bytes("p.png", PNG)])
            .unwrap();
        // Still allowed: a failed send can be retried.
        picked.check(&[path("/u/a.png")]).unwrap();
    }

    #[test]
    fn read_refuses_paths_outside_the_folder() {
        let t = tempfile::tempdir().unwrap();
        let att = t.path().join("attachments/s1");
        fs::create_dir_all(&att).unwrap();
        fs::write(att.join("a.png"), PNG).unwrap();
        fs::write(t.path().join("secret.txt"), "x").unwrap();
        assert_eq!(read(t.path(), &att.join("a.png")).unwrap(), PNG);
        let up = att.join("../../secret.txt");
        assert_eq!(
            read(t.path(), &up).unwrap_err().code(),
            "attachment.outside"
        );
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(t.path().join("secret.txt"), att.join("link.png")).unwrap();
            let err = read(t.path(), &att.join("link.png")).unwrap_err();
            assert_eq!(err.code(), "attachment.outside");
        }
    }
}
