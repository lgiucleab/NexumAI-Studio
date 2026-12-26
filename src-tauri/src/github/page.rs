//! A pull request as a tab (Phase 4 §6.4.7): its conversation, review threads and files, and
//! what the user does to it: comment, answer, resolve, react, merge, or merge when it's ready.
//! Everything goes through the user's own `gh`, and only when they press the button.

use super::stacks::MergeMethod;
use super::{FIELDS, PrInfo, gh, gh_with, read_pr};
use crate::git::GitError;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;

/// GitHub's eight reactions.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Reaction {
    ThumbsUp,
    ThumbsDown,
    Laugh,
    Hooray,
    Confused,
    Heart,
    Rocket,
    Eyes,
}

/// How many people left one, and whether the user did.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct Reacted {
    pub reaction: Reaction,
    pub count: u32,
    pub mine: bool,
}

/// What a review decided.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum PrVerdict {
    Approved,
    ChangesRequested,
    Commented,
}

/// Something a person wrote: the description, a comment, an answer, or a review.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct PrComment {
    /// GitHub's id, to react to it.
    pub id: String,
    pub author: String,
    /// Markdown.
    pub body: String,
    /// ISO 8601.
    pub at: String,
    pub reactions: Vec<Reacted>,
    /// Set for a review.
    pub verdict: Option<PrVerdict>,
}

/// A conversation on a line of the change.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PrThread {
    pub id: String,
    pub path: String,
    pub line: Option<u32>,
    /// The lines it is about, as a diff.
    pub hunk: String,
    pub resolved: bool,
    /// The code changed since.
    pub outdated: bool,
    pub can_reply: bool,
    /// Whether the user may resolve it, or open it again.
    pub can_resolve: bool,
    pub comments: Vec<PrComment>,
}

/// A file of the change.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct PrFile {
    pub path: String,
    pub added: u32,
    pub removed: u32,
}

/// How it can be merged now.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PrMerge {
    /// The ways the repository allows, the one GitHub proposes to this user first.
    pub methods: Vec<MergeMethod>,
    /// Nothing stops it.
    pub ready: bool,
    pub conflicts: bool,
    /// It goes through a merge queue, which picks the way.
    pub queue: bool,
    /// Already in the queue.
    pub queued: bool,
    /// Set to merge by itself once it can.
    pub automatic: bool,
    /// The user may set that.
    pub can_automatic: bool,
    /// The commit seen here: a later one isn't merged unseen.
    pub head: String,
}

/// All of it.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PrPage {
    pub pr: PrInfo,
    /// GitHub's id, to comment on it.
    pub id: String,
    /// The branch it comes from.
    pub branch: String,
    pub description: PrComment,
    /// Comments and reviews, the oldest first.
    pub comments: Vec<PrComment>,
    pub threads: Vec<PrThread>,
    pub files: Vec<PrFile>,
    /// How many files there are; `files` has the first 100.
    pub file_count: u32,
    pub merge: PrMerge,
}

/// Something the user does to a pull request.
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PrAction {
    Comment {
        id: String,
        text: String,
    },
    Reply {
        thread: String,
        text: String,
    },
    Resolve {
        thread: String,
        resolved: bool,
    },
    React {
        id: String,
        reaction: Reaction,
        on: bool,
    },
    /// Now, or by itself once it can. Without a way for a merge queue.
    Merge {
        method: Option<MergeMethod>,
        automatic: bool,
        head: String,
    },
    StopAutomatic,
}

/// What a comment has everywhere.
const SAID: &str =
    "id author{login} body reactionGroups{content viewerHasReacted reactors{totalCount}}";

/// The query of a whole page.
fn query() -> String {
    format!(
        "query($owner:String!,$repo:String!,$pr:Int!){{repository(owner:$owner,name:$repo){{\
viewerDefaultMergeMethod mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed \
pullRequest(number:$pr){{{SAID} createdAt headRefName headRefOid mergeable mergeStateStatus \
isMergeQueueEnabled isInMergeQueue viewerCanEnableAutoMerge autoMergeRequest{{mergeMethod}} \
comments(last:100){{nodes{{{SAID} createdAt isMinimized}}}} \
reviews(last:100){{nodes{{{SAID} state submittedAt}}}} \
reviewThreads(last:100){{nodes{{id isResolved isOutdated path line originalLine viewerCanReply \
viewerCanResolve viewerCanUnresolve comments(first:50){{nodes{{{SAID} createdAt diffHunk}}}}}}}} \
files(first:100){{totalCount nodes{{path additions deletions}}}}}}}}}}"
    )
}

/// Pull request `number`.
pub async fn page(dir: &Path, number: u32) -> Result<PrPage, GitError> {
    let query = format!("query={}", query());
    let pr = format!("pr={number}");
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
    let number = number.to_string();
    let view = ["pr", "view", &number, "--json", FIELDS];
    let (rest, info) = tokio::try_join!(gh(dir, &args), gh(dir, &view))?;
    let info = serde_json::from_str(&info).ok().and_then(|v| read_pr(&v));
    info.and_then(|info| read(&rest, info))
        .ok_or_else(|| GitError::Failed("gh gave an answer Nexum can't read".into()))
}

/// The answer to [`query`].
fn read(json: &str, info: PrInfo) -> Option<PrPage> {
    let v: Value = serde_json::from_str(json).ok()?;
    let repo = &v["data"]["repository"];
    let pr = &repo["pullRequest"];
    let mut comments: Vec<PrComment> = nodes(&pr["comments"])
        // One hidden on GitHub (spam, off-topic) stays hidden.
        .filter(|c| c["isMinimized"] != true)
        .filter_map(|c| comment(c, "createdAt"))
        .collect();
    comments.extend(nodes(&pr["reviews"]).filter_map(review));
    // ISO dates of one form sort as text.
    comments.sort_by(|a, b| a.at.cmp(&b.at));
    Some(PrPage {
        id: text(&pr["id"])?,
        branch: text(&pr["headRefName"])?,
        description: comment(pr, "createdAt")?,
        comments,
        threads: nodes(&pr["reviewThreads"]).filter_map(thread).collect(),
        files: nodes(&pr["files"])
            .filter_map(|f| {
                Some(PrFile {
                    path: text(&f["path"])?,
                    added: number(&f["additions"]),
                    removed: number(&f["deletions"]),
                })
            })
            .collect(),
        file_count: number(&pr["files"]["totalCount"]),
        merge: merge(repo, pr)?,
        pr: info,
    })
}

/// A connection's nodes, less the ones the user may not see.
fn nodes(v: &Value) -> impl Iterator<Item = &Value> {
    let all = v["nodes"].as_array();
    all.into_iter().flatten().filter(|n| !n.is_null())
}

fn text(v: &Value) -> Option<String> {
    v.as_str().map(String::from)
}

fn number(v: &Value) -> u32 {
    v.as_u64().unwrap_or_default() as u32
}

/// Something written, dated by `at`.
fn comment(v: &Value, at: &str) -> Option<PrComment> {
    let groups = v["reactionGroups"].as_array();
    Some(PrComment {
        id: text(&v["id"])?,
        // An account that was deleted leaves none; GitHub calls it "ghost".
        author: text(&v["author"]["login"]).unwrap_or_else(|| "ghost".into()),
        body: text(&v["body"])?,
        at: text(&v[at])?,
        reactions: groups
            .into_iter()
            .flatten()
            .filter_map(|g| {
                Some(Reacted {
                    reaction: serde_json::from_value(g["content"].clone()).ok()?,
                    count: number(&g["reactors"]["totalCount"]),
                    mine: g["viewerHasReacted"] == true,
                })
            })
            .filter(|r| r.count > 0)
            .collect(),
        verdict: None,
    })
}

/// A review; not one still being written, nor one that only holds its threads.
fn review(v: &Value) -> Option<PrComment> {
    let verdict = match v["state"].as_str()? {
        "APPROVED" => PrVerdict::Approved,
        "CHANGES_REQUESTED" => PrVerdict::ChangesRequested,
        "COMMENTED" => PrVerdict::Commented,
        _ => return None,
    };
    let said = comment(v, "submittedAt")?;
    (verdict != PrVerdict::Commented || !said.body.trim().is_empty()).then_some(PrComment {
        verdict: Some(verdict),
        ..said
    })
}

fn thread(v: &Value) -> Option<PrThread> {
    let resolved = v["isResolved"] == true;
    let can = if resolved {
        "viewerCanUnresolve"
    } else {
        "viewerCanResolve"
    };
    let line = v["line"].as_u64().or(v["originalLine"].as_u64());
    let comments: Vec<PrComment> = nodes(&v["comments"])
        .filter_map(|c| comment(c, "createdAt"))
        .collect();
    Some(PrThread {
        id: text(&v["id"])?,
        path: text(&v["path"])?,
        line: line.map(|n| n as u32),
        hunk: nodes(&v["comments"])
            .next()
            .and_then(|c| text(&c["diffHunk"]))?,
        resolved,
        outdated: v["isOutdated"] == true,
        can_reply: v["viewerCanReply"] == true,
        can_resolve: v[can] == true,
        comments,
    })
}

fn merge(repo: &Value, pr: &Value) -> Option<PrMerge> {
    let first = MergeMethod::read(
        repo["viewerDefaultMergeMethod"]
            .as_str()
            .unwrap_or_default(),
    );
    let mut methods: Vec<MergeMethod> = [
        (MergeMethod::Merge, "mergeCommitAllowed"),
        (MergeMethod::Squash, "squashMergeAllowed"),
        (MergeMethod::Rebase, "rebaseMergeAllowed"),
    ]
    .into_iter()
    .filter(|(_, allowed)| repo[allowed] == true)
    .map(|(m, _)| m)
    .collect();
    methods.sort_by_key(|m| *m != first);
    let status = pr["mergeStateStatus"].as_str();
    Some(PrMerge {
        methods,
        // UNSTABLE: a check that isn't required failed or still runs.
        ready: matches!(status, Some("CLEAN" | "UNSTABLE" | "HAS_HOOKS")),
        conflicts: pr["mergeable"] == "CONFLICTING",
        queue: pr["isMergeQueueEnabled"] == true,
        queued: pr["isInMergeQueue"] == true,
        automatic: !pr["autoMergeRequest"].is_null(),
        can_automatic: pr["viewerCanEnableAutoMerge"] == true,
        head: text(&pr["headRefOid"])?,
    })
}

/// Does `action` to pull request `number`.
pub async fn act(dir: &Path, number: u32, action: &PrAction) -> Result<(), GitError> {
    let (args, stdin) = args(number, action)?;
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    gh_with(dir, &args, stdin.as_deref()).await.map(|_| ())
}

/// gh's arguments for `action`, and the text it reads.
fn args(number: u32, action: &PrAction) -> Result<(Vec<String>, Option<String>), GitError> {
    /// A GraphQL change of `id`; `-f` sends the id as it is, whatever it looks like.
    fn change(name: &str, field: &str, id: &str, more: &str) -> Vec<String> {
        let query = format!(
            "query=mutation($id:ID!){{{name}(input:{{{field}:$id{more}}}){{clientMutationId}}}}"
        );
        ["api", "graphql", "-f", &query, "-f", &format!("id={id}")]
            .map(String::from)
            .to_vec()
    }
    /// The same with a text, read from stdin.
    fn say(name: &str, field: &str, id: &str, text: &str) -> (Vec<String>, Option<String>) {
        let query = format!(
            "query=mutation($id:ID!,$body:String!){{{name}(input:{{{field}:$id,body:$body}}){{clientMutationId}}}}"
        );
        let id = format!("id={id}");
        let args = ["api", "graphql", "-f", &query, "-f", &id, "-F", "body=@-"];
        (args.map(String::from).to_vec(), Some(text.into()))
    }
    Ok(match action {
        PrAction::Comment { id, text } => say("addComment", "subjectId", id, text),
        PrAction::Reply { thread, text } => say(
            "addPullRequestReviewThreadReply",
            "pullRequestReviewThreadId",
            thread,
            text,
        ),
        PrAction::Resolve { thread, resolved } => {
            let name = if *resolved {
                "resolveReviewThread"
            } else {
                "unresolveReviewThread"
            };
            (change(name, "threadId", thread, ""), None)
        }
        PrAction::React { id, reaction, on } => {
            let name = if *on { "addReaction" } else { "removeReaction" };
            // The enum's own name: never the user's text.
            let content = serde_json::to_value(reaction).unwrap_or_default();
            let more = format!(",content:{}", content.as_str().unwrap_or_default());
            (change(name, "subjectId", id, &more), None)
        }
        PrAction::Merge {
            method,
            automatic,
            head,
        } => {
            if head.is_empty() || !head.bytes().all(|b| b.is_ascii_hexdigit()) {
                return Err(GitError::Failed("not a commit".into()));
            }
            let mut args = vec!["pr".into(), "merge".into(), number.to_string()];
            args.extend(method.map(|m| format!("--{}", m.word())));
            if *automatic {
                args.push("--auto".into());
            }
            args.push(format!("--match-head-commit={head}"));
            (args, None)
        }
        PrAction::StopAutomatic => (
            vec![
                "pr".into(),
                "merge".into(),
                number.to_string(),
                "--disable-auto".into(),
            ],
            None,
        ),
    })
}

#[cfg(test)]
mod tests {
    use super::super::{Checks, PrState};
    use super::*;
    use serde_json::json;

    /// A comment as GitHub writes it.
    fn said(id: &str, at: &str) -> Value {
        json!({"id": id, "author": {"login": "ana"}, "body": "Hi", "createdAt": at, "submittedAt": at,
            "reactionGroups": [
                {"content": "THUMBS_UP", "viewerHasReacted": true, "reactors": {"totalCount": 2}},
                {"content": "EYES", "viewerHasReacted": false, "reactors": {"totalCount": 0}}]})
    }

    /// `v` with `more`'s fields.
    fn with(mut v: Value, more: Value) -> Value {
        for (k, x) in more.as_object().unwrap() {
            v[k] = x.clone();
        }
        v
    }

    fn info() -> PrInfo {
        PrInfo {
            number: 42,
            url: "u".into(),
            title: "T".into(),
            base: "main".into(),
            state: PrState::Open,
            checks: Checks::None,
            runs: Vec::new(),
        }
    }

    #[test]
    fn a_page_is_read() {
        let late = said("late", "2026-12-22T10:00:00Z");
        let early = said("early", "2026-12-21T10:00:00Z");
        let review = |state: &str, body: &str| {
            with(
                early.clone(),
                json!({"id": state, "state": state, "body": body}),
            )
        };
        let pr = with(
            said("PR", "2026-12-20T10:00:00Z"),
            json!({
                "author": null, "headRefName": "side", "headRefOid": "abc", "mergeable": "MERGEABLE",
                "mergeStateStatus": "BLOCKED", "viewerCanEnableAutoMerge": true, "autoMergeRequest": null,
                "isMergeQueueEnabled": false, "isInMergeQueue": false,
                "comments": {"nodes": [late, with(late.clone(), json!({"isMinimized": true})), null]},
                "reviews": {"nodes": [review("APPROVED", ""), review("COMMENTED", " "), review("PENDING", "x")]},
                "reviewThreads": {"nodes": [{"id": "T", "isResolved": true, "isOutdated": true, "path": "a.ts",
                    "line": null, "originalLine": 27, "viewerCanReply": true, "viewerCanResolve": false,
                    "viewerCanUnresolve": true,
                    "comments": {"nodes": [with(early.clone(), json!({"diffHunk": "@@ -1 +1 @@\n+x"}))]}}]},
                "files": {"totalCount": 120, "nodes": [{"path": "a.ts", "additions": 3, "deletions": 1}]},
            }),
        );
        let json = json!({"data": {"repository": {"viewerDefaultMergeMethod": "SQUASH", "mergeCommitAllowed": true,
            "squashMergeAllowed": true, "rebaseMergeAllowed": false, "pullRequest": pr}}});
        let p = read(&json.to_string(), info()).unwrap();
        assert_eq!(p.description.author, "ghost");
        let all: Vec<_> = p
            .comments
            .iter()
            .map(|c| (c.id.as_str(), c.verdict))
            .collect();
        assert_eq!(
            all,
            [("APPROVED", Some(PrVerdict::Approved)), ("late", None)]
        );
        let thumb = Reacted {
            reaction: Reaction::ThumbsUp,
            count: 2,
            mine: true,
        };
        assert_eq!(p.comments[1].reactions, [thumb]);
        let t = &p.threads[0];
        assert_eq!((t.line, t.resolved, t.can_resolve), (Some(27), true, true));
        assert_eq!((p.files[0].added, p.file_count), (3, 120));
        assert_eq!(p.merge.methods, [MergeMethod::Squash, MergeMethod::Merge]);
        assert!(!p.merge.ready && p.merge.can_automatic && !p.merge.automatic);
    }

    #[test]
    fn what_people_type_never_becomes_part_of_a_command() {
        let text = "\"){x} @file --auto".to_string();
        let action = PrAction::Comment {
            id: "PR_1".into(),
            text: text.clone(),
        };
        let (args, stdin) = args(42, &action).unwrap();
        assert_eq!(stdin.as_deref(), Some(text.as_str()));
        assert!(!args.iter().any(|a| a.contains("file")));
        assert_eq!(args.last().unwrap(), "body=@-");
    }

    #[test]
    fn each_action_has_its_arguments() {
        let line = |a: PrAction| args(42, &a).unwrap().0.join(" ");
        let merge = |method, automatic| {
            line(PrAction::Merge {
                method,
                automatic,
                head: "abc1".into(),
            })
        };
        assert_eq!(
            merge(Some(MergeMethod::Squash), true),
            "pr merge 42 --squash --auto --match-head-commit=abc1"
        );
        assert_eq!(merge(None, false), "pr merge 42 --match-head-commit=abc1");
        assert_eq!(line(PrAction::StopAutomatic), "pr merge 42 --disable-auto");
        let react = line(PrAction::React {
            id: "C1".into(),
            reaction: Reaction::ThumbsDown,
            on: false,
        });
        assert!(react.contains("removeReaction(input:{subjectId:$id,content:THUMBS_DOWN})"));
        let open = line(PrAction::Resolve {
            thread: "T1".into(),
            resolved: false,
        });
        assert!(
            open.contains("unresolveReviewThread(input:{threadId:$id})") && open.ends_with("id=T1")
        );
        let bad = PrAction::Merge {
            method: None,
            automatic: false,
            head: "--admin".into(),
        };
        assert!(args(42, &bad).is_err());
    }
}
