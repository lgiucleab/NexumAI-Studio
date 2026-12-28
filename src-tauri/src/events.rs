//! Normalized events. Every CLI speaks its own output format; adapters
//! translate it into these types so the rest of Nexum (UI, storage, usage)
//! never depends on a particular CLI.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// The tool behind an MCP App and its page, as Codex names them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct McpAppRef {
    pub server: String,
    pub tool: String,
    pub uri: String,
}

/// One thing that happened in an agent session, in CLI-independent form.
/// Serialized with a `type` tag (e.g. `{"type":"text_delta","text":"hi"}`)
/// because the frontend and the `messages` table consume it as JSON.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum AgentEvent {
    /// The CLI started (or resumed) a conversation; `cli_session_id` is what `--resume` needs.
    SessionStarted {
        cli_session_id: String,
        model: Option<String>,
        /// The `/` commands that work in chat (not the terminal-only ones), by name.
        #[serde(default)]
        commands: Vec<String>,
        /// Which of `commands` are skills.
        #[serde(default)]
        skills: Vec<String>,
        /// Models the CLI offers for this session (OpenCode); empty = Nexum's own list.
        #[serde(default)]
        models: Vec<String>,
        /// The CLI's own modes, such as OpenCode's `build` and `plan`.
        #[serde(default)]
        modes: Vec<String>,
    },
    /// A chunk of assistant text, streamed as it is generated.
    TextDelta { text: String },
    /// A chunk of what the agent thinks before it acts or answers, as its CLI sums it up.
    Thinking { text: String },
    /// The agent decided to call a tool.
    ToolCall {
        id: String,
        name: String,
        input: serde_json::Value,
    },
    /// The result of an earlier tool call (matched by `id`).
    ToolResult {
        id: String,
        output: serde_json::Value,
        is_error: bool,
    },
    /// A file change, as a unified diff.
    Diff { path: PathBuf, unified: String },
    /// The CLI asks whether a tool may run; answered with `AgentSession::answer_permission`.
    PermissionRequest {
        id: String,
        tool: String,
        input: serde_json::Value,
    },
    /// Latest known limits for the account.
    Usage(UsageInfo),
    /// The assistant finished its turn.
    TurnEnd {
        cost_usd: Option<f64>,
        is_error: bool,
        /// How long the turn took, as the CLI measured it. The defaults keep
        /// rows stored before these fields existed readable.
        #[serde(default)]
        duration_ms: Option<u64>,
        /// Tokens the conversation now fills in the model's context window.
        #[serde(default)]
        context_tokens: Option<u64>,
        /// The model's context window size.
        #[serde(default)]
        context_window: Option<u64>,
    },
    /// The CLI's own name for where the conversation stands, which a copy can
    /// end at (`SpawnOptions::at`). Kept by the session, never shown.
    Point { id: String },
    /// Claude is done with everything it was sent. A message sent into a running
    /// turn may join it or get a turn of its own; only this says which it was.
    Idle,
    /// Something a subagent did, in a conversation of its own.
    Subagent {
        /// The tool call that started it (Claude), or its own thread (Codex).
        parent: String,
        model: Option<String>,
        event: Box<AgentEvent>,
    },
    /// Work that goes on beside the conversation started: a subagent, a shell or a monitor.
    TaskStarted {
        id: String,
        /// The tool call that started it, when the CLI says.
        tool: Option<String>,
        kind: BackgroundKind,
        title: String,
    },
    /// That work ended.
    TaskEnded { id: String, state: BackgroundEnd },
    /// All an MCP server answered to the call `id`, which its page may need; `ToolResult` follows
    /// with what the chat shows. Kept by the session, never shown.
    McpAnswer {
        id: String,
        result: serde_json::Value,
        /// The tool's page, when the CLI names it (Codex).
        app: Option<McpAppRef>,
    },
    /// The call `id` came with a page of its own (an MCP App), kept on this device as `file`.
    McpApp {
        id: String,
        server: String,
        file: String,
    },
    /// The CLI process ended (crash, expired login, normal exit). No more
    /// events follow for this session.
    Exited { code: Option<i32> },
    /// Something went wrong (CLI stderr, crash, protocol problem).
    Error { message: String },
    /// The turn ended because the account's usage limit is used up.
    Limit {
        message: String,
        /// When it resets, if the CLI or its last usage reading says.
        resets_at: Option<DateTime<Utc>>,
    },
    /// The chat went on with another account of the same CLI, by itself.
    /// Produced by Nexum, stored in the history.
    AccountSwitched {
        account: String,
        /// How much of that account's limit was left, in percent, when known.
        left: Option<f64>,
    },
    /// Stop came before the agent read the last `count` messages the user sent. Produced by
    /// Nexum, stored in the history.
    NotRead {
        count: u32,
        /// They wait in the chat's queue again; false = the agent can't say if it read them.
        queued: bool,
    },
    /// What the user sent. Produced by Nexum (not the CLI) so the stored
    /// history holds both sides of the conversation.
    UserMessage {
        text: String,
        /// Files sent with it (copies in Nexum's data folder).
        #[serde(default)]
        attachments: Vec<crate::attachments::AttachmentRef>,
        /// The team agent it was handed over from; `None` = the owner wrote it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        from: Option<crate::teams::Role>,
    },
    /// How a permission request was answered; `automatic` when an "always
    /// allow" rule answered it. Produced by Nexum, stored in the history. An adapter sends it,
    /// denied, for a request its CLI took back.
    PermissionAnswered {
        id: String,
        decision: PermissionDecision,
        automatic: bool,
        /// What the user picked or wrote, one list per question (`QUESTION_TOOL`), or what to
        /// change in a plan (`PLAN_TOOL`).
        #[serde(default)]
        answers: Vec<Vec<String>>,
    },
    /// The session was opened in the CLI view: from here the conversation
    /// goes on in the real CLI, so the chat shows a divider instead of turns.
    /// Produced by Nexum, stored in the history.
    CliView,
    /// Its terminal closed: what was said there comes before this, when it could be read
    /// (`shown`). `remembered`: the CLI goes on with it. Produced by Nexum, stored in the history.
    CliClosed { shown: bool, remembered: bool },
    /// "/clear": the agent knows nothing of what is above. Produced by Nexum, stored in the
    /// history.
    Cleared,
    /// The chat moved to another project; both by name. Produced by Nexum, stored in the history.
    Moved { from: String, to: String },
    /// The agent began a turn. Never stored; the UI gets it only for a turn nobody sent a message
    /// for, as when it works towards a goal.
    TurnStarted,
    /// What the agent works towards by itself (`/goal`), or that it is gone. Never stored.
    Goal { goal: Option<Goal> },
    /// A line the adapter does not understand yet. Kept instead of dropped so a
    /// CLI upgrade that adds new event types never breaks a session.
    Unknown { raw: String },
}

/// A goal the agent goes on with, turn after turn, until it is reached.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Goal {
    pub objective: String,
    pub status: GoalStatus,
    pub tokens_used: u64,
    pub time_used_seconds: u64,
}

/// Where a goal stands, in Codex's words.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum GoalStatus {
    Active,
    Paused,
    Blocked,
    UsageLimited,
    BudgetLimited,
    Complete,
}

/// What to do with a chat's goal.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum GoalStep {
    Set(String),
    Pause,
    Resume,
    Clear,
}

/// Rate-limit windows reported by the CLI. Every field is optional because
/// not every client (or every CLI version) reports every window.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, specta::Type)]
pub struct UsageInfo {
    pub five_hour_pct: Option<f64>,
    pub five_hour_resets_at: Option<DateTime<Utc>>,
    pub seven_day_pct: Option<f64>,
    pub seven_day_resets_at: Option<DateTime<Utc>>,
    /// A day or a month, for the plans that count that way.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[specta(optional)]
    pub long: Option<LongWindow>,
}

/// A limit that is neither the five hours nor the week.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
pub struct LongWindow {
    pub kind: WindowKind,
    pub pct: f64,
    pub resets_at: Option<DateTime<Utc>>,
}

/// How long a [`LongWindow`] is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum WindowKind {
    Day,
    Month,
}

/// What a background task is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum BackgroundKind {
    Agent,
    Shell,
    Monitor,
    /// A kind this version does not know.
    Other,
}

/// How a background task ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum BackgroundEnd {
    Done,
    Failed,
    Stopped,
}

/// The tool name of a `PermissionRequest` that asks the user something. Its input is Claude's:
/// `questions`, each with `question`, `header`, `multiSelect` and `options` (`label`, `description`).
pub const QUESTION_TOOL: &str = "AskUserQuestion";

/// The tool name of a `PermissionRequest` that shows a plan to approve. Its input has `plan`, the
/// text as Markdown.
pub const PLAN_TOOL: &str = "ExitPlanMode";

/// The user's answer to a plan (`PLAN_TOOL`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PlanAnswer {
    /// Do it, asking before each edit.
    Start,
    /// Do it, edits allowed.
    StartAcceptingEdits,
    /// Not yet: `message` says what to change.
    KeepPlanning { message: String },
}

/// The user's answer to a permission request.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum PermissionDecision {
    Allow,
    Deny,
    /// Allow now and remember it for this project (persistence arrives in phase 1).
    AlwaysAllow,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn agent_event_round_trips_json() {
        let events = vec![
            AgentEvent::TextDelta { text: "hi".into() },
            AgentEvent::ToolCall {
                id: "t1".into(),
                name: "Write".into(),
                input: serde_json::json!({"file_path": "a.txt"}),
            },
            AgentEvent::Usage(UsageInfo {
                five_hour_pct: Some(12.5),
                ..Default::default()
            }),
            AgentEvent::TurnEnd {
                cost_usd: None,
                is_error: false,
                duration_ms: Some(1),
                context_tokens: None,
                context_window: None,
            },
        ];
        for e in events {
            let json = serde_json::to_string(&e).unwrap();
            assert_eq!(serde_json::from_str::<AgentEvent>(&json).unwrap(), e);
        }
        let json = serde_json::to_string(&AgentEvent::TextDelta { text: "hi".into() }).unwrap();
        assert!(json.contains(r#""type":"text_delta""#), "{json}");
    }
}
