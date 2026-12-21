//! The title of a linked issue or pull request (Phase 4 §6.1.5), asked from the user's own
//! `gh` or `glab`. Nexum never reads their tokens.

use super::{NETWORK_TIMEOUT, READ_TIMEOUT, run, run_full};
use std::ffi::OsStr;
use std::path::Path;

/// The title of the issue, pull request or merge request at `url`; None when the CLI is
/// missing, signed out or doesn't know it.
pub async fn title(dir: &Path, url: &str) -> Option<String> {
    let (host, program, kind) = question(url)?;
    // The CLIs may send their token to the address's host, so it must be one the user already
    // works with: the public sites, or a remote of this repository.
    if !matches!(host, "github.com" | "gitlab.com") {
        let remotes = run(dir, &["remote", "-v"], READ_TIMEOUT).await.ok()?;
        if !is_remote_host(&remotes, host) {
            return None;
        }
    }
    let format: &[&str] = match program {
        "gh" => &["--json", "title"],
        _ => &["--output", "json"],
    };
    let args = [&[kind, "view", url], format].concat();
    let args: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
    let out = run_full(OsStr::new(program), dir, &args, NETWORK_TIMEOUT, None)
        .await
        .ok()?;
    let v: serde_json::Value = serde_json::from_str(&out).ok()?;
    let title = v["title"].as_str()?.trim();
    (!title.is_empty()).then(|| title.to_string())
}

/// What to ask about `url`: its host, the CLI and the kind of thing; None for other pages.
fn question(url: &str) -> Option<(&str, &'static str, &'static str)> {
    let (host, path) = url.strip_prefix("https://")?.split_once('/')?;
    // No user name, port or odd characters: the host is compared with the remotes as text.
    if host.is_empty()
        || !host
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '-')
    {
        return None;
    }
    let path = path.split(['?', '#']).next()?;
    let has = |part: &str| path.contains(part);
    let (program, kind) = if has("/-/merge_requests/") {
        ("glab", "mr")
    } else if has("/-/issues/") || has("/-/work_items/") {
        ("glab", "issue")
    } else if has("/pull/") {
        ("gh", "pr")
    } else if has("/issues/") {
        ("gh", "issue")
    } else {
        return None;
    };
    Some((host, program, kind))
}

/// Whether `git remote -v` names `host` (`https://host/`, `user@host:` or `ssh://user@host/`).
fn is_remote_host(remotes: &str, host: &str) -> bool {
    remotes
        .split_whitespace()
        .filter_map(|word| {
            let rest = word.split_once("://").map_or(word, |(_, r)| r);
            let host = rest.split(['/', ':']).next()?;
            Some(host.rsplit('@').next().unwrap_or(host))
        })
        .any(|h| h.eq_ignore_ascii_case(host))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_address_asks_the_right_cli() {
        let q = |url| question(url).map(|(_, program, kind)| (program, kind));
        assert_eq!(q("https://github.com/o/r/issues/4"), Some(("gh", "issue")));
        assert_eq!(q("https://github.com/o/r/pull/4#x"), Some(("gh", "pr")));
        assert_eq!(
            q("https://gitlab.com/g/s/r/-/merge_requests/9"),
            Some(("glab", "mr"))
        );
        assert_eq!(
            q("https://git.acme.dev/g/r/-/issues/9?a=/pull/1"),
            Some(("glab", "issue"))
        );
        assert_eq!(q("https://linear.app/acme/issue/ENG-1"), None);
        assert_eq!(q("http://github.com/o/r/issues/4"), None);
        assert_eq!(q("https://me@github.com/o/r/issues/4"), None);
    }

    #[test]
    fn only_a_remotes_own_host_counts() {
        let remotes = "origin\tgit@git.acme.dev:o/r.git (fetch)\n\
                       up\thttps://code.acme.dev/o/r.git (push)\n\
                       x\tssh://git@ssh.acme.dev:22/o/evil.com (push)";
        for host in ["git.acme.dev", "code.acme.dev", "ssh.acme.dev"] {
            assert!(is_remote_host(remotes, host), "{host}");
        }
        for host in ["acme.dev", "evil.com", "origin.dev"] {
            assert!(!is_remote_host(remotes, host), "{host}");
        }
    }

    #[tokio::test]
    async fn an_unknown_host_is_never_asked() {
        let d = super::super::testing::repo_with_commit();
        assert_eq!(title(d.path(), "https://evil.dev/o/r/issues/1").await, None);
    }
}
