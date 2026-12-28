//! What a phone may ask of this computer, beyond reading and answering chats: a new chat, stopping,
//! the queue, the model and mode, photos, the changed files, commits and the pull request. Every
//! question has an id the phone made up. One that does something is written down with its answer
//! for a day, so the phone can ask again after a lost connection and it is still done once.
//!
//! The phone is trusted with the chats, not with the computer: every id, path, model and mode is
//! checked here against what this computer has, and nothing makes a chat ask less than it does now.

use std::collections::{BTreeSet, HashMap};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use rusqlite::{OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use super::protocol::{REPLY_BYTES, TEXT_MAX, fitting, trim_strings};
use crate::adapters::ClientKind;
use crate::adapters::models::{self, ModelList};
use crate::attachments::{self, AttachmentError, AttachmentSource};
use crate::commands::{ApiError, Ready, git_dir};
use crate::git::source_control::{self as sc, PushMode};
use crate::git::status::LineCount;
use crate::git::{self, GitStatus};
use crate::github::{self, MergeMethod, PrAction};
use crate::sessions::service::EventSink;
use crate::sessions::{self, NewSession, Session, SessionStatus, followups};
use crate::storage::{Db, StorageError, now_ms};
use crate::{accounts, projects};

/// How long an answer is kept for a phone that asks again.
const DAY_MS: i64 = 24 * 60 * 60 * 1000;
/// How long a repeated question waits for the answer of the first one.
const PATIENCE: Duration = Duration::from_secs(10 * 60);
/// How long a CLI's list of models counts as new.
const FRESH_MS: i64 = 10 * 60 * 1000;
/// Most pieces of one photo.
const PIECES_MAX: usize = 64;
/// Most photos kept while they arrive; also the most in one message from the phone.
const PHOTOS_MAX: usize = 10;
/// Longest name of a new chat, in characters (as the window names them).
const TITLE_MAX: usize = 60;
/// Longest line of a diff, in characters.
const LINE_MAX: usize = 500;

/// A question.
#[derive(Debug, Deserialize)]
#[serde(tag = "what", rename_all = "camelCase")]
enum What {
    /// What a new chat can be made of.
    Options,
    /// The models of an account.
    Models {
        account: Uuid,
    },
    Create {
        project: Uuid,
        account: Uuid,
        model: Option<String>,
        worktree: bool,
        text: String,
    },
    /// A chat's model, mode and queue.
    Chat {
        id: Uuid,
    },
    Set {
        id: Uuid,
        model: Option<String>,
        mode: Option<String>,
    },
    /// One piece of a photo, base64: `n` of `of`, from 0.
    Photo {
        key: Uuid,
        n: usize,
        of: usize,
        data: String,
    },
    Send {
        id: Uuid,
        text: String,
        photos: Vec<Uuid>,
    },
    Stop {
        id: Uuid,
    },
    Unqueue {
        id: Uuid,
        item: Uuid,
    },
    Changes {
        id: Uuid,
    },
    Diff {
        id: Uuid,
        path: String,
    },
    /// Commits `paths`, which must be all that changed.
    Commit {
        id: Uuid,
        message: String,
        paths: BTreeSet<String>,
    },
    Push {
        id: Uuid,
    },
    /// The pull request of the chat's branch.
    Pr {
        id: Uuid,
    },
    PrComment {
        id: Uuid,
        text: String,
    },
    /// Merges it as it was shown: only while `head` is its last commit.
    PrMerge {
        id: Uuid,
        head: String,
        method: MergeMethod,
    },
}

impl What {
    /// Whether asking twice is the same as asking once.
    fn reads(&self) -> bool {
        matches!(
            self,
            Self::Options
                | Self::Models { .. }
                | Self::Chat { .. }
                | Self::Photo { .. }
                | Self::Changes { .. }
                | Self::Diff { .. }
                | Self::Pr { .. }
        )
    }
}

/// A photo on its way: its id and its pieces.
type Photo = (Uuid, Vec<Option<Vec<u8>>>);

/// What is kept in memory between questions.
#[derive(Default)]
pub struct Kept {
    /// The newest last; as many as one message takes.
    photos: Mutex<Vec<Photo>>,
    /// The models each account's CLI named, and when.
    models: Mutex<HashMap<Uuid, (i64, ModelList)>>,
}

impl Kept {
    /// Remembers the models of `account`.
    pub fn know(&self, account: Uuid, list: ModelList) {
        self.models
            .lock()
            .unwrap()
            .insert(account, (now_ms(), list));
    }

    /// Takes in a piece of photo `key`.
    fn piece(&self, key: Uuid, n: usize, of: usize, data: &str) -> Result<(), ApiError> {
        let bad = || refuse("phone.photo");
        if n >= of || of > PIECES_MAX {
            return Err(bad());
        }
        let data = B64.decode(data).map_err(|_| bad())?;
        let mut all = self.photos.lock().unwrap();
        let mut photo = match all.iter().position(|p| p.0 == key) {
            Some(at) => all.remove(at),
            None => (key, vec![None; of]),
        };
        *photo.1.get_mut(n).ok_or_else(bad)? = Some(data);
        let size: usize = photo.1.iter().flatten().map(Vec::len).sum();
        if size as u64 > attachments::MAX_IMAGE {
            return Err(AttachmentError::TooBig("photo.jpg".into()).into());
        }
        if all.len() == PHOTOS_MAX {
            all.remove(0);
        }
        all.push(photo);
        Ok(())
    }

    /// The whole photos `keys`, which are then forgotten; an error when a piece is missing.
    fn take(&self, keys: &[Uuid]) -> Result<Vec<AttachmentSource>, ApiError> {
        let mut all = self.photos.lock().unwrap();
        let whole = |key: &Uuid| {
            let (_, pieces) = all.iter().find(|p| p.0 == *key)?;
            let bytes: Option<Vec<Vec<u8>>> = pieces.iter().cloned().collect();
            Some(AttachmentSource::Bytes {
                name: "photo.jpg".into(),
                bytes: bytes?.concat(),
            })
        };
        let found: Option<Vec<_>> = keys.iter().map(whole).collect();
        let found = found.ok_or_else(|| refuse("phone.photo"))?;
        all.retain(|p| !keys.contains(&p.0));
        Ok(found)
    }
}

/// Something the window shows was changed for a phone.
pub enum Changed {
    /// The chats of this project.
    Chats(Uuid),
    /// The queue of this chat.
    Queue(Uuid),
}

/// What the questions are answered with.
pub struct Asks<'a> {
    pub r: &'a Ready,
    pub kept: &'a Kept,
    /// Where the events of a turn go that the phone starts.
    pub sink: &'a (dyn Fn(Uuid) -> EventSink + Sync),
    pub changed: &'a (dyn Fn(Changed) + Sync),
}

/// The error with a code of ours.
fn refuse(code: &str) -> ApiError {
    ApiError::new(code, "refused")
}

/// Writes down that `rid` is being done; false when it was asked before.
pub fn claim(db: &Db, rid: Uuid) -> Result<bool, StorageError> {
    db.with(|c| {
        c.execute("DELETE FROM phone_asks WHERE at < ?1", [now_ms() - DAY_MS])?;
        let new = c.execute(
            "INSERT OR IGNORE INTO phone_asks (rid, at) VALUES (?1, ?2)",
            params![rid.to_string(), now_ms()],
        )?;
        Ok(new == 1)
    })
}

/// Keeps the answer to `rid`.
fn keep(db: &Db, rid: Uuid, answer: &Value) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "UPDATE phone_asks SET answer = ?2 WHERE rid = ?1",
            params![rid.to_string(), answer.to_string()],
        )
    })?;
    Ok(())
}

/// The answer kept for `rid`, once there is one.
fn kept_answer(db: &Db, rid: Uuid) -> Option<Value> {
    let found = db.with(|c| {
        c.query_row(
            "SELECT answer FROM phone_asks WHERE rid = ?1",
            [rid.to_string()],
            |r| r.get::<_, Option<String>>(0),
        )
        .optional()
    });
    serde_json::from_str(&found.ok()???).ok()
}

/// At launch: what the last run did not finish is not known to be done, and is not done again.
pub fn give_up(db: &Db) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "UPDATE phone_asks SET answer = '{\"error\":\"phone.unsure\"}' WHERE answer IS NULL",
            [],
        )
    })?;
    Ok(())
}

/// The modes a phone may choose for a chat of `client` that is in `now`: that one, and those that
/// ask more. `None` is the CLI's own default. An agent whose modes are not known here keeps its own.
fn modes(client: ClientKind, now: Option<&str>) -> Vec<Option<&str>> {
    let order: Vec<_> = crate::policy::known_modes(client)
        .iter()
        .map(|(mode, _)| *mode)
        .filter(|m| {
            let mode = m.map(String::from);
            crate::policy::mode(client, mode.clone()) == mode
        })
        .collect();
    match order.iter().position(|m| *m == now) {
        Some(at) => order[..=at].to_vec(),
        None => order.first().copied().into_iter().chain([now]).collect(),
    }
}

impl Asks<'_> {
    /// The answer to one `ask` message: `{"value": …}` or `{"error": <code>}`.
    pub async fn answer(&self, msg: &Value) -> Value {
        let rid = serde_json::from_value::<Uuid>(msg["rid"].clone());
        let (Ok(rid), Ok(what)) = (rid, serde_json::from_value::<What>(msg.clone())) else {
            return json!({"error": "phone.old"});
        };
        let db = &self.r.db;
        let said = |r: Result<Value, ApiError>| match r {
            Ok(value) => json!({ "value": value }),
            Err(e) => json!({ "error": e.code }),
        };
        if what.reads() {
            return said(self.run(what).await);
        }
        match claim(db, rid) {
            Ok(true) => {
                let answer = said(self.run(what).await);
                let _ = keep(db, rid, &answer);
                answer
            }
            Ok(false) => {
                let wait = async {
                    loop {
                        if let Some(answer) = kept_answer(db, rid) {
                            return answer;
                        }
                        tokio::time::sleep(Duration::from_millis(300)).await;
                    }
                };
                let waited = tokio::time::timeout(PATIENCE, wait).await;
                waited.unwrap_or_else(|_| json!({"error": "phone.unsure"}))
            }
            // Not written down is not done: a repeat could do it twice.
            Err(e) => json!({ "error": ApiError::from(e).code }),
        }
    }

    async fn run(&self, what: What) -> Result<Value, ApiError> {
        let r = self.r;
        match what {
            What::Options => self.options(),
            What::Models { account } => Ok(json!(self.models(account).await?)),
            What::Create {
                project,
                account,
                model,
                worktree,
                text,
            } => self.create(project, account, model, worktree, text).await,
            What::Chat { id } => self.chat(id),
            What::Set { id, model, mode } => self.set(id, model, mode).await,
            What::Photo { key, n, of, data } => {
                self.kept.piece(key, n, of, &data)?;
                Ok(Value::Null)
            }
            What::Send { id, text, photos } => self.send(id, text, photos).await,
            What::Stop { id } => {
                // Held first, or the end of the turn would send the next one.
                followups::set_paused(&r.db, Some(id), true)?;
                (self.changed)(Changed::Queue(id));
                r.sessions.stop(id).await?;
                (self.changed)(Changed::Chats(self.session(id)?.project_id));
                Ok(Value::Null)
            }
            What::Unqueue { id, item } => {
                followups::get(&r.db, item)?
                    .filter(|f| f.session_id == id)
                    .ok_or_else(|| refuse("phone.gone"))?;
                followups::remove(&r.db, &[item])?;
                (self.changed)(Changed::Queue(id));
                Ok(Value::Null)
            }
            What::Changes { id } => self.changes(id).await,
            What::Diff { id, path } => self.diff(id, path).await,
            What::Commit { id, message, paths } => self.commit(id, message, paths).await,
            What::Push { id } => {
                sc::push(&self.dir(id)?, PushMode::Plain).await?;
                Ok(Value::Null)
            }
            What::Pr { id } => self.pr(id).await,
            What::PrComment { id, text } => {
                if text.trim().is_empty() {
                    return Err(refuse("phone.empty"));
                }
                let dir = self.dir(id)?;
                let number = self.pr_number(&dir).await?;
                // Its id is read here, so the phone can't name anything else on GitHub.
                let subject = github::page(&dir, number).await?.id;
                let comment = PrAction::Comment { id: subject, text };
                github::act(&dir, number, &comment).await?;
                Ok(Value::Null)
            }
            What::PrMerge { id, head, method } => {
                let dir = self.dir(id)?;
                let merge = PrAction::Merge {
                    method: Some(method),
                    automatic: false,
                    head,
                };
                github::act(&dir, self.pr_number(&dir).await?, &merge).await?;
                Ok(Value::Null)
            }
        }
    }

    fn session(&self, id: Uuid) -> Result<Session, ApiError> {
        sessions::get(&self.r.db, id)?.ok_or_else(|| refuse("session.not_found"))
    }

    /// The folder chat `id` works in.
    fn dir(&self, id: Uuid) -> Result<PathBuf, ApiError> {
        git_dir(self.r, Some(id), None, None)
    }

    /// Projects with a folder here, this computer's accounts, and what the newest chat uses.
    fn options(&self) -> Result<Value, ApiError> {
        let db = &self.r.db;
        let mut all = projects::list(db)?;
        all.retain(|p| p.path.is_some());
        let mut mine = accounts::list(db)?;
        mine.retain(|a| a.host().is_none());
        let mut chats = Vec::new();
        for p in &all {
            chats.extend(sessions::list(db, p.id)?);
        }
        chats.retain(|s| mine.iter().any(|a| a.id == s.account_id));
        let last = chats.iter().max_by_key(|s| s.created_at);
        Ok(json!({
            "projects": all.iter().map(|p| json!({"id": p.id, "name": p.name})).collect::<Vec<_>>(),
            "accounts": mine.iter()
                .map(|a| json!({"id": a.id, "name": a.name, "client": a.client}))
                .collect::<Vec<_>>(),
            "last": last.map(|s| json!({"project": s.project_id, "account": s.account_id, "model": s.model})),
        }))
    }

    /// The models of `account`: asked of its CLI now and then, else what its last chat named.
    async fn models(&self, account: Uuid) -> Result<ModelList, ApiError> {
        let account = accounts::get(&self.r.db, account)?.ok_or_else(|| refuse("phone.gone"))?;
        let known = self.kept.models.lock().unwrap().get(&account.id).cloned();
        if let Some((_, list)) = known.filter(|(at, _)| now_ms() - at < FRESH_MS) {
            return Ok(list);
        }
        if let Ok(Some(list)) = models::list(&account.to_ref(), None, &[]).await {
            self.kept.know(account.id, list.clone());
            return Ok(list);
        }
        let named = self.r.db.with(|c| {
            c.query_row(
                "SELECT json_extract(m.payload_json, '$.models')
                 FROM messages m JOIN sessions s ON s.id = m.session_id
                 WHERE s.account_id = ?1 AND m.kind = 'session_started'
                   AND json_array_length(m.payload_json, '$.models') > 0
                 ORDER BY m.created_at DESC LIMIT 1",
                [account.id.to_string()],
                |r| r.get::<_, String>(0),
            )
            .optional()
        })?;
        Ok(ModelList {
            main: named
                .and_then(|n| serde_json::from_str(&n).ok())
                .unwrap_or_default(),
            more: Vec::new(),
        })
    }

    /// Refuses a model that is not one of `account`'s: it becomes a CLI's argument.
    async fn check_model(&self, account: Uuid, model: Option<&String>) -> Result<(), ApiError> {
        let Some(model) = model else { return Ok(()) };
        let list = self.models(account).await?;
        if list.main.contains(model) || list.more.contains(model) {
            Ok(())
        } else {
            Err(refuse("phone.model"))
        }
    }

    async fn create(
        &self,
        project: Uuid,
        account: Uuid,
        model: Option<String>,
        worktree: bool,
        text: String,
    ) -> Result<Value, ApiError> {
        let r = self.r;
        let gone = || refuse("phone.gone");
        let first = text.lines().map(str::trim).find(|l| !l.is_empty());
        let title = first.ok_or_else(|| refuse("phone.empty"))?;
        projects::get(&r.db, project)?
            .and_then(|p| p.path)
            .ok_or_else(gone)?;
        let account = accounts::get(&r.db, account)?
            .filter(|a| a.host().is_none())
            .ok_or_else(gone)?;
        self.check_model(account.id, model.as_ref()).await?;
        let new = NewSession {
            project_id: project,
            account_id: account.id,
            client: account.client,
            title: title.chars().take(TITLE_MAX).collect(),
            model,
            worktree_path: None,
            branch: None,
            base: None,
            repos: Vec::new(),
            link: None,
            nest_parent_id: None,
            effort: None,
            permission_mode: None,
            use_worktree: worktree,
            host: None,
            parent_session_id: None,
        };
        let chat = r.sessions.create(new, &r.data_dir).await?;
        (self.changed)(Changed::Chats(project));
        if worktree {
            // The agent may do without, and sees what is missing better than the app does.
            let _ = crate::automations::runner::set_up(&r.db, chat.id).await;
        }
        let sent = r
            .sessions
            .send(chat.id, &text, (self.sink)(chat.id))
            .await
            .map_err(ApiError::from);
        (self.changed)(Changed::Chats(project));
        // The chat is there either way: the phone opens it, and says what went wrong.
        Ok(json!({"id": chat.id, "error": sent.err().map(|e| e.code)}))
    }

    fn chat(&self, id: Uuid) -> Result<Value, ApiError> {
        let s = self.session(id)?;
        let mut queue = followups::list(&self.r.db)?;
        queue.retain(|f| f.session_id == id);
        let paused = queue.iter().any(|f| f.paused);
        let queue = queue.iter().map(|f| {
            let text: String = f.text.chars().take(LINE_MAX).collect();
            json!({"id": f.id, "text": text, "photos": f.attachments.len()})
        });
        Ok(json!({
            "account": s.account_id, "model": s.model, "mode": s.permission_mode,
            "modes": modes(s.client, s.permission_mode.as_deref()),
            "queue": fitting(queue), "paused": paused,
        }))
    }

    async fn set(
        &self,
        id: Uuid,
        model: Option<String>,
        mode: Option<String>,
    ) -> Result<Value, ApiError> {
        let s = self.session(id)?;
        if s.status == SessionStatus::Running {
            return Err(refuse("session.busy"));
        }
        if !modes(s.client, s.permission_mode.as_deref()).contains(&mode.as_deref()) {
            return Err(refuse("phone.mode"));
        }
        if model != s.model {
            self.check_model(s.account_id, model.as_ref()).await?;
        }
        self.r
            .sessions
            .set_options(id, model, s.effort, mode)
            .await?;
        (self.changed)(Changed::Chats(s.project_id));
        Ok(Value::Null)
    }

    /// Sends `text` with its photos, or queues it while the agent works.
    async fn send(&self, id: Uuid, text: String, photos: Vec<Uuid>) -> Result<Value, ApiError> {
        let r = self.r;
        let s = self.session(id)?;
        if text.trim().is_empty() && photos.is_empty() {
            return Err(refuse("phone.empty"));
        }
        let dir = r.data_dir.join("attachments").join(id.to_string());
        let files = attachments::save(&dir, &self.kept.take(&photos)?, &|_| false)?;
        if s.status == SessionStatus::Running {
            followups::add(&r.db, id, &text, files)?;
            (self.changed)(Changed::Queue(id));
            return Ok(json!({"queued": true}));
        }
        // The user goes on, so what waits goes on too, after this turn.
        followups::set_paused(&r.db, Some(id), false)?;
        (self.changed)(Changed::Queue(id));
        r.sessions
            .send_with(id, &text, files, (self.sink)(id))
            .await?;
        Ok(json!({"queued": false}))
    }

    /// The state of the chat's folder; an error when it is no repository.
    async fn status(&self, id: Uuid) -> Result<(PathBuf, GitStatus), ApiError> {
        let dir = self.dir(id)?;
        let st = sc::status_full(&dir).await?;
        Ok((dir, st.ok_or(git::GitError::NotRepo)?))
    }

    async fn changes(&self, id: Uuid) -> Result<Value, ApiError> {
        let (_, st) = self.status(id).await?;
        let files = st.files.iter().map(|f| {
            let sides = [f.lines_staged, f.lines_work];
            let sum = |of: fn(&LineCount) -> u32| -> u32 { sides.iter().flatten().map(of).sum() };
            json!({"path": f.path, "code": f.code,
                "added": sum(|l| l.added), "removed": sum(|l| l.removed)})
        });
        let shown = fitting(files);
        Ok(json!({
            "branch": st.branch, "ahead": st.ahead, "pushed": st.upstream.is_some(),
            "remote": !st.no_remote, "more": st.files.len() - shown.len(), "files": shown,
        }))
    }

    async fn diff(&self, id: Uuid, path: String) -> Result<Value, ApiError> {
        let (dir, st) = self.status(id).await?;
        if !st.files.iter().any(|f| f.path == path) {
            return Err(refuse("phone.file"));
        }
        let diff = git::review::file_diff(&dir, &path, None, false).await?;
        let all: usize = diff.hunks.iter().map(|h| h.lines.len()).sum();
        let lines = diff.hunks.into_iter().flat_map(|h| h.lines).map(|l| {
            let mut v = json!(l);
            trim_strings(&mut v, LINE_MAX);
            v
        });
        let lines = fitting(lines);
        let cut = lines.len() < all;
        Ok(json!({"binary": diff.binary, "lines": lines, "cut": cut}))
    }

    /// Commits everything that changed, when that is still what the phone showed.
    async fn commit(
        &self,
        id: Uuid,
        message: String,
        paths: BTreeSet<String>,
    ) -> Result<Value, ApiError> {
        if message.trim().is_empty() {
            return Err(refuse("git.empty_message"));
        }
        let (dir, st) = self.status(id).await?;
        // Staging a file with conflicts would call them solved.
        if st.merging.is_some() || st.files.iter().any(|f| f.code == 'U') {
            return Err(refuse("phone.merging"));
        }
        if st.files.iter().map(|f| &f.path).ne(&paths) {
            return Err(refuse("phone.changed"));
        }
        if paths.is_empty() {
            return Err(refuse("git.no_changes"));
        }
        sc::stage(&dir, &paths.into_iter().collect::<Vec<_>>()).await?;
        sc::commit(&dir, &message, false).await?;
        (self.changed)(Changed::Chats(self.session(id)?.project_id));
        Ok(Value::Null)
    }

    /// The pull request of the branch checked out in `dir`.
    async fn pr_number(&self, dir: &std::path::Path) -> Result<u32, ApiError> {
        let info = github::pr_info(dir).await;
        Ok(info.ok_or_else(|| refuse("phone.gone"))?.number)
    }

    async fn pr(&self, id: Uuid) -> Result<Value, ApiError> {
        let dir = self.dir(id)?;
        let Some(info) = github::pr_info(&dir).await else {
            return Ok(Value::Null);
        };
        let page = github::page(&dir, info.number).await?;
        let mut body = json!(page.description.body);
        trim_strings(&mut body, TEXT_MAX);
        // The newest that fit beside the description.
        let mut comments = fitting(page.comments.iter().rev().take(50).map(|c| {
            let mut c = json!({"id": c.id, "author": c.author, "body": c.body, "at": c.at});
            trim_strings(&mut c, REPLY_BYTES / 100);
            c
        }));
        comments.reverse();
        Ok(json!({
            "pr": page.pr, "branch": page.branch, "body": body, "comments": comments,
            "added": page.files.iter().map(|f| f.added).sum::<u32>(),
            "removed": page.files.iter().map(|f| f.removed).sum::<u32>(),
            "merge": page.merge,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_agent_with_modes_not_known_here_keeps_its_own() {
        assert_eq!(modes(ClientKind::Gemini, Some("yolo")), [Some("yolo")]);
        // Codex's default is its own setting, which may be anything: only "read only" is surely less.
        assert_eq!(modes(ClientKind::Codex, None), [Some("read-only"), None]);
        assert_eq!(
            modes(ClientKind::Claude, Some("bypassPermissions")),
            [Some("plan"), Some("bypassPermissions")]
        );
    }
}
