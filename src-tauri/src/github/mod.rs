//! GitHub through the user's own `gh` (Phase 4 §6.4): pull requests, their checks and the logs of
//! those that failed. Nexum never reads gh's token; without gh, or signed out of it, there is
//! simply no pull request to show, and what the user asked for fails with gh's own words.

mod checks;
mod page;
mod publish;
mod stacks;

pub use checks::{CheckRun, Checks, log, rerun};
pub use page::{PrAction, PrPage, act, page};
pub use publish::publish;
pub use stacks::{MergeMethod, PrStack, StackParent, add, merge_through, parent, stack};

use crate::git::{GitError, NETWORK_TIMEOUT, run_full};
use serde::Serialize;
use std::ffi::OsStr;
use std::path::Path;

/// Runs `gh` in `dir`.
pub(crate) async fn gh(dir: &Path, args: &[&str]) -> Result<String, GitError> {
    gh_with(dir, args, None).await
}

/// [`gh`] with a text to read from stdin.
pub(crate) async fn gh_with(
    dir: &Path,
    args: &[&str],
    stdin: Option<&str>,
) -> Result<String, GitError> {
    let args: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
    run_full(OsStr::new("gh"), dir, &args, NETWORK_TIMEOUT, stdin)
        .await
        .map_err(|e| match e {
            GitError::Missing => GitError::GhMissing,
            e => e,
        })
}

/// A pull request's state as the panel shows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum PrState {
    Open,
    Draft,
    Merged,
    Closed,
}

/// The branch's pull request.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct PrInfo {
    pub number: u32,
    pub url: String,
    pub title: String,
    /// The branch it goes into.
    pub base: String,
    pub state: PrState,
    pub checks: Checks,
    pub runs: Vec<CheckRun>,
}

/// A branch and its open pull request.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct BranchPr {
    pub branch: String,
    pub pr: PrInfo,
}

/// The fields [`read_pr`] needs.
const FIELDS: &str = "number,url,title,baseRefName,state,isDraft,statusCheckRollup";

/// The state from gh's `state` and `isDraft`.
fn read_state(v: &serde_json::Value) -> Option<PrState> {
    let draft = v["isDraft"].as_bool().unwrap_or(false);
    Some(match (v["state"].as_str()?, draft) {
        ("MERGED", _) => PrState::Merged,
        ("CLOSED", _) => PrState::Closed,
        (_, true) => PrState::Draft,
        _ => PrState::Open,
    })
}

/// One pull request as gh writes it with [`FIELDS`].
fn read_pr(v: &serde_json::Value) -> Option<PrInfo> {
    let runs = checks::read(&v["statusCheckRollup"]);
    Some(PrInfo {
        number: v["number"].as_u64()? as u32,
        url: v["url"].as_str()?.to_string(),
        title: v["title"].as_str().unwrap_or_default().to_string(),
        base: v["baseRefName"].as_str().unwrap_or_default().to_string(),
        state: read_state(v)?,
        checks: checks::roll_up(&runs),
        runs,
    })
}

/// The current branch's PR, if gh knows one; None also when gh is missing or signed out.
pub async fn pr_info(dir: &Path) -> Option<PrInfo> {
    let out = gh(dir, &["pr", "view", "--json", FIELDS]).await.ok()?;
    read_pr(&serde_json::from_str(&out).ok()?)
}

/// The repository's open pull requests by branch, in one call; those from forks are left out, as
/// their branch may be named like one here.
pub async fn open_prs(dir: &Path) -> Result<Vec<BranchPr>, GitError> {
    let fields = format!("{FIELDS},headRefName,isCrossRepository");
    let args = ["pr", "list", "--state", "open", "--limit", "50", "--json"];
    Ok(read_list(
        &gh(dir, &[&args[..], &[&fields]].concat()).await?,
    ))
}

/// What `gh pr list` wrote.
fn read_list(json: &str) -> Vec<BranchPr> {
    let list: Vec<serde_json::Value> = serde_json::from_str(json).unwrap_or_default();
    list.iter()
        .filter(|v| v["isCrossRepository"] != true)
        .filter_map(|v| {
            Some(BranchPr {
                branch: v["headRefName"].as_str()?.to_string(),
                pr: read_pr(v)?,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests;
