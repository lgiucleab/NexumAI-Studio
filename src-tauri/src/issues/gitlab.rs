//! GitLab issues and merge requests through the user's `glab`, which fills in `:id` with the
//! repository's project.

use super::github::{parse, states};
use super::{
    Filter, Issue, IssueComment, IssueEdit, IssueError, IssuePage, all, choice, text, when,
};
use crate::git::{GitError, NETWORK_TIMEOUT, run_full};
use serde_json::{Value, json};
use std::ffi::OsStr;
use std::path::Path;

/// Calls GitLab's API; `body` makes it a change.
async fn api(
    dir: &Path,
    method: &str,
    path: &str,
    body: Option<&Value>,
) -> Result<Value, IssueError> {
    let mut args = vec!["api", "-X", method, path];
    let body = body.map(Value::to_string);
    if body.is_some() {
        args.extend(["-H", "Content-Type: application/json", "--input", "-"]);
    }
    let args: Vec<&OsStr> = args.into_iter().map(OsStr::new).collect();
    let out = run_full(
        OsStr::new("glab"),
        dir,
        &args,
        NETWORK_TIMEOUT,
        body.as_deref(),
    )
    .await;
    match out {
        Ok(json) => Ok(parse(&json)),
        Err(GitError::Missing) => Err(IssueError::NoGlab),
        Err(e) => Err(e.into()),
    }
}

/// Who glab is signed in as.
pub async fn who(dir: &Path) -> Result<String, IssueError> {
    Ok(text(&api(dir, "GET", "user", None).await?["username"]))
}

/// The address of the list `filter` asks for.
pub(super) fn list_path(filter: &Filter) -> String {
    let kind = if filter.pulls {
        "merge_requests"
    } else {
        "issues"
    };
    let path = format!(
        "projects/:id/{kind}?per_page={}&order_by=updated_at",
        filter.limit()
    );
    if let Some(n) = filter.number() {
        return format!("{path}&iids[]={n}");
    }
    let mut path = format!("{path}&state=opened");
    if filter.mine {
        let scope = if filter.pulls {
            "created_by_me"
        } else {
            "assigned_to_me"
        };
        path = format!("{path}&scope={scope}");
    }
    let query = filter.query.trim();
    if !query.is_empty() {
        // Any address will do: only its query is used.
        let search = tauri::Url::parse_with_params("https://gitlab.com", [("search", query)]);
        path = format!(
            "{path}&{}",
            search
                .ok()
                .as_ref()
                .and_then(|u| u.query())
                .unwrap_or_default()
        );
    }
    path
}

/// The open issues or merge requests that `filter` asks for, newest change first.
pub async fn list(dir: &Path, filter: &Filter) -> Result<Vec<Issue>, IssueError> {
    let v = api(dir, "GET", &list_path(filter), None).await?;
    let mark = if filter.pulls { '!' } else { '#' };
    Ok(all(&v, |v| read(v, mark)))
}

/// Reads one issue (`#`) or merge request (`!`).
pub(super) fn read(v: &Value, mark: char) -> Option<Issue> {
    let number = v["iid"].as_u64()?;
    let state = match v["state"].as_str()? {
        "opened" if v["draft"] == true => "draft",
        "opened" => "open",
        other => other,
    };
    let people: Vec<_> = all(&v["assignees"], |a| a["name"].as_str().map(String::from));
    Some(Issue {
        id: number.to_string(),
        label: format!("{mark}{number}"),
        title: text(&v["title"]),
        url: text(&v["web_url"]),
        state: state.into(),
        labels: all(&v["labels"], |l| l.as_str().map(String::from)),
        assignee: Some(people.join(", ")).filter(|p| !p.is_empty()),
        priority: None,
        updated_at: when(&v["updated_at"]),
    })
}

/// An issue with its text, its comments and who can take it.
pub async fn page(dir: &Path, id: u32) -> Result<IssuePage, IssueError> {
    let issue = format!("projects/:id/issues/{id}");
    let notes = format!("{issue}/notes?sort=asc&per_page=100");
    let (issue, notes, people) = tokio::join!(
        api(dir, "GET", &issue, None),
        api(dir, "GET", &notes, None),
        api(dir, "GET", "projects/:id/members/all?per_page=100", None)
    );
    let v = issue?;
    Ok(IssuePage {
        issue: read(&v, '#').ok_or_else(|| IssueError::Refused("unreadable issue".into()))?,
        body: text(&v["description"]),
        comments: all(&notes?, note),
        states: states(),
        priorities: Vec::new(),
        people: all(&people.unwrap_or_default(), |p| choice(p, "name")),
    })
}

/// Reads one comment; GitLab's own notes ("changed the label") are none.
pub(super) fn note(v: &Value) -> Option<IssueComment> {
    (v["system"] != true).then(|| IssueComment {
        author: text(&v["author"]["name"]),
        at: when(&v["created_at"]),
        body: text(&v["body"]),
    })
}

/// The call that makes `edit`: method, path, body.
pub(super) fn change(
    id: u32,
    edit: &IssueEdit,
) -> Result<(&'static str, String, Value), IssueError> {
    let issue = format!("projects/:id/issues/{id}");
    Ok(match edit {
        IssueEdit::State { id } => {
            let event = if id == "closed" { "close" } else { "reopen" };
            ("PUT", issue, json!({ "state_event": event }))
        }
        IssueEdit::Assignee { id } => {
            // 0 is GitLab's nobody.
            let id = id
                .as_deref()
                .and_then(|id| id.parse::<u64>().ok())
                .unwrap_or(0);
            ("PUT", issue, json!({ "assignee_ids": [id] }))
        }
        IssueEdit::Comment { body } => ("POST", format!("{issue}/notes"), json!({ "body": body })),
        IssueEdit::Priority { .. } => return Err(IssueError::Refused("no priorities".into())),
    })
}

/// Makes a change.
pub async fn edit(dir: &Path, id: u32, edit: &IssueEdit) -> Result<(), IssueError> {
    let (method, path, body) = change(id, edit)?;
    api(dir, method, &path, Some(&body)).await?;
    Ok(())
}

/// Opens a new issue.
pub async fn create(dir: &Path, title: &str, body: &str) -> Result<Issue, IssueError> {
    let new = json!({ "title": title, "description": body });
    let v = api(dir, "POST", "projects/:id/issues", Some(&new)).await?;
    read(&v, '#').ok_or_else(|| IssueError::Refused("unreadable issue".into()))
}
