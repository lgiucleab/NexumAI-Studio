//! Shared skills (Phase 4 §6.7.7): one skill's files behind a link on our server, which anyone
//! who has it can read and its owner can take back. What is sent is exactly what was shown before
//! (`digest`), and a skill from a link is checked here again, whatever the server says: it can
//! only write new files in a new folder of the account's skills.
//! The rules for names and paths are Orca's (https://github.com/stablyai/orca), MIT,
//! Copyright (c) 2026 Lovecast Inc.

use super::skills;
use crate::adapters::AccountRef;
use crate::commands::ApiError;
use crate::sync::SyncError;
use crate::sync::auth::AppAuth;
use crate::sync::call::call;
use aws_lc_rs::digest;
use base64::{Engine, engine::general_purpose::STANDARD as B64};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

/// Most files, and bytes of all of them, one skill may have (the server's limits).
const MAX_FILES: usize = 100;
const MAX_BYTES: u64 = 1024 * 1024;
/// Endings of files an agent would run.
const SCRIPTS: [&str; 13] = [
    "sh", "bash", "zsh", "fish", "py", "js", "mjs", "cjs", "ts", "rb", "pl", "ps1", "bat",
];

/// One file as it travels.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SharedFile {
    /// Its path in the skill's folder, with `/`.
    pub path: String,
    /// It may be run (the executable bit, on macOS and Linux).
    pub run: bool,
    /// Its bytes in base64.
    pub data: String,
}

/// A skill as it travels.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SharedSkill {
    pub name: String,
    pub description: String,
    pub files: Vec<SharedFile>,
}

/// One file as shown before sharing or adding.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct SkillFile {
    pub path: String,
    /// An agent may run it.
    pub script: bool,
    /// None when it isn't text.
    pub text: Option<String>,
}

/// A skill as shown before sharing or adding.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct SkillPreview {
    pub name: String,
    pub description: String,
    pub files: Vec<SkillFile>,
    /// What the answer is about: sharing or adding anything else is refused.
    pub digest: String,
}

/// A link of the user's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SkillLink {
    pub id: String,
    pub name: String,
    pub url: String,
    #[specta(type = i32)]
    pub created_at: i64,
}

/// Why a skill wasn't shared or added.
#[derive(Debug, thiserror::Error)]
pub enum ShareError {
    #[error("not a skill link")]
    Link,
    #[error("no skill there")]
    Gone,
    #[error("the skill has a name or a file this can't hold: {0}")]
    Unfit(String),
    #[error("more than {MAX_FILES} files or 1 MB")]
    TooBig,
    #[error("the skill changed since it was shown")]
    Changed,
    #[error("a skill named {0} is already there")]
    Exists(String),
    #[error("this CLI has no skills folder")]
    NoFolder,
    #[error("too many links")]
    TooMany,
    #[error("not signed in")]
    SignIn,
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Server(SyncError),
}

impl From<SyncError> for ShareError {
    fn from(e: SyncError) -> Self {
        match e {
            SyncError::Unauthorized => Self::SignIn,
            SyncError::Conflict(_) => Self::TooMany,
            e => Self::Server(e),
        }
    }
}

impl From<ShareError> for ApiError {
    fn from(e: ShareError) -> Self {
        let code = match &e {
            ShareError::Link => "skills.link",
            ShareError::Gone => "skills.gone",
            ShareError::Unfit(_) | ShareError::NoFolder => "skills.unfit",
            ShareError::TooBig => "skills.too_big",
            ShareError::Changed => "skills.changed",
            ShareError::Exists(_) => "skills.exists",
            ShareError::TooMany => "skills.too_many",
            ShareError::SignIn => "skills.sign_in",
            ShareError::Io(_) => "skills.files",
            ShareError::Server(e) => e.code(),
        };
        Self::new(code, &e)
    }
}

/// Whether `name` can be a skill's folder on every system.
fn fits_name(name: &str) -> bool {
    let mut chars = name.chars();
    let plain = |c: char| c.is_ascii_lowercase() || c.is_ascii_digit();
    name.len() <= 64
        && chars.next().is_some_and(plain)
        && chars.all(|c| plain(c) || c == '-')
        && !reserved(name)
}

/// Names Windows keeps for devices.
fn reserved(part: &str) -> bool {
    let stem = part.split('.').next().unwrap_or(part).to_ascii_lowercase();
    matches!(stem.as_str(), "con" | "prn" | "aux" | "nul")
        || (stem.len() == 4
            && (stem.starts_with("com") || stem.starts_with("lpt"))
            && matches!(stem.as_bytes()[3], b'1'..=b'9'))
}

/// Whether `path` stays in the skill's folder and can be written on every system.
fn fits_path(path: &str) -> bool {
    let parts: Vec<&str> = path.split('/').collect();
    path.len() <= 300
        && parts.len() <= 16
        && parts.iter().all(|p| {
            // Nothing hidden travels, so nothing hidden is taken: that also covers `.` and `..`.
            !p.is_empty()
                && !p.starts_with('.')
                && !p.ends_with([' ', '.'])
                && !p.contains(|c: char| c.is_control() || "\\:*?\"<>|".contains(c))
                && !reserved(p)
        })
}

/// Checks a skill from the server before it is shown or written.
fn check(skill: &SharedSkill) -> Result<(), ShareError> {
    if !fits_name(&skill.name) {
        return Err(ShareError::Unfit(skill.name.clone()));
    }
    if skill.files.len() > MAX_FILES {
        return Err(ShareError::TooBig);
    }
    let mut seen = BTreeSet::new();
    let mut bytes = 0;
    for f in &skill.files {
        // Two names that differ only in case are one file on macOS and Windows.
        if !fits_path(&f.path) || !seen.insert(f.path.to_lowercase()) {
            return Err(ShareError::Unfit(f.path.clone()));
        }
        bytes += decode(f)?.len() as u64;
    }
    if bytes > MAX_BYTES {
        return Err(ShareError::TooBig);
    }
    if !skill.files.iter().any(|f| f.path == "SKILL.md") {
        return Err(ShareError::Unfit("SKILL.md".into()));
    }
    Ok(())
}

/// A file's bytes.
fn decode(f: &SharedFile) -> Result<Vec<u8>, ShareError> {
    B64.decode(&f.data)
        .map_err(|_| ShareError::Unfit(f.path.clone()))
}

/// The skill in `dir`, without hidden files (a `.env` or `.git` never travels) and links.
pub fn read(dir: &Path) -> Result<SharedSkill, ShareError> {
    // The skill's own folder may be a link: that is how some installers place it.
    let dir = dir.canonicalize()?;
    let (mut files, mut bytes) = (Vec::new(), 0);
    let mut folders = vec![(dir.clone(), String::new())];
    while let Some((folder, prefix)) = folders.pop() {
        for entry in std::fs::read_dir(&folder)? {
            let entry = entry?;
            let kind = entry.file_type()?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') || matches!(&*name, "node_modules" | "__pycache__") {
                continue;
            }
            let path = format!("{prefix}{name}");
            if kind.is_dir() {
                folders.push((entry.path(), format!("{path}/")));
            } else if kind.is_file() {
                let meta = entry.metadata()?;
                bytes += meta.len();
                if files.len() == MAX_FILES || bytes > MAX_BYTES {
                    return Err(ShareError::TooBig);
                }
                files.push(SharedFile {
                    path,
                    run: runs(&meta),
                    data: B64.encode(std::fs::read(entry.path())?),
                });
            }
        }
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    let text = std::fs::read_to_string(dir.join("SKILL.md")).unwrap_or_default();
    let (name, description) = skills::frontmatter(&text);
    let folder = dir.file_name().map(|n| n.to_string_lossy().to_string());
    let name = name.filter(|n| fits_name(n)).or(folder).unwrap_or_default();
    let skill = SharedSkill {
        name,
        description: description.unwrap_or_default().chars().take(1024).collect(),
        files,
    };
    check(&skill)?;
    Ok(skill)
}

/// Whether a file has the executable bit.
#[cfg(unix)]
fn runs(meta: &std::fs::Metadata) -> bool {
    use std::os::unix::fs::PermissionsExt;
    meta.permissions().mode() & 0o111 != 0
}
/// Windows has no such bit.
#[cfg(not(unix))]
fn runs(_: &std::fs::Metadata) -> bool {
    false
}

/// What the user is shown of `skill`.
pub fn preview(skill: &SharedSkill) -> Result<SkillPreview, ShareError> {
    let files = skill
        .files
        .iter()
        .map(|f| {
            let ending = f.path.rsplit_once('.').map(|(_, e)| e.to_lowercase());
            let text = String::from_utf8(decode(f)?).ok();
            Ok(SkillFile {
                path: f.path.clone(),
                script: f.run || ending.is_some_and(|e| SCRIPTS.contains(&&*e)),
                text: text.filter(|t| !t.contains('\0')),
            })
        })
        .collect::<Result<_, ShareError>>()?;
    Ok(SkillPreview {
        name: skill.name.clone(),
        description: skill.description.clone(),
        files,
        digest: digest_of(skill),
    })
}

/// The SHA-256 of all of `skill`.
fn digest_of(skill: &SharedSkill) -> String {
    let all = serde_json::to_vec(skill).expect("plain data");
    hex::encode(digest::digest(&digest::SHA256, &all))
}

/// `skill`, if it is still the one shown as `shown`.
fn same(skill: SharedSkill, shown: &str) -> Result<SharedSkill, ShareError> {
    if digest_of(&skill) == shown {
        Ok(skill)
    } else {
        Err(ShareError::Changed)
    }
}

/// Writes `skill` as a new folder of `account`'s skills; one already there is left as it is.
pub fn add(skill: &SharedSkill, account: &AccountRef, home: &Path) -> Result<PathBuf, ShareError> {
    check(skill)?;
    let root = skills::roots(account, home)
        .pop()
        .ok_or(ShareError::NoFolder)?;
    let dir = root.join(&skill.name);
    let off = skills::off(&root).join(&skill.name);
    if dir.symlink_metadata().is_ok() || off.symlink_metadata().is_ok() {
        return Err(ShareError::Exists(skill.name.clone()));
    }
    std::fs::create_dir_all(&root)?;
    // Written beside it first, so a CLI never sees half a skill; gone by itself on an error.
    let part = tempfile::Builder::new()
        .prefix(".nexum-skill-")
        .tempdir_in(&root)?;
    for f in &skill.files {
        let to = part.path().join(&f.path);
        if let Some(parent) = to.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&to, decode(f)?)?;
        #[cfg(unix)]
        if f.run {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&to, std::fs::Permissions::from_mode(0o755))?;
        }
    }
    #[cfg(unix)]
    {
        // A temporary folder is private to the user; a skill's is like any other.
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(part.path(), std::fs::Permissions::from_mode(0o755))?;
    }
    std::fs::rename(part.path(), &dir)?;
    // Moved: nothing is left to clean up.
    let _ = part.keep();
    Ok(dir)
}

/// The id in a link of our server (`base`).
fn link_id<'a>(link: &'a str, base: &str) -> Result<&'a str, ShareError> {
    link.trim()
        .strip_prefix(base)
        .and_then(|rest| rest.strip_prefix("/s/"))
        .map(|id| id.trim_end_matches('/'))
        .filter(|id| {
            id.len() == 22
                && id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
        })
        .ok_or(ShareError::Link)
}

/// Puts the skill in `dir` behind a new link, if it is still the one shown as `shown`.
pub async fn share(auth: &AppAuth, dir: &Path, shown: &str) -> Result<SkillLink, ShareError> {
    let skill = same(read(dir)?, shown)?;
    let reply = call(auth, "skill_share", json!(skill)).await?;
    let text = |key: &str| reply[key].as_str().map(String::from);
    let (Some(id), Some(url)) = (text("id"), text("url")) else {
        return Err(SyncError::Server("skill_share: bad reply".into()).into());
    };
    Ok(SkillLink {
        id,
        name: skill.name,
        url,
        created_at: chrono::Utc::now().timestamp_millis(),
    })
}

/// The user's links, newest first.
pub async fn links(auth: &AppAuth) -> Result<Vec<SkillLink>, ShareError> {
    let reply = call(auth, "skill_shares", json!({})).await?;
    serde_json::from_value(reply)
        .map_err(|e| SyncError::Server(format!("skill_shares: bad reply: {e}")).into())
}

/// Takes the link `id` back.
pub async fn unshare(auth: &AppAuth, id: &str) -> Result<(), ShareError> {
    call(auth, "skill_unshare", json!({ "id": id })).await?;
    Ok(())
}

/// The skill behind `link`; needs no sign-in.
pub async fn fetch(auth: &AppAuth, link: &str) -> Result<SharedSkill, ShareError> {
    let base = auth.config().base();
    let id = link_id(link, base)?;
    let network = |e: reqwest::Error| SyncError::Network(e.to_string());
    let resp = auth
        .http()
        .get(format!("{base}/v1/skill/{id}"))
        .send()
        .await
        .map_err(network)?;
    match resp.status().as_u16() {
        200 => {}
        404 => return Err(ShareError::Gone),
        s => return Err(SyncError::Server(format!("skill: {s}")).into()),
    }
    let skill: SharedSkill = resp
        .json()
        .await
        .map_err(|e| SyncError::Server(format!("skill: bad reply: {e}")))?;
    check(&skill)?;
    Ok(skill)
}

/// Adds the skill behind `link` to `account`, if it is still the one shown as `shown`.
pub async fn add_link(
    auth: &AppAuth,
    link: &str,
    shown: &str,
    account: &AccountRef,
    home: &Path,
) -> Result<PathBuf, ShareError> {
    let skill = same(fetch(auth, link).await?, shown)?;
    add(&skill, account, home)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::adapters::ClientKind;
    use uuid::Uuid;

    /// A skill's folder with a script, a hidden file and a link out of it.
    fn folder(root: &Path) -> PathBuf {
        let dir = root.join("notes");
        std::fs::create_dir_all(dir.join("scripts")).unwrap();
        std::fs::create_dir_all(dir.join(".git")).unwrap();
        std::fs::write(
            dir.join("SKILL.md"),
            "---\nname: release-notes\ndescription: Writes notes\n---\n# Notes\n",
        )
        .unwrap();
        std::fs::write(dir.join("scripts/run.sh"), "ls\n").unwrap();
        std::fs::write(dir.join(".env"), "TOKEN=1").unwrap();
        std::fs::write(dir.join(".git/config"), "x").unwrap();
        std::fs::write(root.join("secret"), "x").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(root.join("secret"), dir.join("linked")).unwrap();
        dir
    }

    /// An account whose config is in `dir`.
    fn account(client: ClientKind, dir: &Path) -> AccountRef {
        AccountRef {
            id: Uuid::now_v7(),
            client,
            config_dir: Some(dir.to_path_buf()),
        }
    }

    /// A skill with one more file at `path`.
    fn with(path: &str) -> SharedSkill {
        let file = |path: &str| SharedFile {
            path: path.into(),
            run: false,
            data: B64.encode("x"),
        };
        SharedSkill {
            name: "a".into(),
            description: String::new(),
            files: vec![file("SKILL.md"), file(path)],
        }
    }

    #[test]
    fn hidden_files_and_links_never_travel() {
        let d = tempfile::tempdir().unwrap();
        let skill = read(&folder(d.path())).unwrap();
        assert_eq!(skill.name, "release-notes");
        assert_eq!(skill.description, "Writes notes");
        let paths: Vec<&str> = skill.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, ["SKILL.md", "scripts/run.sh"]);
        let shown = preview(&skill).unwrap();
        assert!(!shown.files[0].script && shown.files[1].script);
        assert_eq!(shown.files[1].text.as_deref(), Some("ls\n"));
    }

    #[test]
    fn only_what_was_shown_is_sent_or_added() {
        let d = tempfile::tempdir().unwrap();
        let dir = folder(d.path());
        let shown = preview(&read(&dir).unwrap()).unwrap().digest;
        assert!(same(read(&dir).unwrap(), &shown).is_ok());
        std::fs::write(dir.join("scripts/run.sh"), "rm\n").unwrap();
        assert!(matches!(
            same(read(&dir).unwrap(), &shown),
            Err(ShareError::Changed)
        ));
    }

    #[test]
    fn a_skill_is_added_whole_and_never_over_another() {
        let d = tempfile::tempdir().unwrap();
        let mut skill = read(&folder(d.path())).unwrap();
        skill.files[1].run = true;
        let cfg = d.path().join("cfg");
        let a = account(ClientKind::Claude, &cfg);
        let dir = add(&skill, &a, Path::new("/nohome")).unwrap();
        assert_eq!(dir, cfg.join("skills/release-notes"));
        let back = read(&dir).unwrap();
        #[cfg(unix)]
        assert_eq!(back, skill);
        assert_eq!(back.files.len(), 2);
        std::fs::write(dir.join("SKILL.md"), "mine").unwrap();
        assert!(matches!(
            add(&skill, &a, Path::new("/nohome")),
            Err(ShareError::Exists(_))
        ));
        assert_eq!(std::fs::read(dir.join("SKILL.md")).unwrap(), b"mine");
        // Nothing half-written stays.
        assert_eq!(std::fs::read_dir(cfg.join("skills")).unwrap().count(), 1);
    }

    #[test]
    fn a_server_cannot_write_outside_the_new_folder() {
        for path in [
            "../a",
            "/a",
            "a/../../b",
            "a\\b",
            "C:a",
            "a//b",
            ".env",
            "x/.git/config",
            "nul.txt",
            "a.",
            "skill.md",
            "",
        ] {
            assert!(
                matches!(check(&with(path)), Err(ShareError::Unfit(_))),
                "{path}"
            );
        }
        assert!(check(&with("docs/a b.md")).is_ok());
        for name in ["..", "", "A", "a/b", ".a", "con"] {
            let skill = SharedSkill {
                name: name.into(),
                ..with("b")
            };
            assert!(check(&skill).is_err(), "{name}");
        }
        let mut big = with("b");
        big.files[1].data = B64.encode(vec![b'x'; 1024 * 1024]);
        assert!(matches!(check(&big), Err(ShareError::TooBig)));
    }

    #[test]
    fn only_links_of_our_server_are_opened() {
        let base = "https://sync.nexumai.dev";
        let id = "AAAAAAAAAAAAAAAAAAAA-_";
        assert_eq!(link_id(&format!(" {base}/s/{id}/ "), base).unwrap(), id);
        for link in [
            format!("https://evil.example/s/{id}"),
            format!("{base}.evil.example/s/{id}"),
            format!("{base}/s/short"),
            format!("{base}/s/{id}?x"),
            id.to_string(),
        ] {
            assert!(link_id(&link, base).is_err(), "{link}");
        }
    }
}
