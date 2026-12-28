//! The desktop's links to its phones. For each paired phone one task
//! keeps a WebSocket open to its channel's relay object (with the Nexum
//! account's access token), opens each phone frame, runs it through
//! `protocol::handle` against the real session service, and seals the
//! replies. Every live session event goes to the phone too, followed by a
//! fresh session list whenever a session's state may have changed. A phone the
//! user has not allowed yet only hears that it waits. Phones say `hello` and
//! `ping`; the desktop remembers when, to show which are connected. The
//! reconnect rules follow `sync::realtime`.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{broadcast, mpsc, watch};
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use uuid::Uuid;

use super::asks::{Asks, Changed, Kept};
use super::crypto::{Dir, RelayKey, Replay};
use super::phones;
use super::protocol::{self, Desk};
use crate::commands::{ApiError, AppState};
use crate::events::{AgentEvent, PermissionDecision};
use crate::sessions::{self, SessionStatus, messages};
use crate::sync::realtime::{MAX_BACKOFF, MIN_BACKOFF, lifetime, refresh_deadline, ws_url};
use crate::sync::transport::TokenSource;
use crate::{accounts, projects};

/// A phone is shown as connected this long after its last frame (it pings every 25 s).
const CONNECTED_MS: i64 = 60_000;
/// A page counts as on screen this long after it last said so (with each ping).
const ON_SCREEN_MS: i64 = 30_000;
/// Close code the relay uses for a forgotten channel.
const FORGOTTEN: u16 = 4003;
/// Longest session line sent to the phone, in characters.
const LINE_MAX: usize = 80;

/// When each phone was last heard, and last had its page on screen, by its row in `phones`.
#[derive(Default)]
pub struct Phones(Mutex<HashMap<i64, i64>>, Mutex<HashMap<i64, i64>>);

impl Phones {
    /// Records that phone `id` said something. Returns whether that made it connected.
    fn note(&self, id: i64, now: i64) -> bool {
        let before = self.0.lock().unwrap().insert(id, now);
        before.is_none_or(|b| now - b >= CONNECTED_MS)
    }

    /// Records whether phone `id` has its page on screen.
    fn look(&self, id: i64, visible: bool, now: i64) {
        self.1
            .lock()
            .unwrap()
            .insert(id, if visible { now } else { 0 });
    }

    /// Whether phone `id` has its page on screen, so it needs no alert.
    pub fn on_screen(&self, id: i64, now: i64) -> bool {
        let looked = self.1.lock().unwrap().get(&id).copied();
        looked.is_some_and(|at| now - at < ON_SCREEN_MS)
    }

    /// Whether phone `id` is connected.
    pub fn connected(&self, id: i64, now: i64) -> bool {
        let heard = self.0.lock().unwrap().get(&id).copied();
        heard.is_some_and(|at| now - at < CONNECTED_MS)
    }
}

/// Phone control's running state, managed by Tauri.
#[derive(Default)]
pub struct PhoneControl {
    /// The link of each phone, by its row in `phones`.
    tasks: Mutex<HashMap<i64, tauri::async_runtime::JoinHandle<()>>>,
    pub phones: Arc<Phones>,
    /// The chat last written in here, and whether it still is, for the phones.
    pub typing: watch::Sender<Option<(Uuid, bool)>>,
    kept: Kept,
}

impl PhoneControl {
    /// Starts (or restarts) the link of `phone`. The relay tells the phone, which then says hello.
    pub fn start(&self, app: AppHandle, phone: &phones::Row) {
        self.stop(phone.id);
        if crate::policy::denied(crate::policy::Feature::Phone) {
            return;
        }
        let Some(key) = phone.relay_key() else { return };
        let task = tauri::async_runtime::spawn(run(app, key, phone.clone(), self.phones.clone()));
        self.tasks.lock().unwrap().insert(phone.id, task);
    }

    /// Stops the link of phone `id`, if running.
    pub fn stop(&self, id: i64) {
        if let Some(t) = self.tasks.lock().unwrap().remove(&id) {
            t.abort();
        }
    }
}

/// Starts the links of the paired phones at launch. A code nobody scanned is void by then.
pub fn start_saved(app: &AppHandle) {
    let state = app.state::<AppState>();
    let Ok(ready) = &state.0 else { return };
    for phone in phones::list(&ready.db).unwrap_or_default() {
        if phone.state == "open" {
            let _ = phones::remove(&ready.db, phone.id);
        } else {
            app.state::<PhoneControl>().start(app.clone(), &phone);
        }
    }
    let _ = super::asks::give_up(&ready.db);
    super::push::start(app.clone());
    super::commands::forget_soon(app.clone());
}

/// Milliseconds since the epoch.
fn now_ms() -> i64 {
    crate::storage::now_ms()
}

/// Reconnects forever (with backoff) until the channel is forgotten or the task is stopped.
async fn run(app: AppHandle, key: RelayKey, phone: phones::Row, heard: Arc<Phones>) {
    let desk = Arc::new(AppDesk { app: app.clone() });
    // Kept across reconnects: a fresh one would let the relay replay a frame
    // it recorded before dropping the connection. Across restarts the saved
    // high-water mark does the same.
    let mut replay = Replay::after(phone.newest);
    let mut backoff = MIN_BACKOFF;
    loop {
        match connection(&app, &key, phone.id, &heard, desk.clone(), &mut replay).await {
            Some(true) => {
                crate::app_log::note("phone relay", "lost", None);
                backoff = MIN_BACKOFF;
            }
            Some(false) => crate::app_log::note("phone relay", "unreachable", None),
            // Forgotten: nothing to reconnect to.
            None => return,
        }
        tokio::time::sleep(backoff).await;
        backoff = (backoff * 2).min(MAX_BACKOFF);
    }
}

/// One connection. `Some(connected)` when it ended and may be retried,
/// `None` when the relay forgot the channel. Errors are not logged: they
/// could echo the token.
async fn connection(
    app: &AppHandle,
    key: &RelayKey,
    id: i64,
    heard: &Phones,
    desk: Arc<AppDesk>,
    replay: &mut Replay,
) -> Option<bool> {
    let state = app.state::<AppState>();
    let ready = state.0.as_ref().ok()?;
    let sync = ready.sync.as_ref()?;
    let Ok(token) = sync.auth.token().await else {
        return Some(false);
    };
    let url = ws_url(
        sync.auth.config(),
        &format!("/v1/relay/desktop?channel={}", key.channel()),
    );
    let (Ok(mut req), Ok(auth)) = (
        url.into_client_request(),
        HeaderValue::from_str(&format!("Bearer {token}")),
    ) else {
        return Some(false);
    };
    req.headers_mut().insert("authorization", auth);
    let Ok((ws, _)) = connect_async(req).await else {
        return Some(false);
    };
    let (mut tx, mut rx) = ws.split();
    let mut feed = ready.sessions.subscribe();
    let mut typing = app.state::<PhoneControl>().typing.subscribe();
    let (replies, mut outbox) = mpsc::channel::<Value>(64);
    let reopen_at = refresh_deadline(lifetime(&token));
    let send = |v: &Value| protocol::frame(key, v, now_ms()).map(Message::text);
    // Closed unless the row says otherwise: also when it can't be read.
    let mut trusted = matches!(phones::get(&ready.db, id), Ok(Some(p)) if p.trusted());
    // Phones ask for history again after a reconnect, which refills this.
    let mut watch = protocol::Watch::default();
    loop {
        tokio::select! {
            msg = rx.next() => match msg {
                Some(Ok(Message::Text(t))) => {
                    let before = replay.newest();
                    let Some(m) = replay.open(key, Dir::ToDesktop, t.as_str(), now_ms()) else { continue };
                    // Saved before acting, so a crash right after can't reopen it.
                    if replay.newest() != before {
                        let _ = phones::saw(&ready.db, id, replay.newest());
                    }
                    match m.get("type").and_then(Value::as_str) {
                        Some("hello" | "ping") => {
                            let Some(phone) = m.get("phone").and_then(Value::as_str) else { continue };
                            let name = m.get("name").and_then(Value::as_str);
                            let before = phones::get(&ready.db, id).ok().flatten();
                            trusted = phones::greet(&ready.db, id, phone, name).unwrap_or(false);
                            let changed = phones::get(&ready.db, id).ok().flatten() != before;
                            if heard.note(id, now_ms()) || changed {
                                let _ = app.emit("phone://changed", ());
                            }
                            // A page from before this says nothing: no alerts were asked for either.
                            heard.look(id, m.get("visible") == Some(&json!(true)), now_ms());
                            let hello = m.get("type") == Some(&json!("hello"));
                            let answer = match trusted {
                                false => protocol::waiting(),
                                true if hello => protocol::welcome(&ready.db, id),
                                true => continue,
                            };
                            if let Some(m) = send(&answer)
                                && tx.send(m).await.is_err()
                            {
                                return Some(true);
                            }
                        }
                        Some("push") if trusted => {
                            let Some(target) = protocol::push_of(&m) else {
                                let refused = send(&json!({"type": "error", "code": "phone.alerts"}));
                                if let Some(m) = refused && tx.send(m).await.is_err() { return Some(true) }
                                continue;
                            };
                            let _ = phones::set_push(&ready.db, id, Some(&target));
                            let _ = app.emit("phone://changed", ());
                        }
                        Some("typing") if trusted => {
                            if let Some((id, on)) = protocol::typing_of(&m) {
                                let _ = app.emit("phone://typing", json!({"id": id, "on": on}));
                            }
                        }
                        // Run off the loop: a send can take a while to start its CLI.
                        kind => {
                            if trusted && kind == Some("history")
                                && let Some(id) = m.get("id").and_then(Value::as_str).and_then(|s| Uuid::parse_str(s).ok())
                            {
                                watch.open(id);
                            }
                            let (desk, replies) = (desk.clone(), replies.clone());
                            tokio::spawn(async move {
                                for r in protocol::handle(desk.as_ref(), trusted, &m).await {
                                    let _ = replies.send(r).await;
                                }
                            });
                        }
                    }
                }
                Some(Ok(Message::Close(Some(c)))) if u16::from(c.code) == FORGOTTEN => return None,
                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => return Some(true),
                Some(Ok(_)) => {}
            },
            Some(r) = outbox.recv() => {
                if let Some(m) = send(&r) && tx.send(m).await.is_err() { return Some(true) }
            }
            Ok(()) = typing.changed() => {
                let said = *typing.borrow_and_update();
                if let Some((id, on)) = said
                    && watch.wants(id)
                    && let Some(m) = send(&protocol::typing(id, on))
                    && tx.send(m).await.is_err()
                {
                    return Some(true);
                }
            }
            ev = feed.recv() => {
                let frames = match ev {
                    Err(broadcast::error::RecvError::Closed) => return Some(true),
                    _ if !trusted => vec![],
                    Ok((id, e)) => {
                        let mut f = Vec::new();
                        if watch.wants(id) && !protocol::behind(&e) {
                            f.push(json!({"type": "event", "id": id, "event": protocol::for_phone(&e)}));
                        }
                        if changes_state(&e) {
                            f.push(protocol::session_list(desk.sessions()));
                        }
                        f
                    }
                    // Missed events: the list is the part that must stay right.
                    Err(broadcast::error::RecvError::Lagged(_)) => vec![protocol::session_list(desk.sessions())],
                };
                for f in frames {
                    if let Some(m) = send(&f) && tx.send(m).await.is_err() { return Some(true) }
                }
            }
            _ = tokio::time::sleep_until(reopen_at) => {
                let _ = tx.send(Message::Close(Some(tokio_tungstenite::tungstenite::protocol::CloseFrame {
                    code: CloseCode::Normal,
                    reason: "".into(),
                }))).await;
                return Some(true);
            }
        }
    }
}

/// Whether `e` can change a session's line or state in the phone's list.
fn changes_state(e: &AgentEvent) -> bool {
    matches!(
        e,
        AgentEvent::UserMessage { .. }
            | AgentEvent::TurnStarted
            | AgentEvent::TurnEnd { .. }
            | AgentEvent::Idle
            | AgentEvent::PermissionRequest { .. }
            | AgentEvent::PermissionAnswered { .. }
            | AgentEvent::Exited { .. }
    )
}

/// The real desktop behind `protocol::Desk`.
struct AppDesk {
    app: AppHandle,
}

impl AppDesk {
    /// Runs `f` with the ready app state; `None` after a startup failure.
    fn with<T>(&self, f: impl FnOnce(&crate::commands::Ready) -> T) -> Option<T> {
        let state = self.app.state::<AppState>();
        state.0.as_ref().ok().map(f)
    }
}

#[async_trait]
impl Desk for AppDesk {
    fn sessions(&self) -> Vec<Value> {
        self.with(|r| {
            let colors: HashMap<Uuid, String> = accounts::list(&r.db)
                .unwrap_or_default()
                .into_iter()
                .map(|a| (a.id, a.color))
                .collect();
            let mut out = Vec::new();
            for p in projects::list(&r.db).unwrap_or_default() {
                for s in sessions::list(&r.db, p.id).unwrap_or_default() {
                    // Handed-off and synced sessions can't be continued here;
                    // archived ones the user put away.
                    if s.handed_to.is_some() || s.origin_device.is_some() || s.archived_at.is_some()
                    {
                        continue;
                    }
                    let state = if r.sessions.waiting(s.id) {
                        "waiting"
                    } else if s.status == SessionStatus::Running {
                        "working"
                    } else {
                        "idle"
                    };
                    let (line, at) = messages::last_text(&r.db, s.id)
                        .ok()
                        .flatten()
                        .unwrap_or((String::new(), s.created_at));
                    let line: String = line
                        .split_whitespace()
                        .collect::<Vec<_>>()
                        .join(" ")
                        .chars()
                        .take(LINE_MAX)
                        .collect();
                    out.push(json!({
                        "id": s.id, "title": s.title, "project": p.name, "client": s.client,
                        "color": colors.get(&s.account_id), "state": state, "line": line, "at": at,
                    }));
                }
            }
            out
        })
        .unwrap_or_default()
    }

    fn controllable(&self, id: Uuid) -> bool {
        self.with(|r| sessions::get(&r.db, id).ok().flatten())
            .flatten()
            .is_some_and(|s| s.handed_to.is_none() && s.origin_device.is_none())
    }

    fn history(&self, id: Uuid) -> Vec<AgentEvent> {
        self.with(|r| messages::list(&r.db, id).unwrap_or_default())
            .unwrap_or_default()
            .into_iter()
            .map(|m| m.event)
            .collect()
    }

    async fn send(&self, id: Uuid, text: String) -> Result<(), String> {
        let state = self.app.state::<AppState>();
        let r = state.0.as_ref().map_err(|e| e.code.clone())?;
        let sink = remote_sink(self.app.clone(), id);
        r.sessions
            .send_with(id, &text, Vec::new(), sink)
            .await
            .map_err(|e| ApiError::from(e).code)
    }

    async fn ask(&self, msg: &Value) -> Value {
        let state = self.app.state::<AppState>();
        let r = match &state.0 {
            Ok(r) => r,
            Err(e) => return json!({"error": e.code}),
        };
        let asks = Asks {
            r,
            kept: &self.app.state::<PhoneControl>().kept,
            sink: &|chat| remote_sink(self.app.clone(), chat),
            changed: &|what| {
                let _ = match what {
                    Changed::Chats(project) => self.app.emit("sessions://changed", project),
                    // The windows read the queue again; the main one sends the next message if the
                    // turn ended meanwhile.
                    Changed::Queue(chat) => self
                        .app
                        .emit(
                            "windows://follow-ups",
                            json!({"from": "phone", "editing": null}),
                        )
                        .and_then(|()| self.app.emit_to("main", "windows://next", chat)),
                };
            },
        };
        asks.answer(msg).await
    }

    async fn answer(
        &self,
        id: Uuid,
        request: String,
        decision: PermissionDecision,
    ) -> Result<(), String> {
        let state = self.app.state::<AppState>();
        let r = state.0.as_ref().map_err(|e| e.code.clone())?;
        r.sessions
            .answer_permission(id, &request, decision)
            .await
            .map_err(|e| ApiError::from(e).code)
    }

    async fn answer_question(
        &self,
        id: Uuid,
        request: String,
        answers: Vec<Vec<String>>,
    ) -> Result<(), String> {
        let state = self.app.state::<AppState>();
        let r = state.0.as_ref().map_err(|e| e.code.clone())?;
        r.sessions
            .answer_question(id, &request, answers)
            .await
            .map_err(|e| ApiError::from(e).code)
    }
}

/// A sink for turns the phone starts: the desktop window gets them as
/// `session://event`, so a chat open on screen keeps streaming.
pub(crate) fn remote_sink(app: AppHandle, id: Uuid) -> crate::sessions::service::EventSink {
    Arc::new(move |e: &AgentEvent| {
        let _ = app.emit("session://event", json!({"sessionId": id, "event": e}));
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_phone_is_connected_while_it_is_heard() {
        let p = Phones::default();
        assert!(p.note(1, 0));
        // A ping from a connected phone changes nothing on screen.
        assert!(!p.note(1, 20_000));
        assert!(p.connected(1, 30_000) && !p.connected(2, 30_000));
        assert!(!p.connected(1, 90_000));
        // Coming back after a gap shows it connected again.
        assert!(p.note(1, 200_000));
    }

    #[test]
    fn a_page_on_screen_needs_no_alert_until_it_is_put_away() {
        let p = Phones::default();
        assert!(!p.on_screen(1, 0));
        p.look(1, true, 100_000);
        assert!(p.on_screen(1, 120_000) && !p.on_screen(1, 131_000));
        p.look(1, true, 140_000);
        p.look(1, false, 141_000);
        assert!(!p.on_screen(1, 141_000));
    }
}
