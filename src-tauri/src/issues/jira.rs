//! Jira's issues, in Atlassian's cloud or on the user's own server, through version 2 of its
//! REST API: both have it, and its texts are plain (version 3's are trees). Sign-in as Orca's.

use super::web::Web;
use super::{
    Choice, Filter, Issue, IssueComment, IssueEdit, IssueError, IssuePage, all, choice, text, when,
};
use base64::Engine;
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

/// What is read of each issue.
const FIELDS: &str = "summary,status,priority,assignee,labels,updated";

/// How the user signs in to a site.
#[derive(Clone, Serialize, Deserialize)]
pub struct Login {
    /// The site's address, for the links.
    pub site: String,
    /// Where its API answers: the site, or Atlassian's gateway for a token with scopes.
    pub api: String,
    /// The email (cloud) or user name; empty for a token that stands alone.
    pub user: String,
    pub secret: String,
}

impl Login {
    /// The header that signs in: a user with a token or password, or a token alone.
    fn header(&self) -> String {
        if self.user.is_empty() {
            return format!("Bearer {}", self.secret);
        }
        let pair = format!("{}:{}", self.user, self.secret);
        let pair = base64::engine::general_purpose::STANDARD.encode(pair);
        format!("Basic {pair}")
    }
}

/// A Jira site, signed in.
pub struct Jira {
    web: Web,
    login: Login,
}

/// Checks a typed login and finds where its API answers; returns it with the user's name.
pub async fn sign_in(site: &str, user: &str, secret: &str) -> Result<(Login, String), IssueError> {
    let site = site.trim().trim_end_matches('/');
    let site = if site.contains("://") {
        site.to_string()
    } else {
        format!("https://{site}")
    };
    let login = Login {
        api: site.clone(),
        site,
        user: user.trim().into(),
        secret: secret.trim().into(),
    };
    match Jira::new(login.clone())?.who().await {
        Err(IssueError::SignedOut) if login.is_cloud() => {}
        other => return other.map(|who| (login, who)),
    }
    // A token with scopes works only through the gateway, which wants the site's id. Asking for
    // that sends no token.
    let v = Web::new(&login.site, None)?
        .call(Method::GET, "/_edge/tenant_info", &[], None)
        .await?;
    let id = v["cloudId"].as_str().ok_or(IssueError::SignedOut)?;
    if !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err(IssueError::SignedOut);
    }
    let login = Login {
        api: format!("https://api.atlassian.com/ex/jira/{id}"),
        ..login
    };
    let who = Jira::new(login.clone())?.who().await?;
    Ok((login, who))
}

impl Login {
    /// Whether the site is in Atlassian's cloud.
    fn is_cloud(&self) -> bool {
        let host = tauri::Url::parse(&self.site).ok();
        let host = host.as_ref().and_then(|u| u.host_str()).unwrap_or_default();
        host.ends_with(".atlassian.net") || host.ends_with(".jira-dev.com")
    }
}

impl Jira {
    pub fn new(login: Login) -> Result<Self, IssueError> {
        let web = Web::new(&login.api, Some(&login.header()))?;
        Ok(Self { web, login })
    }

    /// Reads `path` under the API.
    async fn get(&self, path: &str, query: &[(&str, &str)]) -> Result<Value, IssueError> {
        let path = format!("/rest/api/2/{path}");
        self.web.call(Method::GET, &path, query, None).await
    }

    /// Sends `body` to `path` under the API.
    async fn send(&self, method: Method, path: &str, body: &Value) -> Result<Value, IssueError> {
        let path = format!("/rest/api/2/{path}");
        self.web.call(method, &path, &[], Some(body)).await
    }

    /// Who is signed in, and where.
    pub async fn who(&self) -> Result<String, IssueError> {
        let v = self.get("myself", &[]).await?;
        // A site that answers anyone with a page has not signed the user in.
        let name = v["displayName"].as_str().ok_or(IssueError::SignedOut)?;
        let host = self.login.site.split_once("://").map_or("", |(_, h)| h);
        Ok(format!("{name}, {host}"))
    }

    /// The open issues `filter` asks for, newest change first.
    pub async fn list(&self, filter: &Filter) -> Result<Vec<Issue>, IssueError> {
        let path = if self.login.is_cloud() {
            "search/jql"
        } else {
            "search"
        };
        let limit = filter.limit().to_string();
        let mut found = Vec::new();
        for jql in searches(filter) {
            let query = [
                ("jql", jql.as_str()),
                ("fields", FIELDS),
                ("maxResults", &limit),
            ];
            match self.get(path, &query).await {
                Ok(v) => found = all(&v["issues"], |i| self.read(i)),
                // A key of a project that does not exist is an error: the words are tried next.
                Err(IssueError::Refused(_)) if key(&filter.query).is_some() => {}
                Err(e) => return Err(e),
            }
            if !found.is_empty() {
                break;
            }
        }
        Ok(found)
    }

    /// An issue with its text, its comments and what it can become.
    pub async fn page(&self, id: &str) -> Result<IssuePage, IssueError> {
        let issue = issue_path(id)?;
        let fields = format!("{FIELDS},description,comment");
        let fields = [("fields", fields.as_str())];
        let moves = format!("{issue}/transitions");
        let who = [("issueKey", id), ("maxResults", "100")];
        let (v, moves, priorities, people) = tokio::join!(
            self.get(&issue, &fields),
            self.get(&moves, &[]),
            self.get("priority", &[]),
            self.get("user/assignable/search", &who)
        );
        let v = v?;
        let issue = self
            .read(&v)
            .ok_or_else(|| IssueError::Refused("unreadable issue".into()))?;
        // What the user may not change is simply not offered.
        let states = states(&issue.state, &moves.unwrap_or_default());
        Ok(IssuePage {
            issue,
            body: markdown(&text(&v["fields"]["description"])),
            comments: all(&v["fields"]["comment"]["comments"], |c| {
                Some(IssueComment {
                    author: text(&c["author"]["displayName"]),
                    at: when(&c["created"]),
                    body: markdown(&text(&c["body"])),
                })
            }),
            states,
            priorities: all(&priorities.unwrap_or_default(), |p| choice(p, "name")),
            people: all(&people.unwrap_or_default(), person),
        })
    }

    /// Makes a change.
    pub async fn edit(&self, id: &str, edit: &IssueEdit) -> Result<(), IssueError> {
        let issue = issue_path(id)?;
        let (method, path, body) = match edit {
            // The state it already has.
            IssueEdit::State { id } if id.is_empty() => return Ok(()),
            IssueEdit::State { id } => (
                Method::POST,
                format!("{issue}/transitions"),
                json!({ "transition": { "id": id } }),
            ),
            IssueEdit::Priority { id } => (
                Method::PUT,
                issue,
                json!({ "fields": { "priority": { "id": id } } }),
            ),
            IssueEdit::Assignee { id } => {
                let field = if self.login.is_cloud() {
                    "accountId"
                } else {
                    "name"
                };
                (
                    Method::PUT,
                    format!("{issue}/assignee"),
                    json!({ field: id }),
                )
            }
            IssueEdit::Comment { body } => (
                Method::POST,
                format!("{issue}/comment"),
                json!({ "body": body }),
            ),
        };
        self.send(method, &path, &body).await?;
        Ok(())
    }

    /// The projects a new issue can go to.
    pub async fn projects(&self) -> Result<Vec<Choice>, IssueError> {
        let v = if self.login.is_cloud() {
            let v = self.get("project/search", &[("maxResults", "100")]).await?;
            v["values"].clone()
        } else {
            self.get("project", &[]).await?
        };
        Ok(all(&v, |p| choice(p, "name")))
    }

    /// Opens a new issue in `project`: a task, or the first kind it has.
    pub async fn create(
        &self,
        project: &str,
        title: &str,
        body: &str,
    ) -> Result<Issue, IssueError> {
        if !project.bytes().all(|b| b.is_ascii_digit()) {
            return Err(IssueError::Refused("no such project".into()));
        }
        let kinds = self
            .get(&format!("issue/createmeta/{project}/issuetypes"), &[])
            .await?;
        let kind = kind(&kinds).ok_or_else(|| IssueError::Refused("no kind of issue".into()))?;
        let new = json!({ "fields": {
            "project": { "id": project }, "issuetype": { "id": kind },
            "summary": title, "description": body
        }});
        let made = self.send(Method::POST, "issue", &new).await?;
        let path = issue_path(made["key"].as_str().unwrap_or_default())?;
        let v = self.get(&path, &[("fields", FIELDS)]).await?;
        self.read(&v)
            .ok_or_else(|| IssueError::Refused("unreadable issue".into()))
    }

    /// Reads one issue.
    fn read(&self, v: &Value) -> Option<Issue> {
        let key = v["key"].as_str()?;
        let f = &v["fields"];
        Some(Issue {
            id: key.into(),
            label: key.into(),
            title: text(&f["summary"]),
            url: format!("{}/browse/{key}", self.login.site),
            state: text(&f["status"]["name"]),
            labels: all(&f["labels"], |l| l.as_str().map(String::from)),
            assignee: f["assignee"]["displayName"].as_str().map(String::from),
            priority: f["priority"]["name"].as_str().map(String::from),
            updated_at: when(&f["updated"]),
        })
    }
}

/// The path of an issue; what does not look like a key never becomes part of an address.
fn issue_path(id: &str) -> Result<String, IssueError> {
    match key(id) {
        Some(key) => Ok(format!("issue/{key}")),
        None => Err(IssueError::Refused("no such issue".into())),
    }
}

/// `text` as an issue key (`ABC-12`), if it is one.
fn key(text: &str) -> Option<String> {
    let text = text.trim();
    let (project, number) = text.rsplit_once('-')?;
    let word = |c: u8| c.is_ascii_alphanumeric() || c == b'_';
    let good = project.starts_with(|c: char| c.is_ascii_alphabetic())
        && project.bytes().all(word)
        && !number.is_empty()
        && number.bytes().all(|c| c.is_ascii_digit());
    good.then(|| text.to_uppercase())
}

/// What to ask, one after the other until something is found: the issue whose key was typed,
/// then the words.
fn searches(filter: &Filter) -> Vec<String> {
    let mut all = Vec::new();
    if let Some(key) = key(&filter.query) {
        all.push(format!("key = \"{key}\""));
    }
    let mut jql = "statusCategory != Done".to_string();
    if filter.mine {
        jql += " AND assignee = currentUser()";
    }
    let words = filter.query.trim();
    if !words.is_empty() {
        let quoted = words.replace('\\', "\\\\").replace('"', "\\\"");
        jql += &format!(" AND text ~ \"{quoted}\"");
    }
    all.push(jql + " ORDER BY updated DESC");
    all
}

/// The state it has (which needs no change, so no id), then where it can go.
fn states(now: &str, moves: &Value) -> Vec<Choice> {
    let mut states = vec![Choice {
        id: String::new(),
        name: now.into(),
    }];
    states.extend(all(&moves["transitions"], |m| {
        let to = m["to"]["name"].as_str()?;
        (to != now).then_some(Choice {
            id: m["id"].as_str()?.into(),
            name: to.into(),
        })
    }));
    states
}

/// Someone who can take an issue: an account in the cloud, a user name on a server.
fn person(v: &Value) -> Option<Choice> {
    Some(Choice {
        id: v["accountId"].as_str().or(v["name"].as_str())?.into(),
        name: v["displayName"].as_str()?.into(),
    })
}

/// The kind a new issue gets: Task, else the first that stands on its own.
fn kind(v: &Value) -> Option<String> {
    // The cloud says `issueTypes`, a server `values`.
    let kinds = v["issueTypes"].as_array().or(v["values"].as_array())?;
    let own = |k: &&Value| k["subtask"] != true;
    let kind = kinds
        .iter()
        .filter(own)
        .find(|k| k["name"] == "Task")
        .or_else(|| kinds.iter().find(own))?;
    kind["id"].as_str().map(String::from)
}

/// Jira's own markup as Markdown.
/// shortcut: headings, links, code, bold and numbered lists; tables and colors stay as typed.
fn markdown(wiki: &str) -> String {
    use regex::Regex;
    use std::sync::LazyLock;
    static HEADING: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^h([1-6])\.\s+").unwrap());
    static LINK: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"\[([^|\]]+)\|([^|\]\s]+)(?:\|[^\]]*)?\]").unwrap());
    static BOLD: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(^|[\s(])\*(\S(?:[^*]*\S)?)\*").unwrap());
    static FENCE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^\{(?:code|noformat)(?::([a-zA-Z0-9+#]+))?[^}]*\}\s*$").unwrap()
    });
    let mut code = false;
    let lines = wiki.lines().map(|line| {
        if let Some(fence) = FENCE.captures(line.trim()) {
            code = !code;
            let language = fence.get(1).filter(|_| code).map_or("", |m| m.as_str());
            return format!("```{language}");
        }
        if code {
            return line.to_string();
        }
        let line = match line.strip_prefix("# ") {
            Some(rest) => format!("1. {rest}"),
            None => line.to_string(),
        };
        let line = HEADING.replace(&line, |c: &regex::Captures| {
            format!("{} ", "#".repeat(c[1].parse().unwrap_or(1)))
        });
        let line = BOLD.replace_all(&line, "$1**$2**");
        let line = LINK.replace_all(&line, "[$1]($2)");
        line.replace("{{", "`").replace("}}", "`")
    });
    lines.collect::<Vec<_>>().join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_is_looked_up_first_and_words_are_quoted() {
        let ask = |query: &str, mine| {
            searches(&Filter {
                pulls: false,
                query: query.into(),
                mine,
                limit: 50,
            })
        };
        assert_eq!(
            ask("", true),
            ["statusCategory != Done AND assignee = currentUser() ORDER BY updated DESC"]
        );
        assert_eq!(ask(" abc-12 ", false)[0], "key = \"ABC-12\"");
        assert_eq!(
            ask("say \"hi\" \\", false),
            ["statusCategory != Done AND text ~ \"say \\\"hi\\\" \\\\\" ORDER BY updated DESC"]
        );
    }

    #[test]
    fn only_a_key_becomes_part_of_an_address() {
        assert_eq!(issue_path("eng-7").unwrap(), "issue/ENG-7");
        for bad in ["../myself", "ENG-7/../x", "ENG-", "-7", "7-7", "ENG-7?x"] {
            assert!(issue_path(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn its_markup_becomes_markdown() {
        let wiki = "h2. Steps\n# Open *the* page\n* see [docs|https://a.dev/x]\n{code:rust}\nlet a = *b;\n{code}\nRun {{ls}}";
        let expected = "## Steps\n1. Open *the* page\n* see [docs](https://a.dev/x)\n```rust\nlet a = *b;\n```\nRun `ls`";
        assert_eq!(
            markdown(wiki),
            expected.replace("1. Open *the*", "1. Open **the**")
        );
    }
}
