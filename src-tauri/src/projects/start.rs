//! A project that isn't on this computer yet: a copy of a repository, or an empty folder.

use crate::commands::ApiError;
use crate::git::{self, GitError};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// A big repository on a slow line takes a while.
/// shortcut: one that needs longer fails; show progress and a Stop button when someone meets it.
const CLONE_TIMEOUT: Duration = Duration::from_secs(30 * 60);

/// `name` as a new folder of `parent`: one plain name, not there yet.
fn new_folder(parent: &Path, name: &str) -> Result<PathBuf, ApiError> {
    let name = name.trim();
    // Also what Windows refuses, so that a name means the same everywhere.
    let plain = !name.is_empty()
        // "." and ".." too.
        && !name.ends_with('.')
        && !name.contains(|c: char| c.is_control() || r#"/\:*?"<>|"#.contains(c));
    if !plain {
        return Err(ApiError::new("project.name", name));
    }
    let folder = parent.join(name);
    if folder.exists() {
        return Err(ApiError::new(
            "project.exists",
            folder.display().to_string(),
        ));
    }
    Ok(folder)
}

/// The address to copy from: `owner/name` means GitHub's.
fn address(link: &str) -> String {
    let link = link.trim().trim_end_matches('/');
    let word = |s: &str| {
        !s.is_empty()
            && !s.starts_with('-')
            && !s.ends_with('.')
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
    };
    match link.split_once('/') {
        Some((owner, name)) if word(owner) && word(name) => {
            format!("https://github.com/{owner}/{name}")
        }
        _ => link.to_owned(),
    }
}

/// Copies the repository at `link` into a new folder of `parent`, named after it.
pub async fn clone(parent: &Path, link: &str) -> Result<PathBuf, ApiError> {
    let from = address(link);
    let last = from.rsplit(['/', ':', '\\']).next().unwrap_or_default();
    let folder = new_folder(parent, last.strip_suffix(".git").unwrap_or(last))?;
    let name = folder.file_name().unwrap_or_default().to_string_lossy();
    // `--`: a link is never read as an option.
    git::run(
        parent,
        &["clone", "--quiet", "--", &from, &name],
        CLONE_TIMEOUT,
    )
    .await?;
    Ok(folder)
}

/// Makes an empty folder with git in it.
pub async fn empty(parent: &Path, name: &str) -> Result<PathBuf, ApiError> {
    let folder = new_folder(parent, name)?;
    std::fs::create_dir(&folder).map_err(|e| ApiError::new("storage.io", e.to_string()))?;
    match git::init(&folder).await {
        // A project works without git too; the start screen then offers it.
        Ok(()) | Err(GitError::Missing) => Ok(folder),
        Err(e) => Err(e.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::testing::repo_with_commit;

    #[tokio::test]
    async fn a_repository_is_copied_into_a_folder_with_its_name() {
        let from = repo_with_commit();
        let to = tempfile::tempdir().unwrap();
        let link = from.path().to_str().unwrap();
        let folder = clone(to.path(), link).await.unwrap();
        assert_eq!(folder.file_name(), from.path().file_name());
        assert!(folder.join(".git").is_dir());
        // Never over a folder that is there.
        assert_eq!(
            clone(to.path(), link).await.unwrap_err().code,
            "project.exists"
        );
    }

    #[test]
    fn a_short_name_is_githubs_and_the_rest_stays() {
        assert_eq!(address(" owner/name "), "https://github.com/owner/name");
        for link in [
            "https://github.com/a/b.git",
            "git@github.com:a/b.git",
            "../a",
            "-x/y",
        ] {
            assert_eq!(address(link), link);
        }
    }

    #[tokio::test]
    async fn an_empty_project_is_a_new_folder_with_git() {
        let to = tempfile::tempdir().unwrap();
        let folder = empty(to.path(), " demo ").await.unwrap();
        assert_eq!(folder, to.path().join("demo"));
        assert!(folder.join(".git").exists());
        assert_eq!(
            empty(to.path(), "demo").await.unwrap_err().code,
            "project.exists"
        );
        for name in ["", "..", "a/b", r"a\b", "c:"] {
            assert_eq!(
                empty(to.path(), name).await.unwrap_err().code,
                "project.name",
                "{name}"
            );
        }
    }
}
