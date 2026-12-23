//! One run of an automation (Phase 4 §6.7.1): its check, its chat (in a new worktree when asked,
//! set up like any other), then its prompt. The end of the chat's turn ends the run, which
//! `note` hears about.

use super::{Automation, CHECK, CHECK_BROKEN, NO_ACCOUNT, Run, RunStatus};
use crate::events::AgentEvent;
use crate::projects::hooks::{self, HookKind, ScriptError, SetupPolicy};
use crate::sessions::service::{EventSink, ServiceError, SessionService};
use crate::sessions::{NewSession, Session};
use crate::storage::{Db, StorageError};
use crate::{accounts, projects};
use std::path::Path;
use std::time::Duration;
use uuid::Uuid;

/// The longest a check may take.
const CHECK_TIMEOUT: Duration = Duration::from_secs(60);

/// What a run works with.
pub struct Runner<'a> {
    pub svc: &'a SessionService,
    pub db: &'a Db,
    pub data_dir: &'a Path,
    /// Where a chat's events go.
    pub sink: &'a (dyn Fn(Uuid) -> EventSink + Send + Sync),
    /// Told whenever the run changed.
    pub changed: &'a (dyn Fn() + Send + Sync),
}

/// Why a run did not get going.
struct Stopped {
    status: RunStatus,
    reason: String,
    output: Option<String>,
}

impl From<ServiceError> for Stopped {
    fn from(e: ServiceError) -> Self {
        Self {
            status: RunStatus::Failed,
            reason: e.code().into(),
            output: Some(e.to_string()),
        }
    }
}

impl From<StorageError> for Stopped {
    fn from(e: StorageError) -> Self {
        ServiceError::from(e).into()
    }
}

impl Runner<'_> {
    /// Runs `a` as `run`, up to its prompt being sent. What stops it is kept with the run.
    pub async fn run(&self, a: Automation, run: Run) {
        if let Err(s) = self.go(&a, &run).await {
            let _ = super::finish(
                self.db,
                run.id,
                s.status,
                Some(&s.reason),
                s.output.as_deref(),
            );
        }
        (self.changed)();
    }

    async fn go(&self, a: &Automation, run: &Run) -> Result<(), Stopped> {
        let setup = &a.setup;
        let folder = projects::get(self.db, setup.project_id)?
            .and_then(|p| p.path)
            .ok_or(ServiceError::NotFound(setup.project_id))?;
        let account = setup.account_id.map(|id| accounts::get(self.db, id));
        let Some(account) = account.transpose()?.flatten() else {
            return Err(Stopped {
                status: RunStatus::Failed,
                reason: NO_ACCOUNT.into(),
                output: None,
            });
        };
        if let Some(command) = &setup.precheck {
            check(command, &folder).await?;
        }
        let new = NewSession {
            project_id: setup.project_id,
            account_id: account.id,
            client: account.client,
            title: setup.name.clone(),
            model: None,
            worktree_path: None,
            branch: None,
            base: None,
            repos: Vec::new(),
            link: None,
            nest_parent_id: None,
            effort: None,
            permission_mode: setup.permission_mode.clone(),
            use_worktree: setup.worktree,
            parent_session_id: None,
        };
        let chat = self.svc.create(new, self.data_dir).await?;
        super::set_session(self.db, run.id, chat.id)?;
        (self.changed)();
        if setup.worktree
            && let Err(e) = self.set_up(&chat).await
        {
            // The agent may do without, and sees what is missing better than Nexum does.
            super::set_output(self.db, run.id, &e)?;
        }
        self.svc
            .send(chat.id, &setup.prompt, (self.sink)(chat.id))
            .await?;
        Ok(())
    }

    /// Runs the project's setup script in a new worktree, when it may run without asking.
    async fn set_up(&self, chat: &Session) -> Result<(), String> {
        let plan = crate::hooks_commands::run_plan(self.db, chat.id, HookKind::Setup).await;
        let Some((plan, work, root)) = plan.map_err(|e| e.message)? else {
            return Ok(());
        };
        if !plan.trusted || plan.policy != SetupPolicy::Run {
            return Ok(());
        }
        let env = hooks::env_vars(&root, &work);
        hooks::run_hidden(&plan.plan.script, &work, env, hooks::HIDDEN_TIMEOUT)
            .await
            .map_err(|e| e.to_string())
    }
}

/// Runs the check in the project's folder: anything but a good end stops the run.
async fn check(command: &str, folder: &Path) -> Result<(), Stopped> {
    let skipped = |reason: &str, output: String| Stopped {
        status: RunStatus::Skipped,
        reason: reason.into(),
        output: Some(output).filter(|o| !o.trim().is_empty()),
    };
    match hooks::run_hidden(command, folder, Vec::new(), CHECK_TIMEOUT).await {
        Ok(()) => Ok(()),
        Err(ScriptError::Exit(_, output)) => Err(skipped(CHECK, output)),
        Err(e) => Err(skipped(CHECK_BROKEN, e.to_string())),
    }
}

/// Hears one event of `chat`: the end of its turn ends its run. Returns whether a run changed.
pub fn note(db: &Db, chat: Uuid, event: &AgentEvent) -> Result<bool, StorageError> {
    let reason = match event {
        AgentEvent::Idle => None,
        AgentEvent::TurnEnd { is_error, .. } => is_error.then_some(super::AGENT),
        AgentEvent::Limit { .. } => Some(super::LIMIT),
        AgentEvent::Exited { .. } => Some(super::AGENT),
        _ => return Ok(false),
    };
    super::turn_ended(db, chat, reason)
}
