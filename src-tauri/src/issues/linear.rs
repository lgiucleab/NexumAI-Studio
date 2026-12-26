//! Linear's issues, through its GraphQL API with a personal key the user makes there.

use super::web::{Web, words};
use super::{
    Choice, Filter, Issue, IssueComment, IssueEdit, IssueError, IssuePage, all, choice, text, when,
};
use reqwest::Method;
use serde_json::{Value, json};

/// The API's address.
pub const API: &str = "https://api.linear.app";

/// What is read of each issue.
const FIELDS: &str = "id identifier title url updatedAt priority priorityLabel
    state { name } assignee { displayName } labels { nodes { name } }";

/// Linear, signed in.
pub struct Linear(Web);

impl Linear {
    /// `api` is [`API`], or a test's server.
    pub fn new(api: &str, key: &str) -> Result<Self, IssueError> {
        Web::new(api, Some(key)).map(Self)
    }

    /// Asks one question; GraphQL reports most errors in a good reply.
    async fn ask(&self, query: &str, variables: Value) -> Result<Value, IssueError> {
        let body = json!({ "query": query, "variables": variables });
        let v = self
            .0
            .call(Method::POST, "/graphql", &[], Some(&body))
            .await?;
        match words(&v) {
            Some(said) => Err(IssueError::Refused(said)),
            None => Ok(v["data"].clone()),
        }
    }

    /// Whose key it is, and of which workspace.
    pub async fn who(&self) -> Result<String, IssueError> {
        let v = self
            .ask(
                "{ viewer { displayName organization { name } } }",
                json!({}),
            )
            .await?;
        let v = &v["viewer"];
        let name = v["displayName"].as_str().ok_or(IssueError::SignedOut)?;
        Ok(format!("{name}, {}", text(&v["organization"]["name"])))
    }

    /// The open issues `filter` asks for, newest change first.
    pub async fn list(&self, filter: &Filter) -> Result<Vec<Issue>, IssueError> {
        let term = filter.query.trim();
        let mut only = json!({ "state": { "type": { "nin": ["completed", "canceled"] } } });
        if filter.mine {
            only["assignee"] = json!({ "isMe": { "eq": true } });
        }
        let (query, field) = if term.is_empty() {
            (
                format!(
                    "query($first: Int!, $only: IssueFilter) {{
                        issues(first: $first, filter: $only, orderBy: updatedAt) {{ nodes {{ {FIELDS} }} }} }}"
                ),
                "issues",
            )
        } else {
            (
                format!(
                    "query($first: Int!, $only: IssueFilter, $term: String!) {{
                        searchIssues(term: $term, first: $first, filter: $only) {{ nodes {{ {FIELDS} }} }} }}"
                ),
                "searchIssues",
            )
        };
        let mut variables = json!({ "first": filter.limit(), "only": only });
        if !term.is_empty() {
            variables["term"] = json!(term);
        }
        let v = self.ask(&query, variables).await?;
        Ok(all(&v[field]["nodes"], read))
    }

    /// An issue with its text, its comments and what it can become.
    pub async fn page(&self, id: &str) -> Result<IssuePage, IssueError> {
        let query = format!(
            "query($id: String!) {{
                issuePriorityValues {{ priority label }}
                issue(id: $id) {{ {FIELDS} description
                    comments(first: 100) {{ nodes {{ body createdAt user {{ displayName }} }} }}
                    team {{ states {{ nodes {{ id name position }} }}
                        members(first: 100) {{ nodes {{ id displayName }} }} }} }} }}"
        );
        let v = self.ask(&query, json!({ "id": id })).await?;
        page(&v).ok_or_else(|| IssueError::Refused("unreadable issue".into()))
    }

    /// Makes a change.
    pub async fn edit(&self, id: &str, edit: &IssueEdit) -> Result<(), IssueError> {
        if let IssueEdit::Comment { body } = edit {
            let query = "mutation($id: String!, $body: String!) {
                commentCreate(input: { issueId: $id, body: $body }) { success } }";
            self.ask(query, json!({ "id": id, "body": body })).await?;
            return Ok(());
        }
        let query = "mutation($id: String!, $input: IssueUpdateInput!) {
            issueUpdate(id: $id, input: $input) { success } }";
        self.ask(query, json!({ "id": id, "input": change(edit) }))
            .await?;
        Ok(())
    }

    /// The teams a new issue can go to.
    pub async fn teams(&self) -> Result<Vec<Choice>, IssueError> {
        let v = self
            .ask("{ teams(first: 100) { nodes { id name } } }", json!({}))
            .await?;
        Ok(all(&v["teams"]["nodes"], |t| choice(t, "name")))
    }

    /// Opens a new issue in `team`.
    pub async fn create(&self, team: &str, title: &str, body: &str) -> Result<Issue, IssueError> {
        let query = format!(
            "mutation($input: IssueCreateInput!) {{
                issueCreate(input: $input) {{ issue {{ {FIELDS} }} }} }}"
        );
        let input = json!({ "teamId": team, "title": title, "description": body });
        let v = self.ask(&query, json!({ "input": input })).await?;
        read(&v["issueCreate"]["issue"])
            .ok_or_else(|| IssueError::Refused("unreadable issue".into()))
    }
}

/// The fields `edit` changes (a comment changes none).
fn change(edit: &IssueEdit) -> Value {
    match edit {
        IssueEdit::State { id } => json!({ "stateId": id }),
        IssueEdit::Priority { id } => json!({ "priority": id.parse::<u8>().unwrap_or(0) }),
        IssueEdit::Assignee { id } => json!({ "assigneeId": id }),
        IssueEdit::Comment { .. } => json!({}),
    }
}

/// Reads one issue.
fn read(v: &Value) -> Option<Issue> {
    Some(Issue {
        id: v["id"].as_str()?.into(),
        label: v["identifier"].as_str()?.into(),
        title: text(&v["title"]),
        url: text(&v["url"]),
        state: text(&v["state"]["name"]),
        labels: all(&v["labels"]["nodes"], |l| {
            l["name"].as_str().map(String::from)
        }),
        assignee: v["assignee"]["displayName"].as_str().map(String::from),
        priority: v["priorityLabel"].as_str().map(String::from),
        updated_at: when(&v["updatedAt"]),
    })
}

/// Reads an issue's page.
fn page(v: &Value) -> Option<IssuePage> {
    let i = &v["issue"];
    let mut states: Vec<&Value> = i["team"]["states"]["nodes"].as_array()?.iter().collect();
    states.sort_by(|a, b| {
        let at = |s: &Value| s["position"].as_f64().unwrap_or(0.0);
        at(a).total_cmp(&at(b))
    });
    let mut comments = all(&i["comments"]["nodes"], |c| {
        Some(IssueComment {
            author: text(&c["user"]["displayName"]),
            at: when(&c["createdAt"]),
            body: text(&c["body"]),
        })
    });
    comments.sort_by_key(|c| c.at);
    Some(IssuePage {
        issue: read(i)?,
        body: text(&i["description"]),
        comments,
        states: states
            .into_iter()
            .filter_map(|s| choice(s, "name"))
            .collect(),
        priorities: all(&v["issuePriorityValues"], |p| {
            Some(Choice {
                id: p["priority"].as_u64()?.to_string(),
                name: text(&p["label"]),
            })
        }),
        people: all(&i["team"]["members"]["nodes"], |p| choice(p, "displayName")),
    })
}
