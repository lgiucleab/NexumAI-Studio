//! The MCP servers of a running chat (Phase 4 §6.2.12): what `/mcp` lists and changes, asked of
//! the CLI itself. Claude answers over its control requests, Codex over its app-server. Signing in
//! opens the page the CLI names; the CLI waits for the answer and keeps the token, never Nexum.
//! The mapping follows Orca's (https://github.com/stablyai/orca), MIT, Copyright (c) 2026
//! Lovecast Inc.

use super::AdapterError;
use super::child::Wire;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::time::Duration;

/// How long the CLI may take: reconnecting waits for the server.
const TIMEOUT: Duration = Duration::from_secs(45);
/// The most a server's error message shows.
const ERROR_CHARS: usize = 160;
/// The most pages of servers asked of Codex.
const MAX_PAGES: usize = 20;

/// How a server is doing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum McpStatus {
    Connected,
    NeedsAuth,
    Failed,
    /// Connecting now.
    Pending,
    Disabled,
}

/// One MCP server of a chat. Its configuration is left out: it can hold secrets.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct McpServer {
    pub name: String,
    pub status: McpStatus,
    /// How many tools it has, once connected.
    pub tools: Option<u32>,
    pub error: Option<String>,
    pub can_sign_in: bool,
    pub can_reconnect: bool,
    pub can_toggle: bool,
}

/// What to do before listing the servers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum McpAction {
    List,
    SignIn { server: String },
    Reconnect { server: String },
    Toggle { server: String, enabled: bool },
}

/// The servers after the action.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct McpServers {
    pub servers: Vec<McpServer>,
    /// The page to sign in on, after `SignIn`.
    pub url: Option<String>,
}

/// A running CLI's MCP servers. Apart from the session, so a slow server never holds up a message.
#[derive(Clone)]
pub enum McpHandle {
    Claude(Wire),
    Codex {
        wire: Wire,
        thread: Option<String>,
        /// Where the chat works, whose own configuration counts too.
        dir: PathBuf,
    },
}

impl McpHandle {
    /// Runs `action` and returns the servers after it.
    pub async fn run(&self, action: &McpAction) -> Result<McpServers, AdapterError> {
        tokio::time::timeout(TIMEOUT, async {
            match self {
                McpHandle::Claude(wire) => claude(wire, action).await,
                McpHandle::Codex { wire, thread, dir } => {
                    let cwd = dir.to_string_lossy();
                    codex(wire, thread.as_deref(), &cwd, action).await
                }
            }
        })
        .await
        .unwrap_or_else(|_| {
            Err(AdapterError::Protocol(
                "the CLI did not answer in time".into(),
            ))
        })
    }
}

/// Sends Claude a control request and waits for its reply.
pub async fn control(wire: &Wire, request: Value) -> Result<Value, AdapterError> {
    wire.call(|id| {
        json!({"type": "control_request", "request_id": format!("nexum-{id}"), "request": request})
    })
    .await
}

/// [`McpHandle::run`] for Claude.
async fn claude(wire: &Wire, action: &McpAction) -> Result<McpServers, AdapterError> {
    let request = match action {
        McpAction::List => None,
        McpAction::SignIn { server } => {
            Some(json!({"subtype": "mcp_authenticate", "serverName": server}))
        }
        McpAction::Reconnect { server } => {
            Some(json!({"subtype": "mcp_reconnect", "serverName": server}))
        }
        McpAction::Toggle { server, enabled } => {
            Some(json!({"subtype": "mcp_toggle", "serverName": server, "enabled": enabled}))
        }
    };
    let url = match request {
        Some(r) => control(wire, r).await?["authUrl"]
            .as_str()
            .map(String::from),
        None => None,
    };
    let status = control(wire, json!({"subtype": "mcp_status"})).await?;
    let servers = list(&status["mcpServers"])
        .iter()
        .filter_map(claude_server)
        .collect();
    Ok(McpServers { servers, url })
}

/// One row of Claude's `mcp_status`.
fn claude_server(row: &Value) -> Option<McpServer> {
    let status = match row["status"].as_str() {
        Some("connected") => McpStatus::Connected,
        Some("needs-auth") => McpStatus::NeedsAuth,
        Some("disabled") => McpStatus::Disabled,
        Some("pending") => McpStatus::Pending,
        _ => McpStatus::Failed,
    };
    let on = status != McpStatus::Disabled;
    // It refuses to sign in to servers that are local programs.
    let web = matches!(
        row["config"]["type"].as_str(),
        Some("http" | "sse" | "claudeai-proxy")
    );
    Some(McpServer {
        name: row["name"].as_str()?.into(),
        status,
        tools: (status == McpStatus::Connected).then(|| list(&row["tools"]).len() as u32),
        error: error(status, row["error"].as_str()),
        can_sign_in: web && on,
        can_reconnect: on,
        can_toggle: true,
    })
}

/// [`McpHandle::run`] for Codex.
async fn codex(
    wire: &Wire,
    thread: Option<&str>,
    cwd: &str,
    action: &McpAction,
) -> Result<McpServers, AdapterError> {
    let ask = |method: &'static str, params: Value| {
        wire.call(move |id| json!({"id": id, "method": method, "params": params}))
    };
    let mut url = None;
    match action {
        McpAction::List => {}
        McpAction::SignIn { server } => {
            let params = json!({"name": server, "threadId": thread, "timeoutSecs": 300});
            let login = ask("mcpServer/oauth/login", params).await?;
            url = login["authorizationUrl"].as_str().map(String::from);
        }
        McpAction::Reconnect { .. } => {
            ask("config/mcpServer/reload", Value::Null).await?;
        }
        McpAction::Toggle { server, enabled } => {
            // The name becomes part of a key path: only a plain one means that server.
            if !plain(server) {
                return Err(AdapterError::Unsupported("turning this server on or off"));
            }
            let edit = json!({"keyPath": format!("mcp_servers.{server}.enabled"),
                "value": enabled, "mergeStrategy": "upsert"});
            let params = json!({"edits": [edit], "reloadUserConfig": true});
            ask("config/batchWrite", params).await?;
        }
    }
    let config = ask("config/read", json!({"includeLayers": true, "cwd": cwd})).await?;
    let mut rows = Vec::new();
    let mut cursor = Value::Null;
    for _ in 0..MAX_PAGES {
        let params = json!({"threadId": thread, "detail": "toolsAndAuthOnly", "cursor": cursor});
        let page = ask("mcpServerStatus/list", params).await?;
        rows.extend(list(&page["data"]).iter().cloned());
        cursor = page["nextCursor"].clone();
        if cursor.is_null() {
            break;
        }
    }
    Ok(McpServers {
        servers: codex_servers(&rows, &config),
        url,
    })
}

/// Codex's `mcpServerStatus/list` rows, with what `config/read` says of each, and the servers
/// only the configuration names (the ones turned off).
fn codex_servers(rows: &[Value], config: &Value) -> Vec<McpServer> {
    let all = config["config"]["mcp_servers"].as_object();
    // Only the user's own file can be written; a project's or a plugin's server can't be switched.
    let own = list(&config["layers"])
        .iter()
        .find(|l| l["name"]["type"] == "user")
        .and_then(|l| l["config"]["mcp_servers"].as_object());
    let off = |name: &str| all.is_some_and(|m| m.get(name).is_some_and(|s| s["enabled"] == false));
    let mut servers: Vec<McpServer> = rows
        .iter()
        .filter_map(|row| {
            let name = row["name"].as_str()?;
            let signed_out = row["authStatus"] == "notLoggedIn";
            let status = match row["runtimeStatus"].as_str() {
                _ if off(name) => McpStatus::Disabled,
                Some("connected") => McpStatus::Connected,
                Some("authenticationRequired") => McpStatus::NeedsAuth,
                Some("failed" | "cancelled") => McpStatus::Failed,
                Some("disabled") => McpStatus::Disabled,
                Some(_) => McpStatus::Pending,
                None if signed_out => McpStatus::NeedsAuth,
                None if row["toolsError"].is_string() => McpStatus::Failed,
                None => McpStatus::Connected,
            };
            Some(McpServer {
                name: name.into(),
                status,
                tools: (status == McpStatus::Connected)
                    .then(|| row["tools"].as_object().map_or(0, |t| t.len()) as u32),
                error: error(status, row["toolsError"].as_str()),
                can_sign_in: status != McpStatus::Disabled
                    && (signed_out || row["authStatus"] == "oAuth"),
                can_reconnect: status == McpStatus::Failed,
                can_toggle: row["pluginId"].is_null()
                    && plain(name)
                    && own.is_some_and(|o| o.contains_key(name)),
            })
        })
        .collect();
    for name in all.into_iter().flat_map(|m| m.keys()) {
        if !servers.iter().any(|s| s.name == *name) {
            servers.push(McpServer {
                name: name.clone(),
                status: match off(name) {
                    true => McpStatus::Disabled,
                    false => McpStatus::Pending,
                },
                tools: None,
                error: None,
                can_sign_in: false,
                can_reconnect: false,
                can_toggle: plain(name) && own.is_some_and(|o| o.contains_key(name)),
            });
        }
    }
    servers
}

/// Whether `name` is one plain part of a TOML key.
fn plain(name: &str) -> bool {
    !name.is_empty()
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// The items of a JSON list; none when it isn't one.
pub(super) fn list(v: &Value) -> &[Value] {
    v.as_array().map_or(&[], Vec::as_slice)
}

/// A failed server's reason, on one short line.
fn error(status: McpStatus, text: Option<&str>) -> Option<String> {
    let text = text.filter(|_| status == McpStatus::Failed)?;
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    (!line.is_empty()).then(|| line.chars().take(ERROR_CHARS).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claudes_rows_say_what_each_server_can_do_and_never_its_configuration() {
        let row = |status: &str, kind: &str| {
            claude_server(
                &json!({"name": "s", "status": status, "error": "no\n route",
                "config": {"type": kind, "headers": {"Authorization": "secret"}},
                "tools": [{"name": "a"}, {"name": "b"}]}),
            )
            .unwrap()
        };
        let on = row("connected", "http");
        assert_eq!((on.tools, on.error.as_deref()), (Some(2), None));
        assert!(!serde_json::to_string(&on).unwrap().contains("secret"));
        let failed = row("failed", "stdio");
        assert_eq!(failed.error.as_deref(), Some("no route"));
        assert!(!failed.can_sign_in && failed.can_reconnect);
        assert!(row("needs-auth", "sse").can_sign_in);
        let off = row("disabled", "http");
        assert!(!off.can_sign_in && !off.can_reconnect && off.can_toggle);
    }

    #[test]
    fn codexs_servers_come_from_its_status_and_its_configuration() {
        let rows = [
            json!({"name": "linear", "runtimeStatus": "connected", "tools": {"a": {}}, "authStatus": "oAuth"}),
            json!({"name": "figma", "authStatus": "notLoggedIn"}),
            json!({"name": "db", "runtimeStatus": "failed", "toolsError": "refused"}),
            json!({"name": "closed", "runtimeStatus": "connected"}),
        ];
        let config = json!({
            "config": {"mcp_servers": {"linear": {}, "db": {}, "closed": {"enabled": false}, "off": {"enabled": false}}},
            "layers": [{"name": {"type": "user"}, "config": {"mcp_servers": {"linear": {}, "off": {}}}}]
        });
        let got = codex_servers(&rows, &config);
        let of = |name: &str| got.iter().find(|s| s.name == name).unwrap();
        assert_eq!(of("linear").tools, Some(1));
        assert!(of("linear").can_toggle && !of("db").can_toggle);
        assert_eq!(of("figma").status, McpStatus::NeedsAuth);
        assert!(of("figma").can_sign_in && of("db").can_reconnect);
        assert_eq!(of("db").error.as_deref(), Some("refused"));
        assert_eq!(of("closed").status, McpStatus::Disabled);
        assert_eq!(of("off").status, McpStatus::Disabled);
        assert!(of("off").can_toggle);
    }
}
