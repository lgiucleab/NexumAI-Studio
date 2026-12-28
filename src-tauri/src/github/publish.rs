//! Making a repository on GitHub for a project that has none, with `gh repo create`.

use super::gh;
use crate::git::{GitError, READ_TIMEOUT, run};
use std::path::Path;

/// Makes the repository, adds it as `origin` and pushes the branch checked out in `dir`: the
/// project's own folder, as GitHub shows the first branch it gets as the main one.
pub async fn publish(dir: &Path, name: &str, private: bool) -> Result<(), GitError> {
    let args = words(name, private)?;
    let Err(e) = gh(dir, &args).await else {
        return Ok(());
    };
    // gh adds the remote before it pushes: with one there, only the push failed.
    let remotes = run(dir, &["remote"], READ_TIMEOUT).await;
    Err(if remotes.is_ok_and(|r| !r.trim().is_empty()) {
        GitError::NotPushed(e.to_string())
    } else {
        e
    })
}

/// What `gh` is told. `name` is `repo` or `owner/repo`, and never one of gh's options.
fn words(name: &str, private: bool) -> Result<Vec<&str>, GitError> {
    let fine = |part: &str| {
        !part.is_empty()
            && !part.starts_with('-')
            && part
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
    };
    if name.split('/').count() > 2 || !name.split('/').all(fine) {
        return Err(GitError::RepoName);
    }
    let who = if private { "--private" } else { "--public" };
    Ok(vec![
        "repo", "create", name, who, "--source", ".", "--remote", "origin", "--push",
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_repository_is_private_unless_told_and_its_name_is_never_an_option() {
        let args = words("demo-app", true).unwrap();
        assert_eq!(&args[..4], ["repo", "create", "demo-app", "--private"]);
        assert!(!args.contains(&"--public"));
        assert!(words("me/demo.app", false).unwrap().contains(&"--public"));
        for bad in ["--public", "-x", "", "a b", "me/-x", "a/b/c", "me/"] {
            assert!(matches!(words(bad, true), Err(GitError::RepoName)), "{bad}");
        }
    }
}
