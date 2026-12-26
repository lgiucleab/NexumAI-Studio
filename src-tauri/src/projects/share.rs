//! "Share these settings with your team": writes a project's own scripts, its wait choice and its
//! shared paths into the project, as the files `hooks` and `worktree_files` read: `nexum.yaml`,
//! and `.worktreeinclude` for single files. A `nexum.yaml` or `orca.yaml` that is there is never
//! touched, and lines are only ever added to a `.worktreeinclude`.

use super::hooks::{HookSettings, REPO_FILES};
use super::worktree_files::{INCLUDE_FILE, parse_include};
use serde_yaml_ng::{Mapping, Value};
use std::io::{self, Write};
use std::path::Path;

/// Writes what `settings` has to share into `dir`. Returns the files written; none when there is
/// nothing to share. Fails with `AlreadyExists` when the project has a repo file.
pub fn write(dir: &Path, settings: &HookSettings) -> io::Result<Vec<String>> {
    if REPO_FILES
        .iter()
        .any(|f| dir.join(f).symlink_metadata().is_ok())
    {
        return Err(io::Error::from(io::ErrorKind::AlreadyExists));
    }
    let (folders, files): (Vec<_>, Vec<_>) = settings
        .shared_paths
        .iter()
        .cloned()
        .partition(|p| dir.join(p).is_dir());
    let mut written = Vec::new();
    if add_includes(&dir.join(INCLUDE_FILE), &files)? {
        written.push(INCLUDE_FILE.to_owned());
    }
    if let Some(text) = repo_text(settings, folders) {
        // Never over a file made since the check above.
        std::fs::File::create_new(dir.join(REPO_FILES[0]))?.write_all(text.as_bytes())?;
        written.insert(0, REPO_FILES[0].to_owned());
    }
    Ok(written)
}

/// The repo file for `settings`, with `folders` to link; `None` when it would say nothing.
fn repo_text(settings: &HookSettings, folders: Vec<String>) -> Option<String> {
    let mut root = Mapping::new();
    let mut scripts = Mapping::new();
    for (key, script) in [
        ("setup", &settings.local_setup),
        ("archive", &settings.local_archive),
    ] {
        if let Some(s) = script.as_ref().filter(|s| !s.trim().is_empty()) {
            scripts.insert(key.into(), s.as_str().into());
        }
    }
    if !scripts.is_empty() {
        root.insert("scripts".into(), Value::Mapping(scripts));
        if let Some(wait) = settings.wait_for_setup {
            let policy = if wait {
                "wait-for-setup"
            } else {
                "start-immediately"
            };
            root.insert("setupAgentStartupPolicy".into(), policy.into());
        }
    }
    if !folders.is_empty() {
        let mut worktree = Mapping::new();
        worktree.insert("sharedDirectories".into(), folders.into());
        root.insert("worktree".into(), Value::Mapping(worktree));
    }
    if root.is_empty() {
        return None;
    }
    serde_yaml_ng::to_string(&root).ok()
}

/// Adds the `files` missing from the list at `path`; whether anything was added.
fn add_includes(path: &Path, files: &[String]) -> io::Result<bool> {
    let old = match std::fs::symlink_metadata(path) {
        // A link could lead outside the project, and is not read either.
        Ok(m) if !m.is_file() => return Err(io::Error::from(io::ErrorKind::AlreadyExists)),
        Ok(_) => std::fs::read_to_string(path)?,
        Err(e) if e.kind() == io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(e),
    };
    let listed = parse_include(&old);
    let new: Vec<&str> = files
        .iter()
        .filter(|f| !listed.contains(f))
        .map(String::as_str)
        .collect();
    if new.is_empty() {
        return Ok(false);
    }
    let gap = if old.is_empty() || old.ends_with('\n') {
        ""
    } else {
        "\n"
    };
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)?;
    writeln!(file, "{gap}{}", new.join("\n"))?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::super::hooks::read_repo_file;
    use super::*;

    /// A project's folder with a `node_modules` and a `.env`.
    fn project() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("node_modules")).unwrap();
        std::fs::write(dir.path().join(".env"), "A=1").unwrap();
        dir
    }

    /// Settings with a script of several lines and both kinds of shared paths.
    fn settings() -> HookSettings {
        HookSettings {
            local_setup: Some("bun install\necho \"done: yes\"".into()),
            wait_for_setup: Some(true),
            shared_paths: vec!["node_modules".into(), ".env".into()],
            ..HookSettings::default()
        }
    }

    #[test]
    fn what_is_written_is_what_the_app_reads_back() {
        let dir = project();
        let written = write(dir.path(), &settings()).unwrap();
        assert_eq!(written, ["nexum.yaml", ".worktreeinclude"]);
        let (name, file) = read_repo_file(dir.path()).unwrap().unwrap();
        assert_eq!(name, "nexum.yaml");
        assert_eq!(file.setup, settings().local_setup);
        assert_eq!(file.archive, None);
        assert_eq!(file.wait_for_setup, Some(true));
        assert_eq!(file.shared_directories, ["node_modules"]);
        let include = std::fs::read_to_string(dir.path().join(".worktreeinclude")).unwrap();
        assert_eq!(include, ".env\n");
    }

    #[test]
    fn a_file_the_project_has_is_never_changed() {
        for name in REPO_FILES {
            let dir = project();
            std::fs::write(dir.path().join(name), "scripts: {}\n").unwrap();
            let e = write(dir.path(), &settings()).unwrap_err();
            assert_eq!(e.kind(), io::ErrorKind::AlreadyExists);
            let kept = std::fs::read_to_string(dir.path().join(name)).unwrap();
            assert_eq!(kept, "scripts: {}\n");
            assert!(!dir.path().join(".worktreeinclude").exists());
        }
    }

    #[test]
    fn a_list_of_files_keeps_its_lines() {
        let dir = project();
        let list = dir.path().join(".worktreeinclude");
        std::fs::write(&list, "# ours\nlocal.db").unwrap();
        write(dir.path(), &settings()).unwrap();
        assert_eq!(
            std::fs::read_to_string(&list).unwrap(),
            "# ours\nlocal.db\n.env\n"
        );
    }

    #[test]
    fn nothing_to_share_writes_nothing() {
        let dir = project();
        let none = HookSettings {
            wait_for_setup: Some(true),
            ..HookSettings::default()
        };
        assert!(write(dir.path(), &none).unwrap().is_empty());
        assert!(!dir.path().join("nexum.yaml").exists());
    }
}
