//! Tests of what is read from each service, what each change sends, and that a key goes only to
//! its own service.

use super::jira::{Jira, Login, sign_in};
use super::linear::Linear;
use super::*;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// A filter for `query`.
fn filter(query: &str, pulls: bool, mine: bool) -> Filter {
    Filter {
        pulls,
        query: query.into(),
        mine,
        limit: 50,
    }
}

/// A server that answers each request with the first reply whose start its request line has,
/// and keeps what it was asked.
async fn server(replies: Vec<(&'static str, u16, String)>) -> (String, Arc<Mutex<Vec<String>>>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let asked = Arc::new(Mutex::new(Vec::new()));
    let log = asked.clone();
    tokio::spawn(async move {
        loop {
            let (mut s, _) = listener.accept().await.unwrap();
            let mut got = Vec::new();
            let mut buf = [0; 4096];
            loop {
                let n = s.read(&mut buf).await.unwrap_or(0);
                got.extend_from_slice(&buf[..n]);
                let text = String::from_utf8_lossy(&got).to_string();
                let length = text
                    .to_lowercase()
                    .split("content-length: ")
                    .nth(1)
                    .and_then(|t| t.split("\r\n").next().unwrap().parse::<usize>().ok())
                    .unwrap_or(0);
                let body = text.split_once("\r\n\r\n").map(|(_, b)| b.len());
                if n == 0 || body.is_some_and(|b| b >= length) {
                    break;
                }
            }
            let request = String::from_utf8_lossy(&got).to_string();
            let reply = replies
                .iter()
                .find(|(start, _, _)| request.starts_with(start));
            let (code, body) = reply.map_or((404, "{}".into()), |(_, c, b)| (*c, b.clone()));
            log.lock().unwrap().push(request);
            let head = format!(
                "HTTP/1.1 {code} X\r\nlocation: https://evil.example/\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                body.len()
            );
            let _ = s.write_all((head + &body).as_bytes()).await;
        }
    });
    (base, asked)
}

/// One issue of Linear.
const LINEAR: &str = r#"{"id":"u1","identifier":"ENG-214","title":"Slow","url":"https://linear.app/a/issue/ENG-214","updatedAt":"2026-12-20T10:00:00.000Z","priority":2,"priorityLabel":"High","state":{"name":"In Progress"},"assignee":{"displayName":"lucia"},"labels":{"nodes":[{"name":"bug"}]}"#;

#[test]
fn github_issues_and_drafts_are_read() {
    let v = github::parse(
        r#"[{"number":482,"title":"Login fails","url":"https://github.com/o/r/issues/482","state":"OPEN",
             "labels":[{"name":"bug"}],"assignees":[{"login":"lucia"},{"login":"omar"}],"updatedAt":"2026-12-20T10:00:00Z"},
            {"number":9,"title":"New","url":"u","state":"OPEN","isDraft":true,"labels":[],"assignees":[],"updatedAt":""},
            {"title":"no number"}]"#,
    );
    let list = all(&v, github::read);
    assert_eq!(list.len(), 2);
    let one = &list[0];
    assert_eq!((one.id.as_str(), one.label.as_str()), ("482", "#482"));
    assert_eq!(
        (one.state.as_str(), one.labels[0].as_str()),
        ("open", "bug")
    );
    assert_eq!(one.assignee.as_deref(), Some("lucia, omar"));
    assert_eq!(one.updated_at, 1_797_760_800_000);
    assert_eq!(
        (list[1].state.as_str(), &list[1].assignee),
        ("draft", &None)
    );
    let made = github::parse(
        r#"{"number":5,"title":"T","url":"https://api.github.com/x","html_url":"https://github.com/o/r/issues/5","state":"open","updated_at":"2026-12-20T10:00:00Z"}"#,
    );
    assert_eq!(
        github::created(&made).unwrap().url,
        "https://github.com/o/r/issues/5"
    );
}

#[test]
fn github_changes_replace_who_has_it() {
    let change = |e: &IssueEdit| github::change(4, e).map(|(m, p, b)| format!("{m} {p} {b}"));
    let assign = |id: Option<&str>| IssueEdit::Assignee {
        id: id.map(String::from),
    };
    assert_eq!(
        change(&assign(Some("lucia"))).unwrap(),
        r#"PATCH issues/4 {"assignees":["lucia"]}"#
    );
    assert_eq!(
        change(&assign(None)).unwrap(),
        r#"PATCH issues/4 {"assignees":[]}"#
    );
    let closed = IssueEdit::State {
        id: "closed".into(),
    };
    assert_eq!(
        change(&closed).unwrap(),
        r#"PATCH issues/4 {"state":"closed"}"#
    );
    let said = IssueEdit::Comment { body: "hi".into() };
    assert_eq!(
        change(&said).unwrap(),
        r#"POST issues/4/comments {"body":"hi"}"#
    );
}

#[test]
fn gitlab_is_asked_by_number_or_by_words() {
    let path = |q, pulls, mine| gitlab::list_path(&filter(q, pulls, mine));
    assert_eq!(
        path("a & b", false, true),
        "projects/:id/issues?per_page=50&order_by=updated_at&state=opened&scope=assigned_to_me&search=a+%26+b"
    );
    assert_eq!(
        path("!12", true, false),
        "projects/:id/merge_requests?per_page=50&order_by=updated_at&iids[]=12"
    );
    let v = github::parse(
        r#"{"iid":9,"title":"T","web_url":"u","state":"opened","draft":true,"labels":["bug"],"assignees":[{"name":"Omar"}],"updated_at":"2026-12-20T10:00:00.000Z"}"#,
    );
    let mr = gitlab::read(&v, '!').unwrap();
    assert_eq!((mr.label.as_str(), mr.state.as_str()), ("!9", "draft"));
    assert_eq!((mr.assignee.as_deref(), mr.labels.len()), (Some("Omar"), 1));
    assert!(gitlab::note(&github::parse(r#"{"system":true,"body":"changed"}"#)).is_none());
}

#[test]
fn gitlab_changes_use_its_own_words() {
    let change = |e: &IssueEdit| gitlab::change(4, e).map(|(m, p, b)| format!("{m} {p} {b}"));
    let closed = IssueEdit::State {
        id: "closed".into(),
    };
    assert_eq!(
        change(&closed).unwrap(),
        r#"PUT projects/:id/issues/4 {"state_event":"close"}"#
    );
    let nobody = IssueEdit::Assignee { id: None };
    assert_eq!(
        change(&nobody).unwrap(),
        r#"PUT projects/:id/issues/4 {"assignee_ids":[0]}"#
    );
}

#[test]
fn a_github_project_is_a_board() {
    let board = boards::read(
        &github::parse(r#"{"id":"P1"}"#),
        &github::parse(
            r#"{"fields":[{"id":"F0","name":"Title"},{"id":"F1","name":"Status","options":[{"id":"o1","name":"To do"},{"id":"o2","name":"Done"}]}]}"#,
        ),
        &github::parse(
            r#"{"items":[{"id":"I1","status":"Done","title":"x","content":{"number":460,"title":"Faster start","url":"https://github.com/o/r/issues/460"}},
                {"id":"I2","title":"An idea","content":{"type":"DraftIssue"}}]}"#,
        ),
    )
    .unwrap();
    assert_eq!(
        (board.id.as_str(), board.field.as_str(), board.columns.len()),
        ("P1", "F1", 2)
    );
    assert_eq!(board.cards[0].label.as_deref(), Some("#460"));
    assert_eq!(board.cards[0].column.as_deref(), Some("Done"));
    assert_eq!(
        (board.cards[1].title.as_str(), &board.cards[1].column),
        ("An idea", &None)
    );
}

#[tokio::test]
async fn linear_lists_searches_and_reads_an_issue() {
    let page = format!(
        r#"{{"data":{{"issues":{{"nodes":[{LINEAR}}}]}},"searchIssues":{{"nodes":[]}},
            "issuePriorityValues":[{{"priority":0,"label":"No priority"}},{{"priority":2,"label":"High"}}],
            "issue":{LINEAR},"description":"Takes a second",
              "comments":{{"nodes":[{{"body":"later","createdAt":"2026-12-22T10:00:00Z","user":{{"displayName":"b"}}}},{{"body":"first","createdAt":"2026-12-21T10:00:00Z","user":null}}]}},
              "team":{{"states":{{"nodes":[{{"id":"s2","name":"Done","position":2}},{{"id":"s1","name":"In Progress","position":1.5}}]}},"members":{{"nodes":[{{"id":"m1","displayName":"lucia"}}]}}}}}}}}}}"#
    );
    let (base, asked) = server(vec![("POST /graphql", 200, page)]).await;
    let linear = Linear::new(&base, "lin_key").unwrap();
    let list = linear.list(&filter("", false, true)).await.unwrap();
    assert_eq!(
        (list[0].label.as_str(), list[0].state.as_str()),
        ("ENG-214", "In Progress")
    );
    assert_eq!(list[0].priority.as_deref(), Some("High"));
    assert!(
        linear
            .list(&filter("quick open", false, false))
            .await
            .unwrap()
            .is_empty()
    );
    let page = linear.page("u1").await.unwrap();
    assert_eq!(page.body, "Takes a second");
    assert_eq!(page.comments[0].body, "first");
    assert_eq!(page.states[0].name, "In Progress");
    assert_eq!(
        (page.priorities[1].id.as_str(), page.people[0].name.as_str()),
        ("2", "lucia")
    );
    let asked = asked.lock().unwrap();
    assert!(asked[0].contains("authorization: lin_key"));
    assert!(asked[0].contains(r#""isMe":{"eq":true}"#));
    assert!(asked[1].contains(r#""term":"quick open""#));
}

#[tokio::test]
async fn a_wrong_key_and_a_refusal_are_told_apart() {
    let wrong = r#"{"errors":[{"message":"x","extensions":{"code":"AUTHENTICATION_ERROR"}}]}"#;
    let (base, _) = server(vec![("POST", 400, wrong.into())]).await;
    let who = Linear::new(&base, "k").unwrap().who().await;
    assert!(matches!(who, Err(IssueError::SignedOut)));
    let refused = r#"{"errors":[{"message":"x","extensions":{"userPresentableMessage":"No such team"}}],"data":null}"#;
    let (base, _) = server(vec![("POST", 200, refused.into())]).await;
    let made = Linear::new(&base, "k").unwrap().create("t", "a", "b").await;
    assert!(matches!(made, Err(IssueError::Refused(w)) if w == "No such team"));
}

#[tokio::test]
async fn jira_signs_in_reads_and_changes_an_issue() {
    let issue = r#"{"key":"ABC-1","fields":{"summary":"Dark theme","status":{"name":"To Do"},"priority":{"name":"High"},
        "assignee":null,"labels":["ui"],"updated":"2026-12-20T10:00:00.000+0000","description":"h1. Why",
        "comment":{"comments":[{"author":{"displayName":"Omar"},"created":"2026-12-20T10:00:00.000+0000","body":"*yes*"}]}}}"#;
    let (base, asked) = server(vec![
        ("GET /rest/api/2/myself", 200, r#"{"displayName":"Lucia"}"#.into()),
        ("GET /rest/api/2/issue/ABC-1/transitions", 200, r#"{"transitions":[{"id":"11","to":{"name":"To Do"}},{"id":"21","to":{"name":"Done"}}]}"#.into()),
        ("GET /rest/api/2/issue/ABC-1?", 200, issue.into()),
        ("GET /rest/api/2/search?jql=key", 400, r#"{"errorMessages":["no project"]}"#.into()),
        ("GET /rest/api/2/search?", 200, format!(r#"{{"issues":[{issue}]}}"#)),
        ("GET /rest/api/2/priority", 200, r#"[{"id":"2","name":"High"}]"#.into()),
        ("GET /rest/api/2/user/assignable/search", 200, r#"[{"name":"omar","displayName":"Omar"}]"#.into()),
        ("GET /rest/api/2/issue/createmeta/10/issuetypes", 200, r#"{"values":[{"id":"5","name":"Sub-task","subtask":true},{"id":"3","name":"Task"}]}"#.into()),
        ("PUT /rest/api/2/issue/ABC-1/assignee", 204, String::new()),
        ("POST /rest/api/2/issue/ABC-1/transitions", 204, String::new()),
        ("POST /rest/api/2/issue", 201, r#"{"key":"ABC-1"}"#.into()),
    ])
    .await;
    let (login, who) = sign_in(&format!("{base}/"), "", " pat ").await.unwrap();
    assert!(who.starts_with("Lucia, 127.0.0.1"));
    let jira = Jira::new(login).unwrap();
    let found = jira.list(&filter("abc-9", false, false)).await.unwrap();
    assert_eq!(found[0].url, format!("{base}/browse/ABC-1"));
    assert_eq!(found[0].updated_at, 1_797_760_800_000);
    let page = jira.page("ABC-1").await.unwrap();
    assert_eq!(
        (page.body.as_str(), page.comments[0].body.as_str()),
        ("# Why", "**yes**")
    );
    let states: Vec<_> = page
        .states
        .iter()
        .map(|s| (s.id.as_str(), s.name.as_str()))
        .collect();
    assert_eq!(states, [("", "To Do"), ("21", "Done")]);
    assert_eq!(page.people[0].id, "omar");
    jira.edit("ABC-1", &IssueEdit::Assignee { id: None })
        .await
        .unwrap();
    jira.edit("ABC-1", &IssueEdit::State { id: "21".into() })
        .await
        .unwrap();
    assert_eq!(jira.create("10", "T", "B").await.unwrap().label, "ABC-1");
    let asked = asked.lock().unwrap().join("\n");
    assert!(asked.contains("authorization: Bearer pat"));
    assert!(asked.contains(r#"{"name":null}"#));
    assert!(asked.contains(r#""issuetype":{"id":"3"}"#));
}

#[tokio::test]
async fn a_key_is_never_sent_in_the_clear_or_on_to_another_site() {
    for bad in [
        "http://jira.acme.dev",
        "ftp://jira.acme.dev",
        "https://me:x@jira.acme.dev",
        "not a site",
    ] {
        assert!(
            matches!(sign_in(bad, "", "t").await, Err(IssueError::Address)),
            "{bad}"
        );
    }
    let (base, asked) = server(vec![("GET", 302, String::new())]).await;
    assert!(sign_in(&base, "u", "p").await.is_err());
    assert_eq!(asked.lock().unwrap().len(), 1);
    // A page that is no answer is no sign-in.
    let (base, _) = server(vec![("GET", 200, "<html>".into())]).await;
    assert!(matches!(
        sign_in(&base, "u", "p").await,
        Err(IssueError::SignedOut)
    ));
}

#[tokio::test]
async fn a_user_with_a_token_signs_in_as_the_pair() {
    let (base, asked) = server(vec![("GET", 200, r#"{"displayName":"L"}"#.into())]).await;
    let login = Login {
        site: base.clone(),
        api: base,
        user: "me@example.com".into(),
        secret: "t".into(),
    };
    Jira::new(login).unwrap().who().await.unwrap();
    // me@example.com:t
    assert!(asked.lock().unwrap()[0].contains("authorization: Basic bWVAZXhhbXBsZS5jb206dA=="));
}
