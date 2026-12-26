//! MCP Apps (SEP-1865, Phase 4 §6.2.12): tools whose result comes with a page of its own. Which
//! tool has one, its page, and what a page asks of its server all go through the CLI that ran
//! the tool, as Orca does (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

use super::AdapterError;
use super::mcp::{McpHandle, control, list};
use crate::events::McpAppRef;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::time::Duration;

/// How long a page may take to be read.
const READ_TIMEOUT: Duration = Duration::from_secs(30);
/// How long a tool may run for a page: the CLI may ask the user first.
const CALL_TIMEOUT: Duration = Duration::from_secs(300);
/// The longest page address taken.
const MAX_URI: usize = 4096;

/// A tool that has a page.
#[derive(Debug, Clone, PartialEq)]
pub struct AppTool {
    pub server: String,
    pub tool: String,
    pub uri: String,
    /// The tool as MCP defines it, which the page reads.
    pub definition: Value,
}

/// What a page asks of the server it came from.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum McpAppRequest {
    CallTool { tool: String, arguments: Value },
    ReadResource { uri: String },
}

impl McpHandle {
    /// The page of the tool Claude calls `name`, or of `known`, which Codex names itself.
    /// `Ok(None)`: it has none.
    pub async fn app_tool(
        &self,
        name: &str,
        known: Option<McpAppRef>,
    ) -> Result<Option<AppTool>, AdapterError> {
        match (self, known) {
            (_, Some(k)) => {
                let definition = self.tool(&k.server, &k.tool).await?;
                Ok(uri(&json!(k.uri)).map(|uri| AppTool {
                    server: k.server,
                    tool: k.tool,
                    uri,
                    definition: definition.unwrap_or(Value::Null),
                }))
            }
            (McpHandle::Claude(wire), None) => {
                let ask = control(wire, json!({"subtype": "mcp_status"}));
                let status = within(READ_TIMEOUT, ask).await?;
                Ok(claude_app(&status, name))
            }
            (McpHandle::Codex { .. }, None) => Ok(None),
        }
    }

    /// Reads a resource of `server`.
    pub async fn read_resource(&self, server: &str, uri: &str) -> Result<Value, AdapterError> {
        within(READ_TIMEOUT, async {
            match self {
                McpHandle::Claude(wire) => {
                    let ask =
                        json!({"subtype": "mcp_read_resource", "serverName": server, "uri": uri});
                    control(wire, ask).await
                }
                McpHandle::Codex { wire, thread, .. } => {
                    let params = json!({"threadId": thread, "server": server, "uri": uri});
                    wire.call(
                        |id| json!({"id": id, "method": "mcpServer/resource/read", "params": params}),
                    )
                    .await
                }
            }
        })
        .await
    }

    /// Runs a tool of `server` for its page. The result stays out of the conversation. Only a
    /// tool the server lists, and doesn't keep from pages, can be run.
    pub async fn call_app_tool(
        &self,
        server: &str,
        tool: &str,
        arguments: &Value,
    ) -> Result<Value, AdapterError> {
        let listed = self.tool(server, tool).await?;
        if !listed.is_some_and(|t| for_pages(&t["_meta"])) {
            return Err(AdapterError::Protocol(format!(
                "The app cannot call {tool}."
            )));
        }
        within(CALL_TIMEOUT, async {
            match self {
                McpHandle::Claude(wire) => {
                    let ask = json!({"subtype": "mcp_call", "tool": claude_name(server, tool),
                        "arguments": arguments, "result_not_for_model": true,
                        "check_permissions": true});
                    control(wire, ask).await
                }
                McpHandle::Codex { wire, thread, .. } => {
                    let params = json!({"threadId": thread, "server": server, "tool": tool,
                        "arguments": arguments});
                    wire.call(
                        |id| json!({"id": id, "method": "mcpServer/tool/call", "params": params}),
                    )
                    .await
                }
            }
        })
        .await
    }

    /// `server`'s tool named `tool`, as the CLI lists it now.
    async fn tool(&self, server: &str, tool: &str) -> Result<Option<Value>, AdapterError> {
        within(READ_TIMEOUT, async {
            match self {
                McpHandle::Claude(wire) => {
                    let status = control(wire, json!({"subtype": "mcp_status"})).await?;
                    let name = claude_name(server, tool);
                    // Names fold (`a.b` and `a_b` are one to Claude): it must be the only one.
                    let found = claude_tools(&status, &name);
                    Ok(match found.as_slice() {
                        [(s, t)] if *s == server && t["name"] == tool => Some((*t).clone()),
                        _ => None,
                    })
                }
                McpHandle::Codex { wire, thread, .. } => {
                    let params = json!({"threadId": thread, "serverName": server,
                        "detail": "toolsAndAuthOnly"});
                    let page = wire
                        .call(|id| {
                            json!({"id": id, "method": "mcpServerStatus/list", "params": params})
                        })
                        .await?;
                    let row = list(&page["data"]).iter().find(|r| r["name"] == server);
                    Ok(row.and_then(|r| r["tools"].get(tool)).cloned())
                }
            }
        })
        .await
    }
}

/// `run`, or an error once `limit` has passed.
async fn within<T>(
    limit: Duration,
    run: impl Future<Output = Result<T, AdapterError>>,
) -> Result<T, AdapterError> {
    tokio::time::timeout(limit, run).await.unwrap_or_else(|_| {
        Err(AdapterError::Protocol(
            "the CLI did not answer in time".into(),
        ))
    })
}

/// The name Claude gives `server`'s `tool`: `mcp__<server>__<tool>`, other characters as `_`.
pub fn claude_name(server: &str, tool: &str) -> String {
    let part = |s: &str| -> String {
        let keep = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '-';
        s.chars().map(|c| if keep(c) { c } else { '_' }).collect()
    };
    let mut name = part(server);
    // Connectors of the user's Claude account also lose repeated and outer underscores.
    if server.starts_with("claude.ai ") {
        let words: Vec<&str> = name.split('_').filter(|w| !w.is_empty()).collect();
        name = words.join("_");
    }
    format!("mcp__{name}__{}", part(tool))
}

/// Every connected server's tool that Claude calls `name`, with its server.
fn claude_tools<'a>(status: &'a Value, name: &str) -> Vec<(&'a str, &'a Value)> {
    let servers = list(&status["mcpServers"]).iter();
    servers
        .filter(|s| s["status"] == "connected")
        .filter_map(|s| Some((s["name"].as_str()?, list(&s["tools"]))))
        .flat_map(|(server, tools)| tools.iter().map(move |t| (server, t)))
        .filter(|(server, t)| {
            t["name"]
                .as_str()
                .is_some_and(|t| claude_name(server, t) == name)
        })
        .collect()
}

/// The page of the tool Claude calls `name`; none when two tools share that name.
fn claude_app(status: &Value, name: &str) -> Option<AppTool> {
    let found = claude_tools(status, name);
    let [(server, tool)] = found.as_slice() else {
        return None;
    };
    let meta = &tool["_meta"];
    let uri = uri(&meta["ui"]["resourceUri"]).or_else(|| uri(&meta["ui/resourceUri"]))?;
    let hints = &tool["annotations"];
    Some(AppTool {
        server: (*server).into(),
        tool: tool["name"].as_str()?.into(),
        uri,
        // The CLI lists no input schema, which pages require, and shortens the hints' names.
        definition: json!({
            "name": tool["name"],
            "description": tool["description"].as_str().unwrap_or_default(),
            "inputSchema": {"type": "object"},
            "_meta": meta,
            "annotations": {
                "readOnlyHint": hints["readOnly"] == true,
                "destructiveHint": hints["destructive"] == true,
                "openWorldHint": hints["openWorld"] == true,
            },
        }),
    })
}

/// A page's address, when it is one.
fn uri(v: &Value) -> Option<String> {
    v.as_str()
        .filter(|u| u.starts_with("ui://") && u.len() <= MAX_URI)
        .map(String::from)
}

/// Whether pages may run a tool: one that says who may use it, and not pages, is the model's only.
fn for_pages(meta: &Value) -> bool {
    meta["ui"]["visibility"]
        .as_array()
        .is_none_or(|v| v.iter().any(|who| who == "app"))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// One connected server with one tool.
    fn server(name: &str, tool: &str, meta: Value) -> Value {
        json!({"name": name, "status": "connected", "tools": [{"name": tool, "_meta": meta}]})
    }

    #[test]
    fn claudes_name_for_a_tool_leads_back_to_its_page() {
        let meta = json!({"ui": {"resourceUri": "ui://charts/bar"}});
        let status = json!({"mcpServers": [server("claude.ai My  Charts", "draw.bar", meta)]});
        let got = claude_app(&status, "mcp__claude_ai_My_Charts__draw_bar").unwrap();
        assert_eq!(
            (got.server.as_str(), got.tool.as_str()),
            ("claude.ai My  Charts", "draw.bar")
        );
        assert_eq!(got.uri, "ui://charts/bar");
        assert!(claude_app(&status, "mcp__other__draw_bar").is_none());
    }

    #[test]
    fn a_shared_name_a_web_address_and_a_plain_tool_have_no_page() {
        let meta = json!({"ui/resourceUri": "ui://a/b"});
        let two =
            json!({"mcpServers": [server("a", "x.y", meta.clone()), server("a", "x_y", meta)]});
        assert!(claude_app(&two, "mcp__a__x_y").is_none());
        for meta in [
            json!({"ui": {"resourceUri": "https://a.test"}}),
            Value::Null,
        ] {
            let one = json!({"mcpServers": [server("a", "x", meta)]});
            assert!(claude_app(&one, "mcp__a__x").is_none());
        }
    }

    #[test]
    fn a_tool_for_the_model_only_is_kept_from_pages() {
        assert!(for_pages(&Value::Null));
        assert!(for_pages(&json!({"ui": {"visibility": ["model", "app"]}})));
        assert!(!for_pages(&json!({"ui": {"visibility": ["model"]}})));
    }
}
