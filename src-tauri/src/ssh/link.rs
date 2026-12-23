//! The links to the user's hosts (Phase 4 §6.8.2): one per host, over the built-in client or the
//! user's `ssh`, and how each stands.

use super::builtin::Connection;
use super::config::Resolved;
use super::{Output, SshError, Transport, system, transport};
use process_wrap::tokio::ChildWrapper;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncWrite};
use uuid::Uuid;

/// How long a short command on a host may take.
const EXEC_LIMIT: Duration = Duration::from_secs(60);

/// A way to a host that worked.
pub enum Link {
    Builtin(Connection),
    /// Each command is an `ssh` of its own; a drop shows when the helper's line ends (`lost`).
    System(Resolved),
}

impl Link {
    /// Reaches `host` and signs in; `trust` is the fingerprint the user said yes to.
    async fn open(
        host: &Resolved,
        use_system: bool,
        trust: Option<&str>,
    ) -> Result<Self, SshError> {
        match transport(use_system, host) {
            Transport::Builtin => Ok(Self::Builtin(Connection::connect(host, trust).await?)),
            Transport::System => {
                system::check(host, trust).await?;
                Ok(Self::System(host.clone()))
            }
        }
    }

    /// Runs a short command there.
    pub async fn exec(&self, command: &str) -> Result<Output, SshError> {
        match self {
            Self::Builtin(c) => tokio::time::timeout(EXEC_LIMIT, c.exec(command))
                .await
                .map_err(|_| std::io::Error::from(std::io::ErrorKind::TimedOut))?,
            Self::System(h) => {
                system::exec(&h.host, &h.strict_host_key_checking, command, EXEC_LIMIT).await
            }
        }
    }

    /// Starts `command` there and joins its stdin and stdout, for as long as it runs.
    pub async fn line(&self, command: &str) -> Result<Line, SshError> {
        match self {
            Self::Builtin(c) => {
                let (from, to) = tokio::io::split(c.open(command).await?);
                Ok(Line {
                    from: Box::new(from),
                    to: Box::new(to),
                    ssh: None,
                })
            }
            Self::System(h) => {
                let mut ssh = system::open(h, command)?;
                let (from, to) = (ssh.stdout().take(), ssh.stdin().take());
                Ok(Line {
                    from: Box::new(from.expect("piped")),
                    to: Box::new(to.expect("piped")),
                    ssh: Some(ssh),
                })
            }
        }
    }

    /// Resolves once the link is gone.
    async fn closed(&self) {
        match self {
            Self::Builtin(c) => c.closed().await,
            Self::System(_) => std::future::pending().await,
        }
    }

    /// Ends it.
    async fn close(&self) {
        if let Self::Builtin(c) = self {
            let _ = c.close().await;
        }
    }
}

/// The stdin and stdout of a command on a host.
pub struct Line {
    pub from: Box<dyn AsyncRead + Send + Unpin>,
    pub to: Box<dyn AsyncWrite + Send + Unpin>,
    /// The `ssh` that holds it, which ends with it.
    pub ssh: Option<Box<dyn ChildWrapper>>,
}

/// How the link to a host stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum LinkState {
    #[default]
    Off,
    Connecting,
    On,
    /// It dropped by itself.
    Lost,
}

/// A link and how it stands; it is there only while on.
type Standing = (LinkState, Option<Arc<Link>>);

/// Every host's link.
#[derive(Default)]
pub struct Links {
    all: Mutex<HashMap<Uuid, Standing>>,
    changed: tokio::sync::Notify,
}

impl Links {
    /// How the link to `id` stands.
    pub fn state(&self, id: Uuid) -> LinkState {
        self.all
            .lock()
            .unwrap()
            .get(&id)
            .map_or(LinkState::Off, |l| l.0)
    }

    /// The link to `id`, when there is one.
    pub fn get(&self, id: Uuid) -> Option<Arc<Link>> {
        self.all.lock().unwrap().get(&id)?.1.clone()
    }

    /// Resolves at the next change of any link's state.
    pub async fn changed(&self) {
        self.changed.notified().await;
    }

    /// Puts a link where it stands now.
    fn set(&self, id: Uuid, state: LinkState, link: Option<Arc<Link>>) {
        self.all.lock().unwrap().insert(id, (state, link));
        self.changed.notify_one();
    }

    /// Connects to `host`, unless it is connected or about to be.
    pub async fn connect(
        self: &Arc<Self>,
        id: Uuid,
        host: &Resolved,
        use_system: bool,
        trust: Option<&str>,
    ) -> Result<(), SshError> {
        {
            let mut all = self.all.lock().unwrap();
            let now = all.entry(id).or_default();
            if matches!(now.0, LinkState::On | LinkState::Connecting) {
                return Ok(());
            }
            *now = (LinkState::Connecting, None);
        }
        self.changed.notify_one();
        let opened = Link::open(host, use_system, trust).await;
        // Disconnected or removed while it was on its way.
        let wanted = self.state(id) == LinkState::Connecting;
        let link = match opened {
            Ok(link) if wanted => Arc::new(link),
            Ok(link) => {
                link.close().await;
                return Ok(());
            }
            Err(e) => {
                if wanted {
                    self.set(id, LinkState::Off, None);
                }
                return Err(e);
            }
        };
        self.set(id, LinkState::On, Some(link.clone()));
        let links = self.clone();
        tokio::spawn(async move {
            link.closed().await;
            links.lost(id, &link);
        });
        Ok(())
    }

    /// `link` dropped. Nothing changes when `id` has another one by now, or none.
    pub fn lost(&self, id: Uuid, link: &Arc<Link>) {
        if self.get(id).is_some_and(|l| Arc::ptr_eq(&l, link)) {
            self.set(id, LinkState::Lost, None);
        }
    }

    /// Ends the link to `id`, if there is one.
    pub async fn disconnect(&self, id: Uuid) {
        let had = self.all.lock().unwrap().remove(&id);
        self.changed.notify_one();
        if let Some((_, Some(link))) = had {
            link.close().await;
        }
    }
}
