//! GitHub issues and pull requests through the user's `gh`.

use super::{
    Choice, Filter, Issue, IssueComment, IssueEdit, IssueError, IssuePage, all, text, when,
};
use crate::github::{gh, gh_with};
use serde_json::{Value, json};
use std::path::Path;

/// What is read of each issue.
const FIELDS: &str = "number,title,url,state,labels,assignees,updatedAt";

/// Who gh is signed in as.
pub async fn who(dir: &Path) -> Result<String, IssueError> {
    let user = gh(dir, &["api", "user", "--jq", ".login"]).await?;
    Ok(user.trim().into())
}

/// The open issues or pull requests that `filter` asks for, newest change first.
pub async fn list(dir: &Path, filter: &Filter) -> Result<Vec<Issue>, IssueError> {
    let kind = if filter.pulls { "pr" } else { "issue" };
    let fields = if filter.pulls {
        format!("{FIELDS},isDraft")
    } else {
        FIELDS.into()
    };
    if let Some(n) = filter.number() {
        // One that does not exist is simply not found.
        let found = gh(dir, &[kind, "view", &n.to_string(), "--json", &fields]).await;
        return Ok(found
            .ok()
            .and_then(|t| read(&parse(&t)))
            .into_iter()
            .collect());
    }
    let search = format!("{} sort:updated-desc", filter.query.trim());
    let limit = filter.limit().to_string();
    let mut args = vec![
        kind, "list", "--json", &fields, "--limit", &limit, "--search", &search,
    ];
    if filter.mine {
        args.extend([
            if filter.pulls {
                "--author"
            } else {
                "--assignee"
            },
            "@me",
        ]);
    }
    Ok(all(&parse(&gh(dir, &args).await?), read))
}

/// gh's JSON; null when it is none.
pub(super) fn parse(json: &str) -> Value {
    serde_json::from_str(json).unwrap_or_default()
}

/// Reads one issue or pull request.
pub(super) fn read(v: &Value) -> Option<Issue> {
    let number = v["number"].as_u64()?;
    let state = if v["isDraft"] == true {
        "draft".into()
    } else {
        text(&v["state"]).to_lowercase()
    };
    let people: Vec<_> = all(&v["assignees"], |a| a["login"].as_str().map(String::from));
    Some(Issue {
        id: number.to_string(),
        label: format!("#{number}"),
        title: text(&v["title"]),
        url: text(&v["url"]),
        state,
        labels: all(&v["labels"], |l| l["name"].as_str().map(String::from)),
        assignee: Some(people.join(", ")).filter(|p| !p.is_empty()),
        priority: None,
        updated_at: when(&v["updatedAt"]),
    })
}

/// The states an issue of GitHub or GitLab can have.
pub(super) fn states() -> Vec<Choice> {
    ["open", "closed"]
        .map(|s| Choice {
            id: s.into(),
            name: s.into(),
        })
        .into()
}

/// An issue with its text, its comments and who can take it.
pub async fn page(dir: &Path, id: u32) -> Result<IssuePage, IssueError> {
    let id = id.to_string();
    let fields = format!("{FIELDS},body,comments");
    let view = ["issue", "view", &id, "--json", &fields];
    let people = ["api", "repos/{owner}/{repo}/assignees?per_page=100"];
    // Without the right to assign, there is nobody to pick.
    let (view, people) = tokio::join!(gh(dir, &view), gh(dir, &people));
    let v = parse(&view?);
    Ok(IssuePage {
        issue: read(&v).ok_or_else(|| IssueError::Refused("unreadable issue".into()))?,
        body: text(&v["body"]),
        comments: all(&v["comments"], |c| {
            Some(IssueComment {
                author: text(&c["author"]["login"]),
                at: when(&c["createdAt"]),
                body: text(&c["body"]),
            })
        }),
        states: states(),
        priorities: Vec::new(),
        people: all(&parse(&people.unwrap_or_default()), |p| {
            let login = text(&p["login"]);
            Some(Choice {
                id: login.clone(),
                name: login,
            })
        }),
    })
}

/// Calls GitHub's API about this repository, with `body` as JSON.
async fn api(dir: &Path, method: &str, path: &str, body: &Value) -> Result<Value, IssueError> {
    let path = format!("repos/{{owner}}/{{repo}}/{path}");
    let args = ["api", "-X", method, &path, "--input", "-"];
    Ok(parse(&gh_with(dir, &args, Some(&body.to_string())).await?))
}

/// The call that makes `edit`: method, path under the repository, body.
pub(super) fn change(
    id: u32,
    edit: &IssueEdit,
) -> Result<(&'static str, String, Value), IssueError> {
    let issue = format!("issues/{id}");
    Ok(match edit {
        IssueEdit::State { id } => ("PATCH", issue, json!({ "state": id })),
        IssueEdit::Assignee { id } => {
            let people: Vec<&String> = id.iter().collect();
            ("PATCH", issue, json!({ "assignees": people }))
        }
        IssueEdit::Comment { body } => {
            ("POST", format!("{issue}/comments"), json!({ "body": body }))
        }
        IssueEdit::Priority { .. } => return Err(IssueError::Refused("no priorities".into())),
    })
}

/// Makes a change.
pub async fn edit(dir: &Path, id: u32, edit: &IssueEdit) -> Result<(), IssueError> {
    let (method, path, body) = change(id, edit)?;
    api(dir, method, &path, &body).await?;
    Ok(())
}

/// Opens a new issue.
pub async fn create(dir: &Path, title: &str, body: &str) -> Result<Issue, IssueError> {
    let v = api(
        dir,
        "POST",
        "issues",
        &json!({ "title": title, "body": body }),
    )
    .await?;
    created(&v).ok_or_else(|| IssueError::Refused("unreadable issue".into()))
}

/// Reads a new issue: the API names some fields differently from `gh issue`.
pub(super) fn created(v: &Value) -> Option<Issue> {
    let mut issue = read(v)?;
    issue.url = text(&v["html_url"]);
    issue.updated_at = when(&v["updated_at"]);
    Some(issue)
}
