//! What a phone may ask and what the desktop answers. `handle` turns one
//! opened phone message into the replies to seal and send back; it runs
//! everything through a `Desk`, so it is tested without a real session
//! service. `for_phone` shapes a live event for the phone: no attachment
//! paths, and tool output trimmed (the full version stays on the computer).

use async_trait::async_trait;
use serde_json::{Value, json};
use uuid::Uuid;

use super::crypto::{Dir, RelayKey};
use crate::events::{AgentEvent, PermissionDecision};

/// Most history events sent when the phone opens a session.
pub const HISTORY_MAX: usize = 200;
/// Longest string in a tool call or result sent to the phone, in characters.
pub const OUTPUT_MAX: usize = 2000;
/// Longest conversation text sent to the phone, in characters.
pub const TEXT_MAX: usize = 8000;
/// Most characters in one frame (`FRAME_MAX` in `worker/src/relay.ts`): the
/// relay closes the link for a longer one.
const FRAME_MAX: usize = 256 * 1024;
/// Most JSON bytes in one history reply or session list: sealed and base64'd
/// it stays under `FRAME_MAX` (base64 adds a third, the seal 28 bytes).
pub const REPLY_BYTES: usize = 150 * 1024;
/// Sessions whose live events go to the phones: the ones opened last.
const WATCH_MAX: usize = 5;

/// The sessions the phones have open, newest last. Live events of other
/// sessions are not sent: the phone would drop them, and every frame counts
/// against the Worker's free quota.
#[derive(Default)]
pub struct Watch(Vec<Uuid>);

impl Watch {
    /// A phone opened session `id`.
    pub fn open(&mut self, id: Uuid) {
        self.0.retain(|x| *x != id);
        self.0.push(id);
        if self.0.len() > WATCH_MAX {
            self.0.remove(0);
        }
    }

    /// Whether `id`'s live events go to the phones.
    pub fn wants(&self, id: Uuid) -> bool {
        self.0.contains(&id)
    }
}

/// The message that says whether session `id` is being written in. Both sides
/// send it, and it never carries the text.
pub fn typing(id: Uuid, on: bool) -> Value {
    json!({"type": "typing", "id": id, "on": on})
}

/// All a phone hears before the user allowed it on this computer.
pub fn waiting() -> Value {
    json!({"type": "waiting"})
}

/// The answer to a trusted phone's hello: the key it needs to ask for alerts, and whether this
/// computer already has an address for them. It also says that this computer answers `ask`.
pub fn welcome(db: &crate::storage::Db, phone: i64) -> Value {
    let alerts = matches!(super::phones::get(db, phone), Ok(Some(p)) if p.push.is_some());
    json!({"type": "welcome", "computer": computer(), "pushKey": super::push::public_key(db), "alerts": alerts})
}

/// This computer's name, as its system has it ("MacBook-Pro"); empty when it can't be asked.
fn computer() -> &'static str {
    static NAME: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    NAME.get_or_init(|| {
        let name = std::env::var("COMPUTERNAME").unwrap_or_else(|_| {
            let out = std::process::Command::new("hostname").output();
            out.map_or_else(
                |_| String::new(),
                |o| String::from_utf8_lossy(&o.stdout).into(),
            )
        });
        name.trim()
            .split('.')
            .next()
            .unwrap_or_default()
            .to_string()
    })
}

/// Where a `push` message says alerts go, as it is kept; `None` when it is malformed or not a
/// push service.
pub fn push_of(msg: &Value) -> Option<String> {
    let target: super::push::Target = serde_json::from_value(msg.clone()).ok()?;
    super::push::accepted(&target)
        .then(|| serde_json::to_string(&target).ok())
        .flatten()
}

/// What a `typing` message says; `None` when it is malformed.
pub fn typing_of(msg: &Value) -> Option<(Uuid, bool)> {
    let id = Uuid::parse_str(msg.get("id")?.as_str()?).ok()?;
    Some((id, msg.get("on")?.as_bool()?))
}

/// The desktop as the phone sees it.
#[async_trait]
pub trait Desk: Send + Sync {
    /// Every session the phone may control, as `sessions` list entries.
    fn sessions(&self) -> Vec<Value>;
    /// Whether session `id` is one of those (not handed off, not synced from elsewhere).
    fn controllable(&self, id: Uuid) -> bool;
    /// A session's stored events, oldest first.
    fn history(&self, id: Uuid) -> Vec<AgentEvent>;
    /// Sends `text` in session `id`; errors are `ApiError` codes.
    async fn send(&self, id: Uuid, text: String) -> Result<(), String>;
    /// Answers permission request `request` of session `id`.
    async fn answer(
        &self,
        id: Uuid,
        request: String,
        decision: PermissionDecision,
    ) -> Result<(), String>;
    /// Answers the question `request` of session `id`, one list per question.
    async fn answer_question(
        &self,
        id: Uuid,
        request: String,
        answers: Vec<Vec<String>>,
    ) -> Result<(), String>;
    /// Answers an `ask` message (see `asks`): `{"value": …}` or `{"error": <code>}`.
    async fn ask(&self, msg: &Value) -> Value;
}

/// The `sessions` message: waiting ones first, then the newest, as the phone
/// shows them, for as many as fit in one frame.
pub fn session_list(mut all: Vec<Value>) -> Value {
    all.sort_by_key(|s| (s["state"] != "waiting", -s["at"].as_i64().unwrap_or(0)));
    json!({"type": "sessions", "sessions": fitting(all)})
}

/// The first of `items` that together fit in one frame.
pub(super) fn fitting(items: impl IntoIterator<Item = Value>) -> Vec<Value> {
    let mut bytes = 0;
    items
        .into_iter()
        .take_while(|v| {
            bytes += serde_json::to_vec(v).map_or(0, |b| b.len() + 1);
            bytes <= REPLY_BYTES - 256
        })
        .collect()
}

/// `msg` sealed for the phones, or `None` when the relay would close the
/// link for its size: one event lost is better than the link.
pub fn frame(key: &RelayKey, msg: &Value, now_ms: i64) -> Option<String> {
    let sealed = key.seal(Dir::ToPhone, msg, now_ms);
    (sealed.len() <= FRAME_MAX).then_some(sealed)
}

/// The replies to one phone message. Unknown or malformed messages get none, and a phone that is
/// not `trusted` yet only hears that it waits.
pub async fn handle(desk: &dyn Desk, trusted: bool, msg: &Value) -> Vec<Value> {
    if !trusted {
        return vec![waiting()];
    }
    let id = || {
        msg.get("id")?
            .as_str()
            .and_then(|s| Uuid::parse_str(s).ok())
    };
    let error = |code: String| vec![json!({"type": "error", "code": code})];
    // Sessions the list hides stay out of reach, whatever id the phone sends.
    if let Some(id) = id()
        && !desk.controllable(id)
    {
        return match msg.get("rid") {
            Some(rid) => {
                vec![json!({"type": "reply", "rid": rid, "error": "session.not_found"})]
            }
            None => error("session.not_found".into()),
        };
    }
    match msg.get("type").and_then(Value::as_str) {
        Some("ask") => {
            let mut reply = desk.ask(msg).await;
            reply["type"] = json!("reply");
            reply["rid"] = msg["rid"].clone();
            vec![reply]
        }
        Some("sessions") => vec![session_list(desk.sessions())],
        Some("history") => {
            let Some(id) = id() else { return vec![] };
            let mut all = desk.history(id);
            all.retain(|e| !behind(e));
            let tail = &all[all.len().saturating_sub(HISTORY_MAX)..];
            // Newest first until the byte budget is spent, then back in order.
            let mut events = fitting(tail.iter().rev().map(for_phone));
            events.reverse();
            vec![json!({"type": "history", "id": id, "events": events})]
        }
        Some("send") => {
            let (Some(id), Some(text)) = (id(), msg.get("text").and_then(Value::as_str)) else {
                return vec![];
            };
            match desk.send(id, text.to_string()).await {
                Ok(()) => vec![],
                Err(code) => error(code),
            }
        }
        Some("answer") => {
            let request = msg.get("requestId").and_then(Value::as_str);
            let decision = msg
                .get("decision")
                .and_then(|d| serde_json::from_value::<PermissionDecision>(d.clone()).ok());
            let (Some(id), Some(request), Some(decision)) = (id(), request, decision) else {
                return vec![];
            };
            let answers = msg
                .get("answers")
                .and_then(|a| serde_json::from_value::<Vec<Vec<String>>>(a.clone()).ok());
            let done = match answers {
                Some(answers) => desk.answer_question(id, request.to_string(), answers).await,
                None => desk.answer(id, request.to_string(), decision).await,
            };
            match done {
                Ok(()) => vec![],
                Err(code) => error(code),
            }
        }
        _ => vec![],
    }
}

/// Work beside the conversation, which the phone's page does not show.
pub fn behind(event: &AgentEvent) -> bool {
    matches!(
        event,
        AgentEvent::Subagent { .. }
            | AgentEvent::TaskStarted { .. }
            | AgentEvent::TaskEnded { .. }
            | AgentEvent::McpApp { .. }
    )
}

/// `event` as the phone gets it.
pub fn for_phone(event: &AgentEvent) -> Value {
    let mut v = serde_json::to_value(event).unwrap_or(Value::Null);
    match event {
        AgentEvent::UserMessage { .. } => {
            v["attachments"] = json!([]);
            trim_strings(&mut v["text"], TEXT_MAX);
        }
        AgentEvent::TextDelta { .. } => trim_strings(&mut v["text"], TEXT_MAX),
        // Tool calls and results (and anything else) can carry whole files.
        _ => trim_strings(&mut v, OUTPUT_MAX),
    }
    v
}

/// Cuts every string inside `v` to `max` characters, adding `…`.
pub(super) fn trim_strings(v: &mut Value, max: usize) {
    match v {
        Value::String(s) if s.chars().count() > max => {
            *s = s.chars().take(max).collect::<String>() + "…";
        }
        Value::Array(a) => a.iter_mut().for_each(|x| trim_strings(x, max)),
        Value::Object(o) => o.values_mut().for_each(|x| trim_strings(x, max)),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::attachments::AttachmentRef;
    use std::sync::Mutex;

    /// A desk with fixed sessions and history that records what it was asked.
    #[derive(Default)]
    struct Fake {
        history: Vec<AgentEvent>,
        sent: Mutex<Vec<(Uuid, String)>>,
        answered: Mutex<Vec<(Uuid, String, PermissionDecision)>>,
        replied: Mutex<Vec<(String, Vec<Vec<String>>)>>,
        fail: Option<String>,
    }

    #[async_trait]
    impl Desk for Fake {
        fn sessions(&self) -> Vec<Value> {
            vec![json!({"id": "x", "title": "T"})]
        }
        fn controllable(&self, id: Uuid) -> bool {
            id.to_string() != HIDDEN
        }
        fn history(&self, _: Uuid) -> Vec<AgentEvent> {
            self.history.clone()
        }
        async fn send(&self, id: Uuid, text: String) -> Result<(), String> {
            self.sent.lock().unwrap().push((id, text));
            self.fail.clone().map_or(Ok(()), Err)
        }
        async fn ask(&self, msg: &Value) -> Value {
            json!({"value": msg["what"]})
        }
        async fn answer_question(
            &self,
            _id: Uuid,
            r: String,
            a: Vec<Vec<String>>,
        ) -> Result<(), String> {
            self.replied.lock().unwrap().push((r, a));
            Ok(())
        }
        async fn answer(&self, id: Uuid, r: String, d: PermissionDecision) -> Result<(), String> {
            self.answered.lock().unwrap().push((id, r, d));
            self.fail.clone().map_or(Ok(()), Err)
        }
    }

    const ID: &str = "00000000-0000-0000-0000-0000000000aa";
    /// A session the list hides (handed off, or synced from another device).
    const HIDDEN: &str = "00000000-0000-0000-0000-0000000000bb";

    #[test]
    fn typing_names_a_session_and_carries_no_text() {
        let id = Uuid::parse_str(ID).unwrap();
        let sent = typing(id, true);
        assert_eq!(sent, json!({"type": "typing", "id": ID, "on": true}));
        assert_eq!(typing_of(&sent), Some((id, true)));
        assert_eq!(typing_of(&typing(id, false)), Some((id, false)));
        assert_eq!(typing_of(&json!({"id": "not an id", "on": true})), None);
        assert_eq!(typing_of(&json!({"id": ID})), None);
    }

    #[tokio::test]
    async fn hidden_sessions_cannot_be_read_or_driven() {
        let f = Fake {
            history: vec![AgentEvent::TextDelta {
                text: "secret".into(),
            }],
            ..Default::default()
        };
        let no = vec![json!({"type": "error", "code": "session.not_found"})];
        for m in [
            json!({"type": "history", "id": HIDDEN}),
            json!({"type": "send", "id": HIDDEN, "text": "x"}),
            json!({"type": "answer", "id": HIDDEN, "requestId": "r", "decision": "allow"}),
        ] {
            assert_eq!(handle(&f, true, &m).await, no, "{m}");
        }
        assert!(f.sent.lock().unwrap().is_empty() && f.answered.lock().unwrap().is_empty());
        let ask = |id| json!({"type": "ask", "rid": "r", "what": "diff", "id": id});
        assert_eq!(
            handle(&f, true, &ask(HIDDEN)).await,
            [json!({"type": "reply", "rid": "r", "error": "session.not_found"})]
        );
        assert_eq!(
            handle(&f, true, &ask(ID)).await,
            [json!({"type": "reply", "rid": "r", "value": "diff"})]
        );
    }

    /// Before "Allow" on the computer, nothing goes out and nothing is done.
    #[tokio::test]
    async fn a_phone_that_waits_can_read_and_do_nothing() {
        let f = Fake::default();
        for m in [
            json!({"type": "sessions"}),
            json!({"type": "history", "id": ID}),
            json!({"type": "send", "id": ID, "text": "x"}),
            json!({"type": "answer", "id": ID, "requestId": "r", "decision": "allow"}),
            json!({"type": "ask", "rid": "r", "what": "push", "id": ID}),
        ] {
            assert_eq!(handle(&f, false, &m).await, vec![waiting()], "{m}");
        }
        assert!(f.sent.lock().unwrap().is_empty() && f.answered.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn sessions_request_lists_sessions() {
        let out = handle(&Fake::default(), true, &json!({"type": "sessions"})).await;
        assert_eq!(
            out,
            vec![json!({"type": "sessions", "sessions": [{"id": "x", "title": "T"}]})]
        );
    }

    #[tokio::test]
    async fn send_runs_and_errors_come_back_as_codes() {
        let ok = Fake::default();
        assert!(
            handle(&ok, true, &json!({"type": "send", "id": ID, "text": "hi"}))
                .await
                .is_empty()
        );
        assert_eq!(ok.sent.lock().unwrap()[0].1, "hi");
        let busy = Fake {
            fail: Some("session.busy".into()),
            ..Default::default()
        };
        let out = handle(
            &busy,
            true,
            &json!({"type": "send", "id": ID, "text": "hi"}),
        )
        .await;
        assert_eq!(out, vec![json!({"type": "error", "code": "session.busy"})]);
    }

    #[tokio::test]
    async fn answer_passes_the_decision() {
        let f = Fake::default();
        let msg =
            json!({"type": "answer", "id": ID, "requestId": "r1", "decision": "always_allow"});
        assert!(handle(&f, true, &msg).await.is_empty());
        let got = f.answered.lock().unwrap();
        assert_eq!(
            (got[0].1.as_str(), got[0].2),
            ("r1", PermissionDecision::AlwaysAllow)
        );
    }

    #[tokio::test]
    async fn a_questions_answers_are_passed_on() {
        let f = Fake::default();
        let msg = json!({"type": "answer", "id": ID, "requestId": "q1", "decision": "allow",
            "answers": [["SQLite"], []]});
        assert!(handle(&f, true, &msg).await.is_empty());
        assert!(f.answered.lock().unwrap().is_empty());
        let got = f.replied.lock().unwrap();
        assert_eq!(got[0], ("q1".into(), vec![vec!["SQLite".into()], vec![]]));
    }

    #[tokio::test]
    async fn unknown_messages_are_ignored() {
        let f = Fake::default();
        for m in [
            json!({"type": "rm -rf"}),
            json!({"type": "send", "id": "bad", "text": "x"}),
            json!({"type": "answer", "id": ID, "requestId": "r", "decision": "maybe"}),
            json!(7),
        ] {
            assert!(handle(&f, true, &m).await.is_empty(), "{m}");
        }
        assert!(f.sent.lock().unwrap().is_empty() && f.answered.lock().unwrap().is_empty());
    }

    #[test]
    fn phone_events_drop_attachment_paths_and_trim_tool_output() {
        let user = AgentEvent::UserMessage {
            text: "see".into(),
            attachments: vec![AttachmentRef {
                name: "a.png".into(),
                mime: "image/png".into(),
                path: Some("/home/x/a.png".into()),
            }],
            from: None,
        };
        assert_eq!(for_phone(&user)["attachments"], json!([]));
        let tool = AgentEvent::ToolResult {
            id: "t".into(),
            output: json!({"stdout": "x".repeat(5000)}),
            is_error: false,
        };
        let out = for_phone(&tool);
        let s = out["output"]["stdout"].as_str().unwrap();
        assert_eq!(s.chars().count(), OUTPUT_MAX + 1);
        assert!(s.ends_with('…'));
    }

    #[test]
    fn phone_events_trim_tool_inputs_and_long_text() {
        let write = AgentEvent::ToolCall {
            id: "w".into(),
            name: "Write".into(),
            input: json!({"content": "x".repeat(50_000)}),
        };
        let s = for_phone(&write)["input"]["content"]
            .as_str()
            .unwrap()
            .chars()
            .count();
        assert_eq!(s, OUTPUT_MAX + 1);
        let long = AgentEvent::TextDelta {
            text: "y".repeat(50_000),
        };
        assert_eq!(
            for_phone(&long)["text"].as_str().unwrap().chars().count(),
            TEXT_MAX + 1
        );
    }

    /// Hundreds of chats: the waiting and newest ones go, in one frame.
    #[test]
    fn the_session_list_fits_in_one_relay_frame() {
        let row = |i: u64| {
            json!({"id": Uuid::now_v7(), "title": "t".repeat(60), "project": "p", "state":
                if i == 0 { "waiting" } else { "idle" }, "line": "l".repeat(80), "at": i})
        };
        let msg = session_list((0..2000).map(row).collect());
        let list = msg["sessions"].as_array().unwrap();
        assert!(list.len() > 400);
        assert_eq!((&list[0]["at"], &list[1]["at"]), (&json!(0), &json!(1999)));
        let key = RelayKey::generate();
        assert!(frame(&key, &msg, 0).is_some());
    }

    /// One the relay would close the link for is never sent.
    #[test]
    fn a_frame_over_the_relays_limit_is_dropped() {
        let edits: Vec<_> = (0..200).map(|_| "x".repeat(OUTPUT_MAX)).collect();
        let e = AgentEvent::ToolCall {
            id: "1".into(),
            name: "MultiEdit".into(),
            input: json!({ "edits": edits }),
        };
        let msg = json!({"type": "event", "id": ID, "event": for_phone(&e)});
        assert!(frame(&RelayKey::generate(), &msg, 0).is_none());
    }

    #[tokio::test]
    async fn history_fits_in_one_relay_frame() {
        let big = |i: usize| AgentEvent::ToolCall {
            id: i.to_string(),
            name: "Write".into(),
            input: json!({"a": "x".repeat(1999), "b": "y".repeat(1999), "c": "z".repeat(1999)}),
        };
        let f = Fake {
            history: (0..200).map(big).collect(),
            ..Default::default()
        };
        let out = handle(&f, true, &json!({"type": "history", "id": ID})).await;
        let bytes = serde_json::to_vec(&out[0]).unwrap().len();
        assert!(bytes <= REPLY_BYTES, "{bytes}");
        // The newest events are the ones kept.
        let events = out[0]["events"].as_array().unwrap();
        assert_eq!(events.last().unwrap()["id"], "199");
    }

    #[test]
    fn watch_follows_the_last_opened_sessions() {
        let mut w = Watch::default();
        let ids: Vec<Uuid> = (0..7).map(|_| Uuid::now_v7()).collect();
        assert!(!w.wants(ids[0]));
        for id in &ids {
            w.open(*id);
        }
        assert!(!w.wants(ids[0]) && !w.wants(ids[1]));
        assert!(ids[2..].iter().all(|id| w.wants(*id)));
        w.open(ids[2]);
        w.open(Uuid::now_v7());
        // Opening again keeps it: the oldest other one goes.
        assert!(w.wants(ids[2]) && !w.wants(ids[3]));
    }

    #[tokio::test]
    async fn history_keeps_the_last_200() {
        let f = Fake {
            history: (0..250)
                .map(|i| AgentEvent::TextDelta {
                    text: i.to_string(),
                })
                .collect(),
            ..Default::default()
        };
        let out = handle(&f, true, &json!({"type": "history", "id": ID})).await;
        let events = out[0]["events"].as_array().unwrap();
        assert_eq!(events.len(), HISTORY_MAX);
        assert_eq!(events[0]["text"], "50");
    }
}
