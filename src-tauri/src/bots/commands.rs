//! What the window calls for its Bots page (Phase 4 §6.7.8), and the bots at work while the app is
//! open. `bots://changed` tells the window to read them again.

use super::service::{BotTexts, Desk, Line, matters};
use super::telegram::{self, Telegram, TelegramError};
use super::{Bot, BotSetup};
use crate::commands::{ApiError, AppState, Ready};
use crate::relay::client::remote_sink;
use crate::storage::key;
use crate::{accounts, projects};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::broadcast::error::RecvError;
use uuid::Uuid;

/// How a bot's line to Telegram stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum BotState {
    Connecting,
    On,
    Offline,
    /// Another program reads its messages.
    Elsewhere,
    /// Its token is gone or no longer works.
    Token,
    /// The user switched it off.
    Paused,
}

/// A bot as the window shows it.
#[derive(Debug, Serialize, specta::Type)]
pub struct BotRow {
    pub bot: Bot,
    pub state: BotState,
}

/// What a bot's owner-to-be sends, and the address that sends it for them.
#[derive(Debug, Serialize, specta::Type)]
pub struct BotCode {
    pub text: String,
    pub link: String,
}

/// A bot at work.
struct Running {
    line: Arc<Line>,
    state: BotState,
    tasks: Vec<JoinHandle<()>>,
}

impl Drop for Running {
    fn drop(&mut self) {
        self.tasks.iter().for_each(JoinHandle::abort);
    }
}

/// The bots at work, and what they say in the window's language.
#[derive(Default)]
pub struct Bots {
    running: Mutex<HashMap<Uuid, Running>>,
    texts: Mutex<Option<BotTexts>>,
}

impl From<TelegramError> for ApiError {
    fn from(e: TelegramError) -> Self {
        Self::new(e.code(), e)
    }
}

/// The name a bot's token is kept under.
fn name(id: Uuid) -> String {
    format!("telegram-{id}")
}

/// Tells the window to read the bots again.
fn changed(app: &AppHandle) {
    let _ = app.emit("bots://changed", ());
}

/// Keeps how a bot's line stands, and tells the window when that is new.
fn set_state(app: &AppHandle, id: Uuid, state: BotState) {
    let bots = app.state::<Bots>();
    let new = bots
        .running
        .lock()
        .unwrap()
        .get_mut(&id)
        .is_some_and(|r| std::mem::replace(&mut r.state, state) != state);
    if new {
        changed(app);
    }
}

/// Runs `work` with what a bot needs of the app.
async fn at_desk(app: &AppHandle, r: &Ready, work: impl AsyncFnOnce(&Desk<'_>)) {
    let texts = app.state::<Bots>().texts.lock().unwrap().clone();
    let Some(texts) = texts else { return };
    let desk = Desk {
        svc: &r.sessions,
        db: &r.db,
        data_dir: &r.data_dir,
        sink: &|chat| remote_sink(app.clone(), chat),
        changed: &|project| {
            if let Some(project) = project {
                let _ = app.emit("sessions://changed", project);
            }
            changed(app);
        },
        texts,
    };
    work(&desk).await;
}

/// Reads a bot's messages for as long as it is there.
async fn read(app: AppHandle, line: Arc<Line>) {
    let state = app.state::<AppState>();
    let Ok(r) = &state.0 else { return };
    let mut pause = 5;
    loop {
        // Gone with its project: its token goes too.
        let Ok(Some(bot)) = super::get(&r.db, line.bot) else {
            let _ = key::set_login(&name(line.bot), None);
            return;
        };
        let (state, wait) = match line.api.updates(bot.seen).await {
            Ok(updates) => {
                set_state(&app, line.bot, BotState::On);
                pause = 5;
                for update in &updates {
                    let seen = update["update_id"].as_i64().unwrap_or(bot.seen);
                    if super::set_seen(&r.db, line.bot, seen).is_ok() {
                        at_desk(&app, r, async |desk| line.take(desk, update).await).await;
                    }
                }
                continue;
            }
            Err(TelegramError::Token) => return set_state(&app, line.bot, BotState::Token),
            Err(TelegramError::Elsewhere) => (BotState::Elsewhere, 30),
            Err(TelegramError::Wait(s)) => (BotState::Offline, s),
            Err(_) => (BotState::Offline, pause),
        };
        set_state(&app, line.bot, state);
        pause = (pause * 2).min(60);
        tokio::time::sleep(Duration::from_secs(wait)).await;
    }
}

/// Puts a bot to work.
fn start(app: &AppHandle, r: &Ready, id: Uuid, api: Telegram) {
    if crate::policy::denied(crate::policy::Feature::Bots) {
        return;
    }
    let line = Arc::new(Line::new(id, api));
    // Kept in a queue of their own: a message waiting for the network must not lose events.
    let (put, mut queue) = tokio::sync::mpsc::unbounded_channel();
    let mut feed = r.sessions.subscribe();
    let hear = tauri::async_runtime::spawn(async move {
        loop {
            match feed.recv().await {
                Ok((chat, event)) if matters(&event) => {
                    if put.send((chat, event)).is_err() {
                        return;
                    }
                }
                Ok(_) | Err(RecvError::Lagged(_)) => {}
                Err(RecvError::Closed) => return,
            }
        }
    });
    let (its, to) = (line.clone(), app.clone());
    let tell = tauri::async_runtime::spawn(async move {
        let state = to.state::<AppState>();
        let Ok(r) = &state.0 else { return };
        while let Some((chat, event)) = queue.recv().await {
            at_desk(&to, r, async |desk| its.heard(desk, chat, &event).await).await;
        }
    });
    let bots = app.state::<Bots>();
    // Before it reads, so its first state has a place.
    let mut running = bots.running.lock().unwrap();
    let read = tauri::async_runtime::spawn(read(app.clone(), line.clone()));
    let new = Running {
        line,
        state: BotState::Connecting,
        tasks: vec![hear, tell, read],
    };
    running.insert(id, new);
}

/// Puts a bot to work with its kept token. One without a token stays in the list, and says so.
fn wake(app: &AppHandle, r: &Ready, id: Uuid) {
    let token = key::login(&name(id)).ok().flatten();
    if let Some(Ok(api)) = token.map(|t| Telegram::new(telegram::API, &t)) {
        start(app, r, id, api);
    }
}

/// The window is up: the bots speak its language from now on, and start if they had not.
#[tauri::command]
pub async fn bots_start(
    app: AppHandle,
    state: State<'_, AppState>,
    bots: State<'_, Bots>,
    texts: BotTexts,
) -> Result<(), ApiError> {
    let r = state.ready()?;
    if bots.texts.lock().unwrap().replace(texts).is_some() {
        return Ok(());
    }
    for bot in super::list(&r.db)?.iter().filter(|b| !b.paused) {
        wake(&app, r, bot.id);
    }
    changed(&app);
    Ok(())
}

/// Every bot, and how its line stands.
#[tauri::command]
pub fn bots_list(
    state: State<'_, AppState>,
    bots: State<'_, Bots>,
) -> Result<Vec<BotRow>, ApiError> {
    let all = super::list(&state.ready()?.db)?;
    let running = bots.running.lock().unwrap();
    let off = crate::policy::denied(crate::policy::Feature::Bots);
    let row = |bot: Bot| BotRow {
        state: match running.get(&bot.id) {
            _ if bot.paused || off => BotState::Paused,
            Some(r) => r.state,
            None => BotState::Token,
        },
        bot,
    };
    Ok(all.into_iter().map(row).collect())
}

/// Whether a bot could work as `setup` says.
fn check(r: &Ready, setup: &BotSetup) -> Result<(), ApiError> {
    let account = match setup.account_id {
        Some(id) => accounts::get(&r.db, id)?,
        None => None,
    };
    let folder = projects::get(&r.db, setup.project_id)?.and_then(|p| p.path);
    if setup.name.trim().is_empty() || account.is_none() || folder.is_none() {
        return Err(ApiError::new("bot.invalid", "no name, account or folder"));
    }
    Ok(())
}

/// Adds the bot `token` belongs to. One whose messages go to a server is only taken from it with
/// `take_over`: that server stops hearing it.
#[tauri::command]
pub async fn bots_add(
    app: AppHandle,
    state: State<'_, AppState>,
    setup: BotSetup,
    token: String,
    take_over: bool,
) -> Result<Uuid, ApiError> {
    crate::policy::permit(crate::policy::Feature::Bots)?;
    let r = state.ready()?;
    check(r, &setup)?;
    let api = Telegram::new(telegram::API, &token)?;
    let me = api.me().await?;
    if super::known(&r.db, me.id)? {
        return Err(ApiError::new("bot.taken", "this bot is here already"));
    }
    if api.has_webhook().await? {
        if !take_over {
            return Err(ApiError::new("bot.webhook", "a server uses this bot"));
        }
        api.drop_webhook().await?;
    }
    let id = super::add(&r.db, &setup, me.id, &me.username)?;
    if let Err(e) = key::set_login(&name(id), Some(token.trim())) {
        super::remove(&r.db, id)?;
        return Err(e.into());
    }
    start(&app, r, id, api);
    changed(&app);
    Ok(id)
}

/// Changes a bot; its token and owner stay.
#[tauri::command]
pub fn bots_save(
    app: AppHandle,
    state: State<'_, AppState>,
    id: Uuid,
    setup: BotSetup,
) -> Result<(), ApiError> {
    let r = state.ready()?;
    check(r, &setup)?;
    super::save(&r.db, id, &setup)?;
    changed(&app);
    Ok(())
}

/// Switches a bot off, or on again. What is written to it meanwhile waits in Telegram.
#[tauri::command]
pub async fn bots_pause(
    app: AppHandle,
    state: State<'_, AppState>,
    bots: State<'_, Bots>,
    id: Uuid,
    paused: bool,
) -> Result<(), ApiError> {
    let r = state.ready()?;
    super::pause(&r.db, id, paused)?;
    // Dropped either way, so that two never read the same messages.
    bots.running.lock().unwrap().remove(&id);
    if !paused {
        wake(&app, r, id);
    }
    changed(&app);
    Ok(())
}

/// Stops a bot and forgets it and its token; its chats stay.
#[tauri::command]
pub async fn bots_remove(
    app: AppHandle,
    state: State<'_, AppState>,
    bots: State<'_, Bots>,
    id: Uuid,
) -> Result<(), ApiError> {
    let r = state.ready()?;
    bots.running.lock().unwrap().remove(&id);
    super::remove(&r.db, id)?;
    changed(&app);
    Ok(key::set_login(&name(id), None)?)
}

/// What makes its sender the owner of a bot that has none.
#[tauri::command]
pub fn bots_code(
    state: State<'_, AppState>,
    bots: State<'_, Bots>,
    id: Uuid,
) -> Result<Option<BotCode>, ApiError> {
    let bot = super::get(&state.ready()?.db, id)?.filter(|b| b.owner_id.is_none());
    let running = bots.running.lock().unwrap();
    let (Some(bot), Some(r)) = (bot, running.get(&id)) else {
        return Ok(None);
    };
    let code = r.line.code();
    Ok(Some(BotCode {
        text: format!("/start {code}"),
        link: format!("https://t.me/{}?start={code}", bot.username),
    }))
}
