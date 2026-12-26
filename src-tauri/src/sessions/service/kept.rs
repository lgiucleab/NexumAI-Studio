//! Chats whose agent goes on while the app is closed (Phase 5 row 1). The agent runs in the
//! background program (`crate::background`), and the chat's row notes how to go on with it. The
//! next run of the app takes it up: it reads what was said meanwhile and goes on listening.

use super::{EventSink, Live, ServiceError, SessionService};
use crate::adapters::child::{self, Keep, Memory};
use crate::sessions::{self, Local, Session, SessionStatus, followups};
use crate::ssh::helper::Helper;
use crate::ssh::place;
use crate::storage::Db;
use nexum_helper::proto::Listed;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use uuid::Uuid;

/// What was said meanwhile has been read when nothing more came for this long; not waited for
/// longer than that, though: one still at work never stops.
const QUIET: Duration = Duration::from_millis(200);
const LONGEST: Duration = Duration::from_secs(2);

/// What the background program is told about a chat's agent, to be given back.
#[derive(Serialize, Deserialize)]
struct ChatTag {
    chat: Uuid,
}

/// How to take a chat's agent up again, as its row keeps it.
#[derive(Serialize, Deserialize)]
struct Note {
    /// Its id in the background program.
    program: String,
    turns: usize,
    tasks: Vec<String>,
    pending: HashMap<String, (String, Value)>,
    /// What its adapter has to know.
    memory: Value,
}

/// The hold on a running CLI that goes on without the app.
pub(super) struct Hold {
    /// The SSH host it is on; None for this computer.
    host: Option<Uuid>,
    program: Arc<OnceLock<String>>,
    pub(super) memory: Option<Memory>,
    /// The note as the row has it.
    noted: String,
}

/// How a chat is whose agent went on without the app.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum Meanwhile {
    /// It still works.
    Working,
    /// It waits for an answer.
    Waits,
    /// It finished.
    Done,
}

/// A chat whose agent went on without the app.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct BackChat {
    pub id: Uuid,
    pub state: Meanwhile,
}

/// What became of the agents that may have gone on.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct TakenUp {
    pub back: Vec<BackChat>,
    /// The chats whose agent was at work and is gone: the app's end cut them off.
    pub cut_off: Vec<Uuid>,
}

impl Live {
    /// Notes for the next run of the app how to go on with the CLI, if it stays and that changed.
    pub(super) fn remember(&self, db: &Db) {
        let mut kept = self.kept.lock().unwrap();
        let Some(hold) = kept.as_mut() else { return };
        let (Some(program), Some(memory)) = (hold.program.get(), &hold.memory) else {
            return;
        };
        let note = Note {
            program: program.clone(),
            turns: self.turns.load(Ordering::SeqCst),
            tasks: self.tasks.lock().unwrap().iter().cloned().collect(),
            pending: self.pending.lock().unwrap().clone(),
            memory: memory(),
        };
        let note = serde_json::to_string(&note).unwrap_or_default();
        if note != hold.noted && sessions::set_local(db, self.id, Local::Kept, Some(&note)).is_ok()
        {
            hold.noted = note;
        }
    }

    /// The CLI ends: nothing of it is there for the next run.
    pub(super) fn forget(&self, db: &Db) {
        if self.kept.lock().unwrap().take().is_some() {
            let _ = sessions::set_local(db, self.id, Local::Kept, None);
        }
    }
}

impl SessionService {
    /// Has the chat's next CLI go on without the app, when the user wants that.
    pub(super) fn keep(&self, session: &Session) -> Option<Keep> {
        let host = place::host(&self.work_dir(session).ok()?);
        let helper = self.keeper(host)?;
        let keep = Keep {
            helper,
            tag: serde_json::to_string(&ChatTag { chat: session.id }).ok()?,
            left: self.left.subscribe(),
            program: Arc::default(),
        };
        *self.live(session.id).kept.lock().unwrap() = Some(Hold {
            host,
            program: keep.program.clone(),
            memory: None,
            noted: String::new(),
        });
        Some(keep)
    }

    /// Where agents go on without the app: on this computer (None) or on `host`. None when the
    /// user doesn't want that, or it can't be reached.
    fn keeper(&self, host: Option<Uuid>) -> Option<Arc<Helper>> {
        match host {
            None => self.background.get()?(),
            Some(host) if place::keeps() => place::helper(host).ok(),
            Some(_) => None,
        }
    }

    /// Whether the chat's agent goes on when the app closes now.
    pub(super) fn goes_on(&self, live: &Live) -> bool {
        let place = live.kept.lock().unwrap().as_ref().map(|k| k.host);
        let wanted = match place {
            None => false,
            Some(None) => self.keeper(None).is_some(),
            // Also without a line to it.
            Some(Some(_)) => place::keeps(),
        };
        wanted && !live.idle_for(Duration::ZERO)
    }

    /// How many agents work now, chats open as terminals aside, and how many of them go on when
    /// the app quits. Then how many chats are open as terminals.
    pub fn at_work(&self) -> (usize, usize, usize) {
        let all: Vec<Arc<Live>> = self.live.lock().unwrap().values().cloned().collect();
        let work = all.iter().filter(|live| !live.idle_for(Duration::ZERO));
        let kept = work.clone().filter(|l| l.kept.lock().unwrap().is_some());
        let as_terminals = self.in_cli.lock().unwrap().len();
        (work.count(), kept.count(), as_terminals)
    }

    /// Ends the agents that would go on without the app; the chats they belong to.
    pub async fn stop_kept(&self) -> Result<Vec<Uuid>, ServiceError> {
        let all: Vec<Arc<Live>> = self.live.lock().unwrap().values().cloned().collect();
        let mut stopped = vec![];
        for live in all {
            if live.kept.lock().unwrap().is_some() {
                self.stop(live.id).await?;
                stopped.push(live.id);
            }
        }
        Ok(stopped)
    }

    /// Takes up the chats whose agent went on in `helper`, that of `host` or of this computer;
    /// `sink` gives where a chat's events go. The other ones noted there count as cut off from
    /// then on. With no helper on this computer nothing went on here, and on hosts neither when
    /// the user does not want that.
    pub async fn take_up(
        &self,
        host: Option<Uuid>,
        helper: Option<&Arc<Helper>>,
        sink: impl Fn(Uuid) -> EventSink,
    ) -> Result<TakenUp, ServiceError> {
        // One at a time: what the first has not reached yet is not lost.
        let _one = self.taking_up.lock().await;
        let all = match helper {
            Some(h) => h.ours().await.map_err(|e| {
                ServiceError::from(crate::adapters::AdapterError::Spawn(e.to_string()))
            })?,
            None => vec![],
        };
        let mut back = vec![];
        for it in all {
            let tag = it.tag.as_deref().map(serde_json::from_str::<ChatTag>);
            let (Some(Ok(ChatTag { chat })), Some(helper)) = (tag, helper) else {
                continue; // A terminal.
            };
            match self.take_up_one(chat, &it, helper, &sink).await {
                Ok(true) => back.push(self.live(chat)),
                Ok(false) => {}
                // It can't be gone on with: its chat goes on with a new one.
                Err(e) => {
                    crate::app_log::note("background chat", e.code(), None);
                    helper.discard(&it.id);
                }
            }
        }
        // The rest did not go on: the computer restarted, or the user turned it off.
        let mut cut_off = vec![];
        for id in sessions::kept(&self.db)? {
            let live = self.live(id);
            if live.kept.lock().unwrap().is_some() {
                continue;
            }
            // One on another host is heard of when that is connected.
            let chat = sessions::get(&self.db, id)?;
            let dir = chat.and_then(|chat| self.work_dir(&chat).ok());
            let hosts = helper.is_some() || place::keeps();
            if hosts && dir.is_some_and(|dir| place::host(&dir) != host) {
                continue;
            }
            sessions::set_local(&self.db, id, Local::Kept, None)?;
            followups::set_paused(&self.db, Some(id), true)?;
            let was = sessions::get(&self.db, id)?.map(|s| s.status);
            if was == Some(SessionStatus::Running) {
                sessions::set_status(&self.db, id, SessionStatus::Error)?;
                cut_off.push(id);
            }
        }
        let read = back.iter().map(|live| async {
            while !live.active_for(QUIET) {
                tokio::time::sleep(QUIET / 4).await;
            }
        });
        let _ = tokio::time::timeout(LONGEST, futures_util::future::join_all(read)).await;
        let back = back.iter().map(|live| live.back()).collect();
        Ok(TakenUp { back, cut_off })
    }

    /// Takes up the chat `id`, whose agent is `it`; false when this run has it already, or it was
    /// left idle.
    async fn take_up_one(
        &self,
        id: Uuid,
        it: &Listed,
        helper: &Arc<Helper>,
        sink: &impl Fn(Uuid) -> EventSink,
    ) -> Result<bool, ServiceError> {
        let session = sessions::get(&self.db, id)?.ok_or(ServiceError::NotFound(id))?;
        let live = self.live(id);
        let mut process = live.process.lock().await;
        let ours = |live: &Live| {
            let kept = live.kept.lock().unwrap();
            kept.as_ref().and_then(|k| k.program.get().cloned())
        };
        if ours(&live).as_ref() == Some(&it.id) {
            return Ok(false);
        }
        let text = sessions::local(&self.db, id, Local::Kept)?.unwrap_or_default();
        let note = serde_json::from_str::<Note>(&text).ok();
        // Another one: the chat went on without this one, or never knew it.
        let Some(note) = note.filter(|n| n.program == it.id && process.is_none()) else {
            return Err(ServiceError::Stopped);
        };
        let root = self.work_dir(&session)?;
        let gone = |e: crate::ssh::SshError| crate::adapters::AdapterError::Spawn(e.to_string());
        let rejoined = helper.rejoin(it).await.map_err(gone)?;
        let piped = child::again(rejoined, self.left.subscribe());
        let adapter = (self.adapters)(session.client)?;
        let spawned = adapter.rejoin(piped, &root, note.memory).await?;

        let generation = live.next_generation();
        let working = note.turns > 0;
        live.turns.store(note.turns, Ordering::SeqCst);
        *live.tasks.lock().unwrap() = note.tasks.into_iter().collect();
        *live.pending.lock().unwrap() = note.pending;
        *live.sink.lock().unwrap() = Some(sink(id));
        *live.kept.lock().unwrap() = Some(Hold {
            host: place::host(&root),
            program: Arc::new(OnceLock::from(note.program)),
            memory: spawned.session.memory(),
            noted: text,
        });
        live.touch();
        let status = match working {
            true => SessionStatus::Running,
            false => SessionStatus::Idle,
        };
        sessions::set_status(&self.db, id, status)?;
        let started = (spawned.session, spawned.events, vec![]);
        self.follow(session, &live, generation, root, &mut process, started);
        Ok(true)
    }
}

impl Live {
    /// Whether nothing was said for `limit`.
    fn active_for(&self, limit: Duration) -> bool {
        self.active.lock().unwrap().elapsed() >= limit
    }

    /// How the chat is, now that it is back.
    fn back(&self) -> BackChat {
        let state = if !self.pending.lock().unwrap().is_empty() {
            Meanwhile::Waits
        } else if self.turns.load(Ordering::SeqCst) > 0 {
            Meanwhile::Working
        } else {
            Meanwhile::Done
        };
        BackChat { id: self.id, state }
    }
}
