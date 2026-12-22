//! Stacked pull requests: where one stands in its stack, whether a new one can go on top of
//! another, and merging a stack up to one of them. GitHub offers stacks per repository; where
//! it doesn't, there are none to show.
//! Behaviour ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

use super::{PrState, gh, read_state};
use crate::git::GitError;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;
use std::time::Duration;

/// How a merge joins the branches.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum MergeMethod {
    Merge,
    Squash,
    Rebase,
}

impl MergeMethod {
    /// GitHub's word for it in lower case, or in the upper case of GraphQL.
    pub(super) fn read(name: &str) -> Self {
        match name {
            "SQUASH" => Self::Squash,
            "REBASE" => Self::Rebase,
            _ => Self::Merge,
        }
    }

    /// The word gh and the REST API take.
    pub(super) fn word(self) -> &'static str {
        match self {
            Self::Merge => "merge",
            Self::Squash => "squash",
            Self::Rebase => "rebase",
        }
    }
}

/// What matters most about one pull request of a stack.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum StackStatus {
    Merged,
    Closed,
    Draft,
    Conflicts,
    ChecksFailed,
    ChecksPending,
    ChangesRequested,
    ReviewNeeded,
    Approved,
    Open,
}

/// One pull request of a stack.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct StackEntry {
    pub number: u32,
    pub title: String,
    pub url: String,
    pub status: StackStatus,
}

/// A stack, the pull request nearest the base first.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct PrStack {
    pub number: u32,
    /// The branch the lowest one goes into.
    pub base: String,
    pub entries: Vec<StackEntry>,
    /// Merging goes through the repository's merge queue, which picks the method.
    pub queue: bool,
    /// The method GitHub proposes to this user.
    pub method: MergeMethod,
}

/// The open pull request a new one can be stacked on.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct StackParent {
    pub number: u32,
    pub title: String,
}

const QUERY: &str = "query($owner:String!,$repo:String!,$pr:Int!){repository(owner:$owner,name:$repo){\
viewerDefaultMergeMethod pullRequest(number:$pr){isMergeQueueEnabled stack{number baseRefName \
entries(first:100){nodes{position pullRequest{number title url state isDraft mergeable \
reviewDecision statusCheckRollup{state}}}}}}}}";

/// The stack pull request `number` is in; None when in none, or GitHub has none to offer.
pub async fn stack(dir: &Path, number: u32) -> Option<PrStack> {
    let query = format!("query={QUERY}");
    let pr = format!("pr={number}");
    // gh fills in {owner} and {repo} from the folder.
    let args = [
        "api",
        "graphql",
        "-f",
        &query,
        "-F",
        "owner={owner}",
        "-F",
        "repo={repo}",
        "-F",
        &pr,
    ];
    read_stack(&gh(dir, &args).await.ok()?)
}

/// The answer to [`QUERY`].
fn read_stack(json: &str) -> Option<PrStack> {
    let v: Value = serde_json::from_str(json).ok()?;
    let repo = &v["data"]["repository"];
    let pr = &repo["pullRequest"];
    let stack = &pr["stack"];
    let mut entries: Vec<(i64, StackEntry)> = stack["entries"]["nodes"]
        .as_array()?
        .iter()
        .filter_map(|n| {
            let pr = &n["pullRequest"];
            let entry = StackEntry {
                number: pr["number"].as_u64()? as u32,
                title: pr["title"].as_str()?.to_string(),
                url: pr["url"].as_str()?.to_string(),
                status: status(pr)?,
            };
            Some((n["position"].as_i64()?, entry))
        })
        .collect();
    entries.sort_by_key(|(position, _)| *position);
    Some(PrStack {
        number: stack["number"].as_u64()? as u32,
        base: stack["baseRefName"].as_str()?.to_string(),
        entries: entries.into_iter().map(|(_, e)| e).collect(),
        queue: pr["isMergeQueueEnabled"] == true,
        method: MergeMethod::read(
            repo["viewerDefaultMergeMethod"]
                .as_str()
                .unwrap_or_default(),
        ),
    })
}

/// What to say of one, what blocks it first.
fn status(pr: &Value) -> Option<StackStatus> {
    let is = |key: &str, word: &str| pr[key].as_str() == Some(word);
    let checks = pr["statusCheckRollup"]["state"]
        .as_str()
        .unwrap_or_default();
    Some(match read_state(pr)? {
        PrState::Merged => StackStatus::Merged,
        PrState::Closed => StackStatus::Closed,
        PrState::Draft => StackStatus::Draft,
        PrState::Open if is("mergeable", "CONFLICTING") => StackStatus::Conflicts,
        PrState::Open if matches!(checks, "FAILURE" | "ERROR") => StackStatus::ChecksFailed,
        PrState::Open if matches!(checks, "PENDING" | "EXPECTED") => StackStatus::ChecksPending,
        PrState::Open if is("reviewDecision", "CHANGES_REQUESTED") => StackStatus::ChangesRequested,
        PrState::Open if is("reviewDecision", "REVIEW_REQUIRED") => StackStatus::ReviewNeeded,
        PrState::Open if is("reviewDecision", "APPROVED") => StackStatus::Approved,
        PrState::Open => StackStatus::Open,
    })
}

/// The pull request a new one into `base` can be stacked on: the only open one of that branch,
/// alone or on top of its stack, where GitHub has stacks.
pub async fn parent(dir: &Path, base: &str) -> Option<StackParent> {
    let fields = "number,title,isCrossRepository";
    // One argument, so a branch named like an option stays a name.
    let head = format!("--head={base}");
    let list = gh(
        dir,
        &["pr", "list", "--state", "open", &head, "--json", fields],
    )
    .await
    .ok()?;
    let parent = only_own(&list)?;
    let stacks = gh(dir, &["api", &of(parent.number)]).await.ok()?;
    on_top(&stacks, parent.number).then_some(parent)
}

/// The address of the stacks `number` is in.
fn of(number: u32) -> String {
    format!("repos/{{owner}}/{{repo}}/stacks?pull_request={number}")
}

/// The one pull request listed that isn't from a fork; None for several.
fn only_own(json: &str) -> Option<StackParent> {
    let list: Vec<Value> = serde_json::from_str(json).ok()?;
    let mut own = list.iter().filter(|v| v["isCrossRepository"] != true);
    let (one, None) = (own.next()?, own.next()) else {
        return None;
    };
    Some(StackParent {
        number: one["number"].as_u64()? as u32,
        title: one["title"].as_str().unwrap_or_default().to_string(),
    })
}

/// Whether one can go on top of `number`: it is in no stack, or the last of one that is open.
fn on_top(stacks: &str, number: u32) -> bool {
    match serde_json::from_str::<Vec<Value>>(stacks).as_deref() {
        Ok([]) => true,
        Ok([one]) => {
            let last = one["pull_requests"].as_array().and_then(|l| l.last());
            one["open"] == true && last.is_some_and(|p| p["number"] == number)
        }
        _ => false,
    }
}

/// Puts `child` on top of `parent`, in its stack or in a new one of the two.
pub async fn add(dir: &Path, parent: u32, child: u32) -> Result<(), GitError> {
    let stacks = gh(dir, &["api", &of(parent)]).await?;
    if !on_top(&stacks, parent) {
        return Err(GitError::Failed(format!(
            "#{parent} is not the top of its stack"
        )));
    }
    let stacks: Vec<Value> = serde_json::from_str(&stacks).unwrap_or_default();
    let (path, numbers) = match stacks.first().and_then(|s| s["number"].as_u64()) {
        Some(stack) => (
            format!("repos/{{owner}}/{{repo}}/stacks/{stack}/add"),
            vec![child],
        ),
        None => (
            "repos/{owner}/{repo}/stacks".to_string(),
            vec![parent, child],
        ),
    };
    let numbers: Vec<String> = numbers
        .iter()
        .map(|n| format!("pull_requests[]={n}"))
        .collect();
    let mut args = vec!["api", "-X", "POST", &path];
    for n in &numbers {
        args.extend(["-F", n]);
    }
    gh(dir, &args).await.map(|_| ())
}

/// How long GitHub gets to merge a stack while the app waits.
const POLLS: u32 = 90;
const POLL_EVERY: Duration = Duration::from_secs(2);

/// Merges the stack up to `number`, all of it or nothing (or hands it to the merge queue).
/// False when GitHub was still at it after three minutes.
pub async fn merge_through(
    dir: &Path,
    number: u32,
    queue: bool,
    method: MergeMethod,
) -> Result<bool, GitError> {
    let path = format!("repos/{{owner}}/{{repo}}/pulls/{number}/merge-async");
    let method = format!("merge_method={}", method.word());
    let mut args = vec!["api", "-X", "PUT", &path, "-f"];
    if queue {
        args.push("merge_action=merge_queue");
    } else {
        args.extend(["merge_action=direct_merge", "-f", &method]);
    }
    let mut state = read_merge(&gh(dir, &args).await?)?;
    for _ in 0..POLLS {
        let Merging::Pending(id) = &state else {
            return Ok(true);
        };
        tokio::time::sleep(POLL_EVERY).await;
        // It was accepted: a poll that fails doesn't make the merge fail.
        if let Ok(json) = gh(dir, &["api", &format!("{path}/{id}")]).await {
            state = read_merge(&json)?;
        }
    }
    Ok(state == Merging::Done)
}

/// How far a merge is.
#[derive(Debug, PartialEq)]
enum Merging {
    Done,
    Pending(String),
}

/// GitHub's answer about a merge; a refusal is an error in its words.
fn read_merge(json: &str) -> Result<Merging, GitError> {
    let v: Value = serde_json::from_str(json).unwrap_or_default();
    let details = &v["details"];
    match (v["status"].as_str(), details["uuid"].as_str()) {
        (Some("merged" | "enqueued"), _) => Ok(Merging::Done),
        (Some("pending"), Some(id))
            if id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') =>
        {
            Ok(Merging::Pending(id.to_string()))
        }
        _ => {
            let why = details["message"].as_str().or(v["message"].as_str());
            Err(GitError::Failed(
                why.unwrap_or("GitHub could not merge this stack").into(),
            ))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_stack_is_read_from_the_base_up() {
        let pr = |n: u32, extra: &str| {
            format!(
                r#"{{"number":{n},"title":"T{n}","url":"u","state":"OPEN","isDraft":false{extra}}}"#
            )
        };
        let json = format!(
            r#"{{"data":{{"repository":{{"viewerDefaultMergeMethod":"SQUASH","pullRequest":{{"isMergeQueueEnabled":false,
            "stack":{{"number":7,"baseRefName":"main","entries":{{"nodes":[
              {{"position":2,"pullRequest":{}}},{{"position":1,"pullRequest":{}}},null]}}}}}}}}}}}}"#,
            pr(42, r#","mergeable":"CONFLICTING""#),
            pr(
                41,
                r#","reviewDecision":"APPROVED","statusCheckRollup":{"state":"FAILURE"}"#
            ),
        );
        let stack = read_stack(&json).unwrap();
        assert_eq!(
            (stack.number, stack.base.as_str(), stack.queue),
            (7, "main", false)
        );
        assert_eq!(stack.method, MergeMethod::Squash);
        let seen: Vec<_> = stack.entries.iter().map(|e| (e.number, e.status)).collect();
        assert_eq!(
            seen,
            [
                (41, StackStatus::ChecksFailed),
                (42, StackStatus::Conflicts)
            ]
        );
        let none =
            r#"{"data":{"repository":{"pullRequest":{"isMergeQueueEnabled":false,"stack":null}}}}"#;
        assert_eq!(read_stack(none), None);
    }

    #[test]
    fn a_new_one_goes_only_on_top() {
        let stack = |open: bool, last: u32| {
            format!(
                r#"[{{"number":7,"open":{open},"pull_requests":[{{"number":40}},{{"number":{last}}}]}}]"#
            )
        };
        assert!(on_top("[]", 41));
        assert!(on_top(&stack(true, 41), 41));
        assert!(!on_top(&stack(false, 41), 41));
        assert!(!on_top(&stack(true, 42), 41));
        assert!(!on_top("gh: Not Found (HTTP 404)", 41));
        let pr = |fork: bool| format!(r#"{{"number":41,"title":"T","isCrossRepository":{fork}}}"#);
        assert_eq!(
            only_own(&format!("[{},{}]", pr(true), pr(false)))
                .unwrap()
                .number,
            41
        );
        assert!(only_own(&format!("[{},{}]", pr(false), pr(false))).is_none());
        assert!(only_own("[]").is_none());
    }

    #[test]
    fn a_refused_merge_says_why() {
        assert_eq!(read_merge(r#"{"status":"merged"}"#).unwrap(), Merging::Done);
        assert_eq!(
            read_merge(r#"{"status":"pending","details":{"uuid":"a-1"}}"#).unwrap(),
            Merging::Pending("a-1".into())
        );
        let no = read_merge(r#"{"status":"failed","details":{"message":"PR 41 is a draft"}}"#);
        assert_eq!(no.unwrap_err().to_string(), "PR 41 is a draft");
        assert!(read_merge(r#"{"status":"pending","details":{"uuid":"../x"}}"#).is_err());
        assert!(read_merge("").is_err());
    }
}
