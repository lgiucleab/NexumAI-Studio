//! Standalone skills an account has: `<skills folder>/<name>/SKILL.md`. One switched off waits in
//! a folder beside it (`skills-off/`), which no CLI reads.
//! Only each file's frontmatter `name` and `description` are read (and only
//! from files of at most 64 KB); skill folders hold no credentials. Skills a
//! Gemini extension brings come from `gemini extensions list` instead.

use super::{Item, Kinds, MarketError, Verb};
use crate::adapters::{AccountRef, ClientKind};
use std::ffi::OsStr;
use std::path::{Path, PathBuf};

/// Largest SKILL.md that is read.
const MAX_SKILL_FILE: u64 = 64 * 1024;

/// A skill found on disk: its row and its folder (kept in the backend, for
/// "Open folder"; the frontend only ever gets the row).
pub struct SkillDir {
    pub item: Item,
    pub dir: PathBuf,
}

/// The skills folders of `account`, per CLI: the isolated config folder, or
/// the CLI's default under `home`.
pub fn roots(account: &AccountRef, home: &Path) -> Vec<PathBuf> {
    let cfg = account.config_dir.as_deref();
    match account.client {
        ClientKind::Claude => vec![
            cfg.map_or_else(|| home.join(".claude"), Path::to_path_buf)
                .join("skills"),
        ],
        ClientKind::Codex => vec![
            cfg.map_or_else(|| home.join(".codex"), Path::to_path_buf)
                .join("skills"),
        ],
        // GEMINI_CLI_HOME is a home: config lives in `<it>/.gemini`.
        ClientKind::Gemini => vec![cfg.unwrap_or(home).join(".gemini").join("skills")],
        ClientKind::OpenCode => {
            let base = cfg
                .map_or_else(|| home.join(".config"), |d| d.join("config"))
                .join("opencode");
            // OpenCode reads both spellings.
            vec![base.join("skill"), base.join("skills")]
        }
        _ => vec![],
    }
}

/// Every skill in the account's skills folders, sorted by name.
pub fn list(account: &AccountRef, home: &Path) -> Vec<SkillDir> {
    let mut out: Vec<SkillDir> = Vec::new();
    for root in roots(account, home) {
        out.extend(read(&root, true));
        // One that is there twice is the one the CLI reads.
        let off = read(&off(&root), false);
        out.extend(off.into_iter().filter(|s| !root.join(folder(s)).exists()));
    }
    out.sort_by(|a, b| a.item.name.cmp(&b.item.name));
    out
}

/// Where the skills of `root` wait while they are off.
pub(super) fn off(root: &Path) -> PathBuf {
    let name = root.file_name().unwrap_or_default().to_string_lossy();
    root.with_file_name(format!("{name}-off"))
}

/// The name of a skill's folder.
fn folder(skill: &SkillDir) -> &OsStr {
    skill.dir.file_name().unwrap_or_default()
}

/// Switches the skill `id` on or off, by moving its folder. Already so: nothing happens.
pub fn switch(account: &AccountRef, home: &Path, id: &str, on: bool) -> Result<(), MarketError> {
    let skill = list(account, home)
        .into_iter()
        .find(|s| s.item.id == id)
        .ok_or_else(|| MarketError::InvalidId(id.into()))?;
    if skill.item.enabled == Some(on) {
        return Ok(());
    }
    let to = roots(account, home)
        .into_iter()
        .find_map(|root| match skill.dir.parent()? {
            from if from == root => Some(off(&root)),
            from if from == off(&root) => Some(root),
            _ => None,
        })
        .ok_or_else(|| MarketError::InvalidId(id.into()))?;
    let dir = to.join(folder(&skill));
    let failed = |e: std::io::Error| MarketError::Cli(e.to_string());
    // Never over another one.
    if dir.symlink_metadata().is_ok() {
        return Err(failed(std::io::ErrorKind::AlreadyExists.into()));
    }
    std::fs::create_dir_all(&to).map_err(failed)?;
    std::fs::rename(&skill.dir, &dir).map_err(failed)
}

/// The skills in `root`.
fn read(root: &Path, on: bool) -> Vec<SkillDir> {
    std::fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let dir = entry.path();
            let file = dir.join("SKILL.md");
            let meta = std::fs::metadata(&file).ok()?;
            if !meta.is_file() || meta.len() > MAX_SKILL_FILE {
                return None;
            }
            let text = std::fs::read_to_string(&file).ok()?;
            let folder = entry.file_name().to_string_lossy().into_owned();
            let (name, description) = frontmatter(&text);
            Some(SkillDir {
                item: Item {
                    id: format!("skill:{folder}"),
                    name: name.unwrap_or_else(|| folder.clone()),
                    description: description.unwrap_or_default(),
                    kinds: Kinds {
                        skill: true,
                        ..Kinds::default()
                    },
                    source: "skills".into(),
                    installed: true,
                    enabled: Some(on),
                    verbs: vec![
                        if on { Verb::Disable } else { Verb::Enable },
                        Verb::OpenFolder,
                    ],
                    ..Item::default()
                },
                dir,
            })
        })
        .collect()
}

/// The `name` and `description` of a `---`-fenced YAML frontmatter (plain
/// one-line values; surrounding quotes removed).
pub(super) fn frontmatter(text: &str) -> (Option<String>, Option<String>) {
    let mut lines = text.lines();
    if lines.next().map(str::trim) != Some("---") {
        return (None, None);
    }
    let (mut name, mut description) = (None, None);
    for line in lines.take_while(|l| l.trim() != "---") {
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        let value = value
            .trim()
            .trim_matches(|c| c == '"' || c == '\'')
            .to_string();
        match key.trim() {
            "name" if !value.is_empty() => name = Some(value),
            "description" if !value.is_empty() => description = Some(value),
            _ => {}
        }
    }
    (name, description)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An isolated account of `client` in `dir`.
    fn account(client: ClientKind, dir: &Path) -> AccountRef {
        AccountRef {
            id: uuid::Uuid::now_v7(),
            client,
            config_dir: Some(dir.to_path_buf()),
        }
    }

    /// Writes `<root>/<folder>/SKILL.md` with `text`.
    fn skill(root: &Path, folder: &str, text: &str) {
        std::fs::create_dir_all(root.join(folder)).unwrap();
        std::fs::write(root.join(folder).join("SKILL.md"), text).unwrap();
    }

    #[test]
    fn skills_frontmatter_name_and_description() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("skills");
        skill(
            &root,
            "a",
            "---\nname: alpha\ndescription: \"Does A\"\n---\n# body\n",
        );
        skill(&root, "b", "# no frontmatter\n");
        skill(
            &root,
            "big",
            &format!("---\nname: big\n---\n{}", "x".repeat(70_000)),
        );
        let found = list(&account(ClientKind::Claude, d.path()), Path::new("/nohome"));
        let names: Vec<&str> = found.iter().map(|s| s.item.name.as_str()).collect();
        assert_eq!(names, ["alpha", "b"]);
        assert_eq!(found[0].item.description, "Does A");
        assert_eq!(found[0].item.id, "skill:a");
        assert_eq!(found[0].item.verbs, vec![Verb::Disable, Verb::OpenFolder]);
        assert_eq!(found[0].dir, root.join("a"));
    }

    #[test]
    fn a_skill_switched_off_leaves_the_cli_s_folder_and_comes_back() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("skills");
        skill(&root, "a", "---\nname: alpha\n---\n");
        let (acc, home) = (account(ClientKind::Claude, d.path()), Path::new("/nohome"));
        switch(&acc, home, "skill:a", false).unwrap();
        assert!(!root.join("a").exists());
        let found = list(&acc, home);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].item.enabled, Some(false));
        assert_eq!(found[0].item.verbs, vec![Verb::Enable, Verb::OpenFolder]);
        // Twice is no error: a run over several accounts may meet one that is off already.
        switch(&acc, home, "skill:a", false).unwrap();
        switch(&acc, home, "skill:a", true).unwrap();
        assert!(root.join("a").join("SKILL.md").exists());
        assert!(switch(&acc, home, "skill:../a", false).is_err());
    }

    #[test]
    fn a_skill_there_twice_is_shown_once_and_never_overwritten() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("skills");
        skill(&root, "a", "---\nname: new\n---\n");
        skill(&off(&root), "a", "---\nname: old\n---\n");
        let (acc, home) = (account(ClientKind::Claude, d.path()), Path::new("/nohome"));
        assert_eq!(list(&acc, home).len(), 1);
        assert!(switch(&acc, home, "skill:a", false).is_err());
        assert_eq!(list(&acc, home)[0].item.name, "new");
    }

    #[test]
    fn roots_per_client() {
        let home = Path::new("h");
        let default = |client| AccountRef {
            id: uuid::Uuid::now_v7(),
            client,
            config_dir: None,
        };
        assert_eq!(
            roots(&default(ClientKind::Claude), home),
            [home.join(".claude").join("skills")]
        );
        assert_eq!(
            roots(&default(ClientKind::Codex), home),
            [home.join(".codex").join("skills")]
        );
        assert_eq!(
            roots(&default(ClientKind::Gemini), home),
            [home.join(".gemini").join("skills")]
        );
        let oc = roots(&account(ClientKind::OpenCode, Path::new("acc")), home);
        assert_eq!(
            oc[1],
            Path::new("acc")
                .join("config")
                .join("opencode")
                .join("skills")
        );
    }
}
