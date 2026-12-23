//! The calls to Linear and Jira: https only, with a time limit, and never on to another address,
//! so a key goes to the service it was made for and nowhere else.

use super::IssueError;
use reqwest::header::{AUTHORIZATION, HeaderValue};
use reqwest::{Method, StatusCode};
use serde_json::Value;
use std::time::Duration;
use tauri::Url;

const TIMEOUT: Duration = Duration::from_secs(30);

/// A service with the header that signs the user in to it.
pub struct Web {
    client: reqwest::Client,
    /// The start of every address, without the last `/`.
    base: String,
    auth: Option<HeaderValue>,
}

impl Web {
    /// `base` must be https; only this computer's own (the tests' servers) may be without.
    pub fn new(base: &str, auth: Option<&str>) -> Result<Self, IssueError> {
        let url = Url::parse(base.trim()).map_err(|_| IssueError::Address)?;
        let own = matches!(url.host_str(), Some("127.0.0.1" | "localhost"));
        let plain = url.username().is_empty() && url.password().is_none();
        if !plain || !(url.scheme() == "https" || (own && url.scheme() == "http")) {
            return Err(IssueError::Address);
        }
        let auth = auth
            .map(|a| {
                let mut value = HeaderValue::from_str(a).map_err(|_| IssueError::SignedOut)?;
                value.set_sensitive(true);
                Ok::<_, IssueError>(value)
            })
            .transpose()?;
        let client = reqwest::Client::builder()
            .timeout(TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(offline)?;
        let base = url.as_str().trim_end_matches('/').to_string();
        Ok(Self { client, base, auth })
    }

    /// Calls `path` (`/…`), with `body` as JSON; an empty reply is null.
    pub async fn call(
        &self,
        method: Method,
        path: &str,
        query: &[(&str, &str)],
        body: Option<&Value>,
    ) -> Result<Value, IssueError> {
        let mut url =
            Url::parse(&format!("{}{path}", self.base)).map_err(|_| IssueError::Address)?;
        if !query.is_empty() {
            url.query_pairs_mut().extend_pairs(query);
        }
        let mut request = self.client.request(method, url);
        if let Some(auth) = &self.auth {
            request = request.header(AUTHORIZATION, auth.clone());
        }
        if let Some(body) = body {
            request = request
                .header("Content-Type", "application/json")
                .body(body.to_string());
        }
        let reply = request.send().await.map_err(offline)?;
        let status = reply.status();
        let bytes = reply.bytes().await.map_err(offline)?;
        let v: Value = serde_json::from_slice(&bytes).unwrap_or_default();
        if status.is_success() {
            return Ok(v);
        }
        // Linear answers a wrong key with 400 and this code.
        let code = &v["errors"][0]["extensions"]["code"];
        if status == StatusCode::UNAUTHORIZED || code == "AUTHENTICATION_ERROR" {
            return Err(IssueError::SignedOut);
        }
        Err(IssueError::Refused(
            words(&v).unwrap_or_else(|| status.to_string()),
        ))
    }
}

/// The address is left out of the message: it may hold what the user searched for.
fn offline(e: reqwest::Error) -> IssueError {
    IssueError::Offline(e.without_url().to_string())
}

/// What went wrong, in the service's words: Jira's lists and Linear's errors.
pub(super) fn words(v: &Value) -> Option<String> {
    let mut said = super::all(&v["errorMessages"], |m| m.as_str().map(String::from));
    if let Some(fields) = v["errors"].as_object() {
        said.extend(fields.values().filter_map(|m| m.as_str().map(String::from)));
    }
    said.extend(super::all(&v["errors"], |e| {
        let shown = &e["extensions"]["userPresentableMessage"];
        shown.as_str().or(e["message"].as_str()).map(String::from)
    }));
    said.extend(v["message"].as_str().map(String::from));
    (!said.is_empty()).then(|| said.join("\n"))
}
