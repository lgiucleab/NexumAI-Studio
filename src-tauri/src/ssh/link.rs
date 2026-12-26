//! The links to the user's hosts (Phase 4 §6.8.2): one per host, over the built-in client or the
//! user's `ssh`, and how each stands.

use super::builtin::Connection;
use super::config::Resolved;
use super::{Output, SshError, Transport, system, transport, wsl};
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
    /// As with `System`, a `wsl.exe` each.
    Wsl(wsl::Distro),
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
            Self::Wsl(d) => d.exec(command, EXEC_LIMIT).await,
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
            Self::System(h) => Ok(Line::of(system::open(h, command)?)),
            Self::Wsl(d) => Ok(Line::of(d.start(command)?)),
        }
    }

    /// Resolves once the link is gone.
    async fn closed(&self) {
        match self {
            Self::Builtin(c) => c.closed().await,
            Self::System(_) | Self::Wsl(_) => std::future::pending().await,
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

impl Line {
    /// The line a program with pipes holds.
    fn of(mut ssh: Box<dyn ChildWrapper>) -> Self {
        let (from, to) = (ssh.stdout().take(), ssh.stdin().take());
        Self {
            from: Box::new(from.expect("piped")),
            to: Box::new(to.expect("piped")),
            ssh: Some(ssh),
        }
    }
}

/// How the link to a host stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum LinkState {
    #[default]
    Off,
    Connecting,
    On,
    /// It dropped by itself, and is tried again until it is back ([`Links::again`]).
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
        self.connect_by(id, Link::open(host, use_system, trust))
            .await
    }

    /// Connects `id` by `opening`, unless it is connected or about to be.
    pub async fn connect_by(
        self: &Arc<Self>,
        id: Uuid,
        opening: impl Future<Output = Result<Link, SshError>>,
    ) -> Result<(), SshError> {
        let before;
        {
            let mut all = self.all.lock().unwrap();
            let now = all.entry(id).or_default();
            if matches!(now.0, LinkState::On | LinkState::Connecting) {
                return Ok(());
            }
            before = now.0;
            *now = (LinkState::Connecting, None);
        }
        self.changed.notify_one();
        let opened = opening.await;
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
                    self.set(id, before, None);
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
            // A random number of ours: the interface finds the computer's name by it.
            let host = (id.as_u128() >> 112) as i64;
            crate::app_log::note("ssh", "lost", Some(host));
            self.set(id, LinkState::Lost, None);
        }
    }

    /// `id` is wanted: from now on it is tried as one that dropped, unless it is connected.
    pub fn expect(&self, id: Uuid) {
        if self.state(id) == LinkState::Off {
            self.set(id, LinkState::Lost, None);
        }
    }

    /// The hosts whose link dropped.
    pub fn dropped(&self) -> Vec<Uuid> {
        let all = self.all.lock().unwrap();
        let lost = all.iter().filter(|(_, l)| l.0 == LinkState::Lost);
        lost.map(|(id, _)| *id).collect()
    }

    /// Calls `attempt` until the dropped link of `id` is back, less and less often. An error when
    /// only the user can help; it counts as not connected then.
    pub async fn again<F: Future<Output = Result<(), SshError>>>(
        &self,
        id: Uuid,
        attempt: impl Fn() -> F,
    ) -> Result<(), SshError> {
        for wait in [0, 1, 2, 5, 10].into_iter().chain(std::iter::repeat(30)) {
            tokio::time::sleep(Duration::from_secs(wait)).await;
            // Back already, or the user let it go.
            if self.state(id) != LinkState::Lost {
                break;
            }
            match attempt().await {
                Ok(()) => break,
                Err(e) if e.needs_user() => {
                    self.set(id, LinkState::Off, None);
                    return Err(e);
                }
                Err(_) => {}
            }
        }
        Ok(())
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    /// Links with one that dropped.
    fn dropped() -> (Links, Uuid) {
        let (links, id) = (Links::default(), Uuid::now_v7());
        links.expect(id);
        assert_eq!(links.dropped(), vec![id]);
        (links, id)
    }

    /// Tries that end as `ends` says, one after another.
    async fn tries(links: &Links, id: Uuid, ends: &[fn() -> Result<(), SshError>]) -> usize {
        let n = AtomicUsize::new(0);
        let attempt = || {
            let i = n.fetch_add(1, Ordering::SeqCst);
            async move { ends[i]() }
        };
        tokio::time::timeout(Duration::from_secs(3600), links.again(id, attempt))
            .await
            .expect("in time")
            .ok();
        n.load(Ordering::SeqCst)
    }

    #[tokio::test(start_paused = true)]
    async fn a_dropped_link_is_tried_until_it_is_back() {
        let (links, id) = dropped();
        let away = || Err(SshError::Unreachable("no route".into()));
        let ends = [away, away, away, away, away, away, || Ok(())];
        assert_eq!(tries(&links, id, &ends).await, 7);
    }

    #[tokio::test(start_paused = true)]
    async fn it_is_given_up_when_only_the_user_can_help() {
        let (links, id) = dropped();
        let changed = || {
            Err(SshError::HostKeyChanged {
                fingerprint: "x".into(),
            })
        };
        assert_eq!(tries(&links, id, &[changed]).await, 1);
        assert_eq!(links.state(id), LinkState::Off);
        // One the user disconnected is left alone.
        let (links, id) = dropped();
        links.disconnect(id).await;
        assert_eq!(tries(&links, id, &[]).await, 0);
    }

    #[tokio::test]
    async fn a_failed_try_leaves_it_as_it_was() {
        let links = Arc::new(Links::default());
        let nobody = Resolved {
            host: "127.0.0.1".into(),
            hostname: "127.0.0.1".into(),
            user: "nobody".into(),
            port: 1,
            identity_files: vec![],
            identity_agent: None,
            host_key_alias: None,
            known_hosts_files: vec![],
            strict_host_key_checking: "yes".into(),
            proxy_command: None,
            proxy_jump: None,
        };
        for (before, id) in [
            (LinkState::Off, Uuid::now_v7()),
            (LinkState::Lost, Uuid::now_v7()),
        ] {
            if before == LinkState::Lost {
                links.expect(id);
            }
            assert!(links.connect(id, &nobody, false, None).await.is_err());
            assert_eq!(links.state(id), before);
        }
    }
}
