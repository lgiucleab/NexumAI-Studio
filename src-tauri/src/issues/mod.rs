//! Issues and pull requests of the Tasks page (Phase 4 §6.7.2): GitHub and GitLab through the
//! user's own `gh` and `glab`, whose tokens Nexum never sees; Linear and Jira through their own
//! APIs with a key the user pastes, kept in the system's secret store and sent only there. Every
//! service is read into the same few shapes. After Orca's `src/main/{github,gitlab,linear,jira}`.

mod boards;
pub mod commands;
mod github;
mod gitlab;
mod jira;
mod linear;
mod web;

pub use boards::{Board, BoardCard};

use crate::git::GitError;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// How many issues a page may ask for at most.
/// shortcut: older ones are found by searching; page through them if that is not enough.
const MOST: u32 = 100;

/// Where issues come from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, specta::Type)]
#[serde(rename = "IssueSource", rename_all = "snake_case")]
pub enum Source {
    Github,
    Gitlab,
    Linear,
    Jira,
}

/// Which list, and what of it.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Filter {
    /// Pull (or merge) requests instead of issues.
    pub pulls: bool,
    pub query: String,
    /// Only the user's own: assigned to them, or for pull requests, opened by them.
    pub mine: bool,
    pub limit: u32,
}

impl Filter {
    /// How many to ask for.
    fn limit(&self) -> u32 {
        self.limit.clamp(1, MOST)
    }

    /// The number typed in the search (`482` or `#482`), which names one issue.
    fn number(&self) -> Option<u32> {
        self.query
            .trim()
            .trim_start_matches(['#', '!'])
            .parse()
            .ok()
    }
}

/// One issue or pull request, as a row shows it.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    /// What its service calls it: a number, a Jira key or a Linear id.
    pub id: String,
    /// `#482`, `!9` or `ENG-214`.
    pub label: String,
    pub title: String,
    pub url: String,
    /// `open`, `closed`, `merged` or `draft` on GitHub and GitLab; else the service's own word.
    pub state: String,
    pub labels: Vec<String>,
    /// Who has it.
    pub assignee: Option<String>,
    pub priority: Option<String>,
    #[specta(type = i32)]
    pub updated_at: i64,
}

/// Something to pick: a state, a priority, a person, a team or a project.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename = "IssueChoice")]
pub struct Choice {
    pub id: String,
    pub name: String,
}

/// One comment.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct IssueComment {
    pub author: String,
    #[specta(type = i32)]
    pub at: i64,
    /// Markdown.
    pub body: String,
}

/// An issue with what its panel shows and offers.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct IssuePage {
    pub issue: Issue,
    /// Markdown.
    pub body: String,
    pub comments: Vec<IssueComment>,
    /// The states it can go to, its own among them (by name).
    pub states: Vec<Choice>,
    /// Empty where the service has none.
    pub priorities: Vec<Choice>,
    pub people: Vec<Choice>,
}

/// A change to an issue.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum IssueEdit {
    State {
        id: String,
    },
    Priority {
        id: String,
    },
    /// None = nobody.
    Assignee {
        id: Option<String>,
    },
    Comment {
        body: String,
    },
}

/// Why a service did not do it.
#[derive(Debug, thiserror::Error)]
pub enum IssueError {
    #[error(transparent)]
    Cli(#[from] GitError),
    #[error("the GitLab CLI (glab) is not installed or not on PATH")]
    NoGlab,
    /// No key yet, or it no longer works.
    #[error("not signed in")]
    SignedOut,
    /// The service's own words.
    #[error("{0}")]
    Refused(String),
    #[error("could not reach the service: {0}")]
    Offline(String),
    /// Not an address a key may be sent to.
    #[error("not an https address")]
    Address,
}

impl IssueError {
    /// Stable code for the frontend's translated error text.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Cli(e) => e.code(),
            Self::NoGlab => "issues.no_glab",
            Self::SignedOut => "issues.signed_out",
            Self::Refused(_) => "issues.refused",
            Self::Offline(_) => "issues.offline",
            Self::Address => "issues.address",
        }
    }
}

/// A text of `v`, empty when it has none.
fn text(v: &Value) -> String {
    v.as_str().unwrap_or_default().to_string()
}

/// A moment in Unix ms, 0 when unreadable. Jira leaves out the colon of the time zone.
fn when(v: &Value) -> i64 {
    let s = v.as_str().unwrap_or_default();
    chrono::DateTime::parse_from_rfc3339(s)
        .or_else(|_| chrono::DateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S%.f%z"))
        .map_or(0, |t| t.timestamp_millis())
}

/// Reads each entry of a list that `read` can.
fn all<T>(v: &Value, read: impl Fn(&Value) -> Option<T>) -> Vec<T> {
    v.as_array()
        .into_iter()
        .flatten()
        .filter_map(read)
        .collect()
}

/// Reads `{id, name}` entries, with the name under `name`; ids may be numbers.
fn choice(v: &Value, name: &str) -> Option<Choice> {
    let id = match &v["id"] {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => return None,
    };
    Some(Choice {
        id,
        name: v[name].as_str()?.into(),
    })
}

#[cfg(test)]
mod tests;
