//! Links that open the app with a message already written: `nexumai:new?prompt=…&repo=owner/name`.
//! Any web page can hold one, so its text is not trusted: it lands in a draft, where the user reads
//! it, and is never sent from here. Everything else a link may ask for (a folder, a permission
//! mode, a command) is ignored.
//!
//! macOS hands a link to the open app; Windows and Linux start the program again with it, and that
//! one hands it on (`cli::client::open_already`).

use crate::commands::{ApiError, AppState};
use crate::{git, projects, windows};
use serde::Serialize;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};
use uuid::Uuid;

/// What every link starts with; also in `tauri.conf.json`, for the installers.
const SCHEME: &str = "nexumai:";
/// Tells the main window that a link waits.
const EVENT: &str = "link://open";
/// The longest text a link may bring, in characters.
const MOST: usize = 8_000;

/// The link that waits for the main window; a newer one takes its place.
#[derive(Default)]
pub struct Waiting(Mutex<Option<String>>);

/// What a link asks for.
#[derive(Debug, Default, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppLink {
    /// The message to write, without the characters nobody can see.
    pub prompt: String,
    /// How many of those were taken out of it.
    pub removed: usize,
    /// The repository it names, as `owner/name` or an address.
    pub repo: Option<String>,
    /// The project here with that repository.
    pub project_id: Option<Uuid>,
}

/// Whether `word` is one of the app's links.
pub fn is_link(word: &str) -> bool {
    word.get(..SCHEME.len())
        .is_some_and(|s| s.eq_ignore_ascii_case(SCHEME))
}

/// Keeps the link for the main window, brings that forward and tells it.
pub fn open(app: &AppHandle, url: String) {
    *app.state::<Waiting>().0.lock().unwrap() = Some(url);
    let _ = windows::window_show(app.clone(), windows::MAIN.into());
    let _ = app.emit_to(windows::MAIN, EVENT, ());
}

/// The link that waits, once.
#[tauri::command]
pub async fn link_take(
    state: State<'_, AppState>,
    waiting: State<'_, Waiting>,
) -> Result<Option<AppLink>, ApiError> {
    let Some(url) = waiting.0.lock().unwrap().take() else {
        return Ok(None);
    };
    let mut link = parse(&url)?;
    if let Some(repo) = &link.repo {
        for p in projects::list(&state.ready()?.db)? {
            let Some(folder) = &p.path else { continue };
            let remotes = git::run(folder, &["remote", "-v"], git::READ_TIMEOUT).await;
            if remotes.is_ok_and(|r| has_repo(&r, repo)) {
                link.project_id = Some(p.id);
                break;
            }
        }
    }
    Ok(Some(link))
}

/// Reads a link.
fn parse(url: &str) -> Result<AppLink, ApiError> {
    let unknown = || ApiError::new("link.unknown", "not a link of this app");
    let url = tauri::Url::parse(url).map_err(|_| unknown())?;
    // `nexumai:new?…` and `nexumai://new?…` are the same to people.
    let what = url.host_str().unwrap_or_else(|| url.path());
    if !is_link(url.as_str()) || what.trim_matches('/') != "new" {
        return Err(unknown());
    }
    let mut link = AppLink::default();
    for (key, value) in url.query_pairs() {
        match key.as_ref() {
            "prompt" => (link.prompt, link.removed) = visible(&value),
            "repo" => link.repo = Some(visible(&value).0.chars().take(200).collect()),
            _ => {}
        }
    }
    if link.prompt.chars().count() > MOST {
        return Err(ApiError::new(
            "link.too_long",
            "the link's text is too long",
        ));
    }
    Ok(link)
}

/// `text` without the characters nobody sees, which could hide orders to the agent, and how many
/// there were.
fn visible(text: &str) -> (String, usize) {
    let text = text.replace("\r\n", "\n");
    let shown: String = text.chars().filter(|c| !is_hidden(*c)).collect();
    let removed = text.chars().count() - shown.chars().count();
    (shown, removed)
}

/// Whether `c` leaves no mark: controls, zero-width and direction marks, fillers and tags. U+FE0F
/// stays, as many emoji end with it.
fn is_hidden(c: char) -> bool {
    (c.is_control() && c != '\n' && c != '\t')
        || matches!(c,
            '\u{ad}' | '\u{34f}' | '\u{61c}' | '\u{115f}' | '\u{1160}' | '\u{17b4}' | '\u{17b5}'
            | '\u{180b}'..='\u{180f}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}'
            | '\u{2060}'..='\u{206f}' | '\u{3164}' | '\u{fe00}'..='\u{fe0e}' | '\u{feff}'
            | '\u{ffa0}' | '\u{fff0}'..='\u{fffb}' | '\u{1d173}'..='\u{1d17a}'
            | '\u{e0000}'..='\u{e0fff}')
}

/// Whether `git remote -v` names `repo` (`owner/name`, with or without its host).
fn has_repo(remotes: &str, repo: &str) -> bool {
    let repo = address(repo);
    repo.contains('/')
        && remotes
            .split_whitespace()
            .map(address)
            .any(|r| r == repo || r.ends_with(&format!("/{repo}")))
}

/// `host/owner/name` of a repository's address, however it is written.
fn address(url: &str) -> String {
    let (web, rest) = match url.split_once("://") {
        Some((_, rest)) => (true, rest),
        None => (false, url),
    };
    let rest = rest.split_once('@').map_or(rest, |(_, r)| r);
    let rest = if web {
        rest.to_string()
    } else {
        // `git@host:owner/name`.
        rest.replacen(':', "/", 1)
    };
    let rest = rest.trim_matches('/');
    rest.strip_suffix(".git").unwrap_or(rest).to_lowercase()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_link_brings_a_text_and_a_repository_and_nothing_else() {
        let link =
            parse("nexumai:new?prompt=Fix%20it%0Anow&repo=a/b&mode=bypass&cwd=/etc").unwrap();
        let expected = AppLink {
            prompt: "Fix it\nnow".into(),
            repo: Some("a/b".into()),
            ..AppLink::default()
        };
        assert_eq!(link, expected);
        assert_eq!(parse("NexumAI://new/?prompt=hi").unwrap().prompt, "hi");
        for bad in ["nexumai:run?prompt=x", "https://new/?prompt=x", "nexumai:"] {
            assert_eq!(parse(bad).unwrap_err().code, "link.unknown", "{bad}");
        }
    }

    #[test]
    fn hidden_characters_go_and_are_counted() {
        // A zero-width space, a direction mark and two tag letters.
        let link = parse("nexumai:new?prompt=a%E2%80%8Bb%E2%80%AEc%F3%A0%81%A1%F3%A0%81%A2");
        let link = link.unwrap();
        assert_eq!((link.prompt.as_str(), link.removed), ("abc", 4));
        assert_eq!(visible("ok ❤️\r\n\tñ 日本"), ("ok ❤️\n\tñ 日本".into(), 0));
    }

    #[test]
    fn a_long_text_is_refused() {
        let link = |n| parse(&format!("nexumai:new?prompt={}", "é".repeat(n)));
        assert!(link(MOST).is_ok());
        assert_eq!(link(MOST + 1).unwrap_err().code, "link.too_long");
    }

    #[test]
    fn a_repository_is_known_however_its_address_is_written() {
        let of = |url| format!("origin\t{url} (fetch)\norigin\t{url} (push)");
        for url in [
            "git@github.com:Ann/App.git",
            "https://github.com/ann/app",
            "ssh://git@github.com/ann/app.git",
        ] {
            for repo in [
                "ann/app",
                "github.com/ann/app",
                "https://github.com/ann/app.git",
            ] {
                assert!(has_repo(&of(url), repo), "{url} {repo}");
            }
            for other in ["app", "nn/app", "gitlab.com/ann/app", "ann/app2", ""] {
                assert!(!has_repo(&of(url), other), "{url} {other}");
            }
        }
    }
}
