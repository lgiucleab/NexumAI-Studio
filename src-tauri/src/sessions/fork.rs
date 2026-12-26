//! "Fork": a new chat that goes on from another chat's conversation, as a whole or up to one of
//! its answers (Phase 4 §6.2.6), and side questions (`/btw`), which know the chat but start blank.

use super::service::{RESUME_CHECK, SIDE_MODE, ServiceError, SessionService};
use super::{Local, Session, messages, rewind};
use crate::adapters::{AdapterError, ClientKind};
use crate::events::AgentEvent;
use crate::sessions;
use uuid::Uuid;

/// How to fork a chat.
#[derive(Debug, Clone, Default)]
pub struct Fork {
    /// Fail when the CLI can't copy its conversation.
    pub exact: bool,
    /// Ends the copy just before the chat's sent message with this number (from 0) and text.
    pub before: Option<(usize, String)>,
    /// Makes a side chat of it, with this title: none of the messages show there.
    pub side: Option<String>,
}

impl SessionService {
    /// "Fork": a new chat in the same project, account, options and folder
    /// (a shared worktree, like a hand-off), titled "<title> (fork)", with
    /// the stored messages copied so its transcript shows. A Claude chat
    /// with a CLI conversation resumes it with `--fork-session` on the first
    /// send; another CLI that can copy its conversation does so now. Any other
    /// chat starts a fresh conversation: the UI briefs a fork of the whole chat;
    /// a part of it, and a side question, get the history as text.
    pub async fn fork(&self, session_id: Uuid, how: Fork) -> Result<Session, ServiceError> {
        let old = sessions::get(&self.db, session_id)?.ok_or(ServiceError::NotFound(session_id))?;
        let before = match &how.before {
            Some((index, text)) => Some(rewind::find(&self.db, session_id, *index, text)?),
            None => None,
        };
        let side = how.side.is_some();
        let new = sessions::create(
            &self.db,
            sessions::NewSession {
                repos: Vec::new(),
                project_id: old.project_id,
                account_id: old.account_id,
                client: old.client,
                title: how.side.unwrap_or_else(|| format!("{} (fork)", old.title)),
                model: old.model,
                worktree_path: old.worktree_path,
                branch: old.branch,
                base: old.base.clone(),
                link: old.link.clone(),
                nest_parent_id: None,
                effort: old.effort,
                permission_mode: if side {
                    Some(SIDE_MODE.into())
                } else {
                    old.permission_mode
                },
                use_worktree: false,
                host: None,
                parent_session_id: side.then_some(session_id),
            },
        )?;
        let copied: Result<(), ServiceError> = async {
            if !side {
                messages::copy(&self.db, session_id, new.id, before)?;
            }
            // Where the copy starts from, the place it ends, and whether a CLI that can't make
            // it gets the history as text.
            let (from, at, recap) = match before {
                Some(seq) => {
                    let point = rewind::point(&self.db, session_id, seq)?;
                    let from = point.cli_session_id.filter(|_| point.cli_point.is_some());
                    (from, point.cli_point, Some("1".to_string()))
                }
                None => (
                    match old.cli_session_id {
                        Some(cli) => Some(cli),
                        None => sessions::fork_from(&self.db, session_id)?,
                    },
                    // A chat just taken back: its copy starts there too.
                    sessions::local(&self.db, session_id, Local::ForkAt)?,
                    sessions::local(&self.db, session_id, Local::Recap)?,
                ),
            };
            // A side chat has no history of its own: it is told this one's.
            let recap = if side {
                Some(session_id.to_string())
            } else {
                recap
            };
            sessions::set_local(&self.db, new.id, Local::Recap, recap.as_deref())?;
            match (old.client, from) {
                (ClientKind::Claude, Some(cli)) => {
                    sessions::set_fork_from(&self.db, new.id, Some(&cli))?;
                    sessions::set_local(&self.db, new.id, Local::ForkAt, at.as_deref())?;
                }
                (_, Some(cli)) => match self.copy_conversation(&new, cli, at.as_deref()).await {
                    Ok(id) => sessions::set_cli_session_id(&self.db, new.id, Some(&id))?,
                    Err(e) if how.exact => return Err(e),
                    Err(_) => {}
                },
                (_, None) if how.exact => return Err(ServiceError::NoCopy),
                _ => {}
            }
            Ok(())
        }
        .await;
        if let Err(e) = copied {
            let _ = sessions::delete(&self.db, new.id);
            return Err(e);
        }
        sessions::get(&self.db, new.id)?.ok_or(ServiceError::NotFound(new.id))
    }

    /// Has the CLI copy its conversation `from`, for `session`; returns the
    /// copy's id.
    async fn copy_conversation(
        &self,
        session: &Session,
        from: String,
        at: Option<&str>,
    ) -> Result<String, ServiceError> {
        let mut spawned = match self.spawn(session, Some(from), true, at, None).await {
            // It answered, so it runs: it just can't do this.
            Err(ServiceError::Adapter(
                AdapterError::Protocol(_) | AdapterError::Unsupported(_),
            )) => return Err(ServiceError::NoCopy),
            r => r?,
        };
        let mut id = None;
        while let Ok(Some(e)) = tokio::time::timeout(RESUME_CHECK, spawned.events.recv()).await {
            if let AgentEvent::SessionStarted { cli_session_id, .. } = e {
                id = Some(cli_session_id);
                break;
            }
        }
        let _ = spawned.session.shutdown().await;
        id.ok_or(ServiceError::NoCopy)
    }
}
