//! What ends a chat's conversation with its CLI and begins another: "/clear", which leaves the old
//! one out, and going on in another project or with another agent, which tell it as text.

use super::service::{ServiceError, SessionService, history_fits};
use super::{Local, Session, messages, rewind};
use crate::events::AgentEvent;
use crate::sessions;
use crate::storage::{Db, StorageError};
use crate::tasks::TaskKind;
use crate::{accounts, projects, teams};
use rusqlite::params;
use uuid::Uuid;

/// Sums a long chat up for the agent that goes on with it.
const SUMMARY_PROMPT: &str = "The conversation on stdin goes on with you as its agent. Summarize it so that the work can continue: the goal, what was done, decisions, open problems and the next step. Name files and commands exactly. Reply with the summary only.";

/// Removes what a rewind would need of the CLI's old conversation. `files`: also of the files,
/// which were another folder's.
fn drop_points(db: &Db, id: Uuid, files: bool) -> Result<(), StorageError> {
    let sql = if files {
        "DELETE FROM rewind_points WHERE session_id = ?1"
    } else {
        "UPDATE rewind_points SET cli_session_id = NULL, cli_point = NULL WHERE session_id = ?1"
    };
    db.with(|c| c.execute(sql, params![id.to_string()]))?;
    Ok(())
}

impl SessionService {
    /// Has the chat's next message start a new conversation, which hears what `recap` says
    /// ([`Local::Recap`]).
    pub(super) fn forget(&self, id: Uuid, recap: Option<&str>) -> Result<(), StorageError> {
        // Undo of a rewind would bring the old conversation back.
        self.rewound.lock().unwrap().remove(&id);
        sessions::set_cli_session_id(&self.db, id, None)?;
        sessions::set_fork_from(&self.db, id, None)?;
        sessions::set_local(&self.db, id, Local::ForkAt, None)?;
        sessions::set_local(&self.db, id, Local::CliPoint, None)?;
        sessions::set_local(&self.db, id, Local::Recap, recap)
    }

    /// The chat, when a new conversation can begin in it: this device's, in no team, not at work
    /// and not open as a terminal.
    fn restartable(&self, id: Uuid) -> Result<Session, ServiceError> {
        let session = sessions::get(&self.db, id)?
            .filter(|s| s.origin_device.is_none())
            .ok_or(ServiceError::NotFound(id))?;
        if self.in_cli.lock().unwrap().contains_key(&id) {
            return Err(ServiceError::InCliView(id));
        }
        if self.is_working(id) {
            return Err(ServiceError::Busy(id));
        }
        if teams::of_session(&self.db, id)?.is_some() || teams::crew::place(&self.db, id)?.is_some()
        {
            return Err(ServiceError::InTeam);
        }
        Ok(session)
    }

    /// Stores what happened in the chat, and shows it.
    fn note(&self, id: Uuid, e: &AgentEvent) -> Result<(), StorageError> {
        messages::append(&self.db, id, "system", e)?;
        self.tell(id, e);
        Ok(())
    }

    /// "/clear": the agent forgets the chat, whose messages stay on screen.
    pub async fn clear(&self, id: Uuid) -> Result<(), ServiceError> {
        self.restartable(id)?;
        self.stop_fully(id).await?;
        self.forget(id, None)?;
        self.note(id, &AgentEvent::Cleared)?;
        Ok(())
    }

    /// Moves the chat and its side chats to another project, which the next message goes on in.
    /// No file moves.
    pub async fn move_to(&self, id: Uuid, project_id: Uuid) -> Result<(), ServiceError> {
        let session = self.restartable(id)?;
        // One on a host is in a folder there.
        let host = accounts::get(&self.db, session.account_id)?.and_then(|a| a.host());
        if session.worktree_path.is_some() || host.is_some() {
            return Err(ServiceError::OwnCopy);
        }
        if session.project_id == project_id {
            return Ok(());
        }
        // There has to be a folder to go on in.
        self.repo(project_id, None)?;
        let name = |id| -> Result<String, ServiceError> {
            Ok(projects::get(&self.db, id)?.map_or_else(String::new, |p| p.name))
        };
        let e = AgentEvent::Moved {
            from: name(session.project_id)?,
            to: name(project_id)?,
        };
        let sides = sessions::side_chats(&self.db, id)?;
        for side in &sides {
            self.restartable(*side)?;
        }
        for each in sides.iter().chain([&id]) {
            self.stop_fully(*each).await?;
            // One not asked yet still has to hear the main chat.
            let recap = sessions::local(&self.db, *each, Local::Recap)?;
            self.forget(*each, Some(recap.as_deref().unwrap_or("1")))?;
            drop_points(&self.db, *each, true)?;
        }
        sessions::move_to(&self.db, id, project_id)?;
        self.note(id, &e)?;
        Ok(())
    }

    /// Goes on with another agent in the same chat: it reads the chat as text, or a summary it
    /// writes when that is too long.
    pub async fn switch_client(
        &self,
        id: Uuid,
        account_id: Uuid,
        model: Option<String>,
    ) -> Result<(), ServiceError> {
        let session = self.restartable(id)?;
        let get = |id| accounts::get(&self.db, id)?.ok_or(ServiceError::NotFound(id));
        let (old, new) = (get(session.account_id)?, get(account_id)?);
        if new.host() != old.host() {
            return Err(StorageError::Refused("ssh.account").into());
        }
        self.stop_fully(id).await?;
        let recap = if history_fits(&messages::list(&self.db, id)?) {
            "1".to_string()
        } else {
            let how = (TaskKind::HandOff, SUMMARY_PROMPT, rewind::SUMMARY_PREFIX);
            let text = self.summarize(id, account_id, how).await?;
            // Something may have been said while it was written.
            self.restartable(id)?;
            text
        };
        self.forget(id, Some(&recap))?;
        drop_points(&self.db, id, false)?;
        sessions::set_client(&self.db, id, &new, model)?;
        let e = AgentEvent::AccountSwitched {
            account: new.name,
            left: None,
        };
        self.note(id, &e)?;
        Ok(())
    }
}
