//! What the window calls for SSH hosts (Phase 4 §6.8.2). `ssh://changed` tells it to read the
//! list again.

use super::SshError;
use super::config::{self, Resolved};
use super::helper::Helper;
use super::hosts::{self, Host};
use super::install;
use super::link::{LinkState, Links};
use super::machines;
use super::place;
use super::ports::{self, HostPort, Saved};
use super::wsl::{self, Distro, WslDistro};
use crate::accounts::claude::AccountStatus;
use crate::accounts::login::auth_status;
use crate::accounts::{self, Account};
use crate::adapters::discovery::cli_of;
use crate::adapters::{AdapterError, ClientKind, agents};
use crate::commands::{ApiError, AppState, home_dir};
use crate::git::{self, GitError};
use crate::process::{RunError, output_within};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, Once};
use std::time::Duration;
use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Emitter, Manager, State};
use uuid::Uuid;

/// How the helper on a connected host stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum HelperState {
    Missing,
    /// Of another version of the app.
    Old,
    On,
}

/// The helper of one host. `helper` stays while the app runs: it goes on over the next line.
struct Served {
    helper: Arc<Helper>,
    /// None while not connected.
    state: Option<HelperState>,
    line: Option<JoinHandle<()>>,
}

impl Served {
    /// The helper of `id`, not joined yet.
    fn new(id: Uuid) -> Self {
        Self {
            helper: Arc::new(Helper::of(id)),
            state: None,
            line: None,
        }
    }

    /// Lets go of the line, on purpose.
    fn hang_up(&mut self) {
        self.state = None;
        if let Some(line) = self.line.take() {
            line.abort();
        }
    }
}

/// How long a busy host may take to say what runs there.
const LIST_LIMIT: Duration = Duration::from_secs(3);

/// The links, and what the list shows beside them.
#[derive(Default)]
pub struct Hosts {
    links: Arc<Links>,
    served: Mutex<HashMap<Uuid, Served>>,
    /// Where each host leads by the user's SSH config, read once and again when connecting.
    seen: Mutex<HashMap<String, Resolved>>,
    /// Why a host could not be reached the last time.
    errors: Mutex<HashMap<Uuid, ApiError>>,
    told: Once,
    /// The hosts' ports that are open here, by the port there.
    open: Mutex<HashMap<(Uuid, u16), ports::Open>>,
    /// The hosts being tried again after a drop.
    trying: Mutex<HashSet<Uuid>>,
    /// "Use system SSH", as the window last said it.
    use_system: AtomicBool,
}

/// A host as the window shows it.
#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HostRow {
    pub host: Host,
    /// `user@address`; None when the SSH config can't be read for it.
    pub address: Option<String>,
    /// The host it goes through.
    pub through: Option<String>,
    pub state: LinkState,
    /// None while not connected, or not known yet.
    pub helper: Option<HelperState>,
    /// How many programs run there.
    pub running: u32,
    /// The cloud machine of a repo file it is, when a script made it.
    pub machine: Option<String>,
    pub error: Option<ApiError>,
}

impl From<SshError> for ApiError {
    fn from(e: SshError) -> Self {
        Self::new(e.code(), e)
    }
}

/// Tells the window to read the hosts again.
fn changed(app: &AppHandle) {
    let _ = app.emit("ssh://changed", ());
}

impl Hosts {
    /// Where `host` leads: from memory, or from the config when `fresh` or not seen yet.
    async fn resolve(&self, host: &str, fresh: bool) -> Result<Resolved, SshError> {
        let known = self.seen.lock().unwrap().get(host).cloned();
        if let Some(r) = known.filter(|_| !fresh) {
            return Ok(r);
        }
        let r = config::resolve(host).await?;
        self.seen.lock().unwrap().insert(host.into(), r.clone());
        Ok(r)
    }

    /// Connects to `host` and joins its helper. `asked`: by the user, just now.
    async fn reach(
        &self,
        app: &AppHandle,
        id: Uuid,
        host: &str,
        trust: Option<&str>,
        asked: bool,
    ) -> Result<(), SshError> {
        let dropped = self.links.state(id) == LinkState::Lost;
        if let Some(name) = wsl::name_of(host) {
            let opening = Distro::here(name).open(asked);
            self.links.connect_by(id, opening).await?;
        } else {
            let to = self.resolve(host, true).await?;
            let use_system = self.use_system.load(Ordering::Relaxed);
            self.links.connect(id, &to, use_system, trust).await?;
        }
        let settled = self.settle(app, id).await;
        if settled.is_err()
            && dropped
            && let Some(link) = self.links.get(id)
        {
            // Without its helper it is not back: it goes on being tried.
            self.links.lost(id, &link);
        }
        settled
    }

    /// Tries a host whose link dropped until it is back; what runs there goes on meanwhile.
    fn try_again(&self, app: &AppHandle, id: Uuid) {
        if !self.trying.lock().unwrap().insert(id) {
            return;
        }
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let ssh = app.state::<Hosts>();
            let state = app.state::<AppState>();
            let host = state.ready().ok().and_then(|r| hosts::get(&r.db, id).ok());
            let host = host.flatten();
            let known = host.is_some();
            if let Some(host) = host {
                let attempt = || ssh.reach(&app, id, &host.host, None, false);
                let links = ssh.links.clone();
                if let Err(e) = links.again(id, attempt).await {
                    ssh.errors.lock().unwrap().insert(id, e.into());
                    changed(&app);
                }
            }
            ssh.trying.lock().unwrap().remove(&id);
            // Dropped again before this one was done: nobody else looks at it.
            if known && ssh.links.state(id) == LinkState::Lost {
                ssh.try_again(&app, id);
            }
        });
    }

    /// Finds the helper on a host that was just connected, and joins it.
    async fn settle(&self, app: &AppHandle, id: Uuid) -> Result<(), SshError> {
        let Some(link) = self.links.get(id) else {
            return Ok(());
        };
        let state = match install::version(&link).await? {
            None => HelperState::Missing,
            Some(v) if v != nexum_helper::proto::VERSION => HelperState::Old,
            Some(_) => HelperState::On,
        };
        let mut line = None;
        if state == HelperState::On {
            let helper = self
                .served
                .lock()
                .unwrap()
                .entry(id)
                .or_insert_with(|| Served::new(id))
                .helper
                .clone();
            place::serve(id, helper.clone());
            let run = helper
                .join(link.line(&install::connect_command()).await?)
                .await?;
            let app = app.clone();
            line = Some(tauri::async_runtime::spawn(async move {
                run.await;
                let ssh = app.state::<Hosts>();
                if let Some(s) = ssh.served.lock().unwrap().get_mut(&id) {
                    s.state = None;
                }
                // Without its line the link is of no use, whichever of the two broke.
                ssh.links.lost(id, &link);
            }));
        }
        {
            let mut all = self.served.lock().unwrap();
            let s = all.entry(id).or_insert_with(|| Served::new(id));
            s.hang_up();
            (s.state, s.line) = (Some(state), line);
        }
        if state == HelperState::On {
            let saved = match app.state::<AppState>().ready() {
                Ok(ready) => ports::saved(&ready.db, id).unwrap_or_default(),
                Err(_) => vec![],
            };
            for port in saved {
                // One whose number is taken here now shows as not open.
                let _ = self.forward(id, port).await;
            }
        }
        changed(app);
        Ok(())
    }

    /// Opens a port of `id` here, unless it is, and says where.
    async fn forward(&self, id: Uuid, port: Saved) -> std::io::Result<u16> {
        let key = (id, port.there);
        if let Some(open) = self.open.lock().unwrap().get(&key)
            && port.here.is_none_or(|here| here == open.here)
        {
            return Ok(open.here);
        }
        let open = ports::open(id, port.there, port.here).await?;
        let here = open.here;
        self.open.lock().unwrap().insert(key, open);
        Ok(here)
    }

    /// Lets go of the helper of `id`; what it runs goes on. Its ports are closed here.
    fn hang_up(&self, id: Uuid) {
        self.open.lock().unwrap().retain(|(host, _), _| *host != id);
        if let Some(s) = self.served.lock().unwrap().get_mut(&id) {
            s.hang_up();
        }
    }

    /// How the helper of `id` stands, and how many programs it runs.
    async fn helper(&self, id: Uuid) -> (Option<HelperState>, u32) {
        let (state, helper) = match self.served.lock().unwrap().get(&id) {
            Some(s) => (s.state, s.helper.clone()),
            None => return (None, 0),
        };
        if state == Some(HelperState::Old)
            && let Some(link) = self.links.get(id)
        {
            let count = tokio::time::timeout(LIST_LIMIT, install::old_running(&link)).await;
            return (state, count.unwrap_or(1));
        }
        if state != Some(HelperState::On) {
            return (state, 0);
        }
        let all = tokio::time::timeout(LIST_LIMIT, helper.list()).await;
        let all = all.ok().and_then(Result::ok).unwrap_or_default();
        (state, all.iter().filter(|p| p.running).count() as u32)
    }

    /// Tells the window of every change of a link, and brings back those that dropped, from the
    /// first look at the list on.
    fn follow(&self, app: &AppHandle) {
        self.told.call_once(|| {
            let (links, app) = (self.links.clone(), app.clone());
            tauri::async_runtime::spawn(async move {
                loop {
                    links.changed().await;
                    changed(&app);
                    for id in links.dropped() {
                        app.state::<Hosts>().try_again(&app, id);
                    }
                }
            });
        });
    }
}

/// Every host, and how its link stands.
#[tauri::command]
pub async fn ssh_hosts(
    app: AppHandle,
    state: State<'_, AppState>,
    ssh: State<'_, Hosts>,
) -> Result<Vec<HostRow>, ApiError> {
    ssh.follow(&app);
    let mut made = machines::names(&state.ready()?.db)?;
    let mut rows = vec![];
    for host in hosts::list(&state.ready()?.db)? {
        let distro = wsl::name_of(&host.host).map(|name| format!("WSL · {name}"));
        let at = match distro {
            Some(_) => None,
            None => ssh.resolve(&host.host, false).await.ok(),
        };
        let (helper, running) = ssh.helper(host.id).await;
        rows.push(HostRow {
            helper,
            running,
            machine: made.remove(&host.id),
            address: distro.or(at.as_ref().map(|r| format!("{}@{}", r.user, r.hostname))),
            through: at.and_then(|r| r.proxy_jump),
            state: ssh.links.state(host.id),
            error: ssh.errors.lock().unwrap().get(&host.id).cloned(),
            host,
        });
    }
    Ok(rows)
}

/// The hosts the user's SSH config names.
#[tauri::command]
pub async fn ssh_config_hosts() -> Vec<String> {
    config::names(&home_dir())
}

/// The Linux distributions of this computer (WSL), running or not.
#[tauri::command]
pub async fn ssh_wsl() -> Vec<WslDistro> {
    wsl::list().await
}

/// Adds a host: a name from the config, an address as typed, or a distribution of `ssh_wsl`.
#[tauri::command]
pub async fn ssh_add(
    app: AppHandle,
    state: State<'_, AppState>,
    host: String,
    name: String,
) -> Result<Uuid, ApiError> {
    let distro = wsl::name_of(&host).is_some() && wsl::list().await.iter().any(|d| d.host == host);
    let to = match distro {
        true => Some(host.clone()),
        false => config::typed(&host),
    };
    let to = to.ok_or_else(|| ApiError::new("ssh.address", "not an address"))?;
    let name = match name.trim() {
        "" => host.trim(),
        name => name,
    };
    let id = hosts::add(&state.ready()?.db, &to, name)?
        .ok_or_else(|| ApiError::new("ssh.exists", "added already"))?;
    changed(&app);
    Ok(id)
}

/// Gives a host another name; an empty one changes nothing.
#[tauri::command]
pub async fn ssh_rename(
    app: AppHandle,
    state: State<'_, AppState>,
    id: Uuid,
    name: String,
) -> Result<(), ApiError> {
    if !name.trim().is_empty() {
        hosts::rename(&state.ready()?.db, id, name.trim())?;
        changed(&app);
    }
    Ok(())
}

/// Disconnects a host and takes it out of the list.
#[tauri::command]
pub async fn ssh_remove(
    app: AppHandle,
    state: State<'_, AppState>,
    ssh: State<'_, Hosts>,
    id: Uuid,
) -> Result<(), ApiError> {
    hosts::remove(&state.ready()?.db, id)?;
    forget(&app, &ssh, id).await;
    Ok(())
}

/// Lets go of a host that is not in the list any more.
pub(super) async fn forget(app: &AppHandle, ssh: &Hosts, id: Uuid) {
    ssh.hang_up(id);
    place::forget(id);
    ssh.served.lock().unwrap().remove(&id);
    ssh.links.disconnect(id).await;
    ssh.errors.lock().unwrap().remove(&id);
    changed(app);
}

/// Connects to a host. Gives back the fingerprint of one that is new here, which the user has
/// to say yes to: that yes comes back as `trust`.
#[tauri::command]
pub async fn ssh_connect(
    app: AppHandle,
    state: State<'_, AppState>,
    ssh: State<'_, Hosts>,
    id: Uuid,
    use_system: bool,
    trust: Option<String>,
) -> Result<Option<String>, ApiError> {
    let db = &state.ready()?.db;
    let Some(host) = hosts::get(db, id)? else {
        return Ok(None);
    };
    ssh.errors.lock().unwrap().remove(&id);
    ssh.use_system.store(use_system, Ordering::Relaxed);
    let reached = ssh.reach(&app, id, &host.host, trust.as_deref(), true);
    match reached.await {
        Ok(()) => {
            // Not on yet when another try is on its way already.
            if ssh.links.state(id) == LinkState::On {
                hosts::set_in_use(db, id, true)?;
            }
            Ok(None)
        }
        // Asked once: after a yes it is the config that refuses, or the host shows another key.
        Err(SshError::UnknownHost { fingerprint }) if trust.is_none() => Ok(Some(fingerprint)),
        Err(e) => {
            let e = ApiError::from(e);
            ssh.errors.lock().unwrap().insert(id, e.clone());
            changed(&app);
            Err(e)
        }
    }
}

/// Connects the hosts that were in use when the app closed, now or when they can be reached. None
/// of them asks anything: one that needs the user says so in its row.
#[tauri::command]
pub async fn ssh_reconnect(
    app: AppHandle,
    state: State<'_, AppState>,
    ssh: State<'_, Hosts>,
    use_system: bool,
) -> Result<(), ApiError> {
    ssh.use_system.store(use_system, Ordering::Relaxed);
    ssh.follow(&app);
    for host in hosts::list(&state.ready()?.db)? {
        if host.in_use {
            ssh.links.expect(host.id);
        }
    }
    Ok(())
}

/// Ends the link to a host; it is not connected again by itself.
#[tauri::command]
pub async fn ssh_disconnect(
    state: State<'_, AppState>,
    ssh: State<'_, Hosts>,
    id: Uuid,
) -> Result<(), ApiError> {
    hosts::set_in_use(&state.ready()?.db, id, false)?;
    ssh.hang_up(id);
    ssh.links.disconnect(id).await;
    Ok(())
}

/// The ports of a connected host: those its user's programs listen on, and those open here.
#[tauri::command]
pub async fn ssh_ports(
    state: State<'_, AppState>,
    ssh: State<'_, Hosts>,
    id: Uuid,
) -> Result<Vec<HostPort>, ApiError> {
    let mut all: BTreeMap<u16, Option<String>> = BTreeMap::new();
    for saved in ports::saved(&state.ready()?.db, id)? {
        all.insert(saved.there, None);
    }
    for port in ports::there(id).await? {
        all.insert(port.port, port.name);
    }
    let open = ssh.open.lock().unwrap();
    let row = |(there, program)| HostPort {
        there,
        program,
        here: open.get(&(id, there)).map(|o| o.here),
    };
    Ok(all.into_iter().map(row).collect())
}

/// Opens a port of a host on this computer, as `here` or under a number that is free, now and
/// whenever the host is connected. Says which it is.
#[tauri::command]
pub async fn ssh_forward(
    state: State<'_, AppState>,
    ssh: State<'_, Hosts>,
    id: Uuid,
    there: u16,
    here: Option<u16>,
) -> Result<u16, ApiError> {
    if there == 0 || here == Some(0) {
        return Err(ApiError::new("ssh.port", "no port 0"));
    }
    let port = Saved { there, here };
    let here = ssh.forward(id, port).await;
    let here = here.map_err(|e| ApiError::new("ssh.port", e))?;
    ports::save(&state.ready()?.db, id, port)?;
    Ok(here)
}

/// Closes a port of a host on this computer, for good.
#[tauri::command]
pub async fn ssh_unforward(
    state: State<'_, AppState>,
    ssh: State<'_, Hosts>,
    id: Uuid,
    there: u16,
) -> Result<(), ApiError> {
    ports::unsave(&state.ready()?.db, id, there)?;
    ssh.open.lock().unwrap().remove(&(id, there));
    Ok(())
}

/// Puts the helper on a connected host, in place of an older one, which ends with all it runs.
#[tauri::command]
pub async fn ssh_install(
    app: AppHandle,
    state: State<'_, AppState>,
    ssh: State<'_, Hosts>,
    id: Uuid,
) -> Result<(), ApiError> {
    let folder = state.ready()?.data_dir.join("helpers");
    let link = ssh.links.get(id).ok_or_else(not_connected)?;
    // The key the app checks its own updates with.
    let updater = app.config().plugins.0.get("updater");
    let key = updater
        .and_then(|u| u["pubkey"].as_str())
        .unwrap_or_default();
    let system = install::system(&link).await?;
    let release = app.package_info().version.to_string();
    let bytes = install::build_for(&system, &folder, &release, key).await?;
    ssh.hang_up(id);
    install::send(&link, &bytes).await?;
    Ok(ssh.settle(&app, id).await?)
}

/// Ends the helper on a connected host and all it runs, and deletes its folder there.
#[tauri::command]
pub async fn ssh_uninstall(
    app: AppHandle,
    ssh: State<'_, Hosts>,
    id: Uuid,
) -> Result<(), ApiError> {
    let link = ssh.links.get(id).ok_or_else(not_connected)?;
    ssh.hang_up(id);
    install::remove(&link).await?;
    Ok(ssh.settle(&app, id).await?)
}

/// The host has to be connected for this.
fn not_connected() -> SshError {
    SshError::Unreachable("not connected".into())
}

/// A CLI on a host, and the sign-in it has there.
#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HostAccount {
    pub account: Account,
    /// None: the CLI cannot tell.
    pub status: Option<AccountStatus>,
}

/// The agents installed on a connected host. Each CLI is asked for its sign-in there.
#[tauri::command]
pub async fn ssh_accounts(
    state: State<'_, AppState>,
    id: Uuid,
) -> Result<Vec<HostAccount>, ApiError> {
    let db = &state.ready()?.db;
    let host = hosts::get(db, id)?.ok_or_else(not_connected)?;
    let found = agents_on(id).await?;
    let found = found.into_iter().filter(|c| crate::policy::allows(*c));
    let asked = found.map(|client| {
        let account = accounts::on_host(db, id, client, &host.name);
        async move {
            let account = account?;
            let who = account.to_ref();
            let cli = cli_of(&who, None)?;
            // One that fails to say is unknown, and must not hide the others.
            let status = auth_status(&cli, &who, &[]).await.ok().flatten();
            Ok(HostAccount { account, status })
        }
    });
    futures_util::future::join_all(asked)
        .await
        .into_iter()
        .collect()
}

/// Which agents a host has.
pub async fn agents_on(host: Uuid) -> Result<Vec<ClientKind>, AdapterError> {
    const LOOK: &str = "for p; do command -v \"$p\" >/dev/null 2>&1 && echo \"$p\"; done; exit 0";
    let mut cmd = tokio::process::Command::new("sh");
    cmd.args(["-c", LOOK, "sh"])
        .args(agents::AGENTS.iter().map(|a| a.binary))
        .current_dir(place::root(host));
    let out = output_within(cmd, None, LOOK_LIMIT).await;
    let out = out.map_err(|e| match e {
        RunError::Spawn(e) => AdapterError::spawn(e),
        RunError::Io(e) => AdapterError::Io(e),
        RunError::Timeout => AdapterError::Protocol("the host took too long".into()),
    })?;
    let out = String::from_utf8_lossy(&out.stdout);
    let has = |a: &&agents::AgentSpec| out.lines().any(|l| l == a.binary);
    Ok(agents::AGENTS
        .iter()
        .filter(has)
        .map(|a| a.client)
        .collect())
}

/// How long looking for the agents of a host may take.
const LOOK_LIMIT: Duration = Duration::from_secs(20);

/// The sign-ins on hosts that are known, without asking any host.
#[tauri::command]
pub async fn ssh_known_accounts(state: State<'_, AppState>) -> Result<Vec<Account>, ApiError> {
    Ok(accounts::on_hosts(&state.ready()?.db)?)
}

/// The folder of a project on a host, once the user said it.
#[tauri::command]
pub async fn ssh_folder(
    state: State<'_, AppState>,
    id: Uuid,
    project_id: Uuid,
) -> Result<Option<String>, ApiError> {
    Ok(hosts::folder(&state.ready()?.db, id, project_id)?)
}

/// Remembers the folder of a project on a connected host: one in a git repository there. A path
/// from `~` or without a `/` in front is one in the home folder. Gives it back in full.
#[tauri::command]
pub async fn ssh_set_folder(
    state: State<'_, AppState>,
    id: Uuid,
    project_id: Uuid,
    folder: String,
) -> Result<String, ApiError> {
    let home = place::helper(id).map_err(|_| not_connected())?.home();
    let there = folder_there(&home, &folder);
    match git::review::top(&place::at(id, &there)).await {
        Ok(_) => {}
        Err(e @ (GitError::HostAway | GitError::Missing)) => return Err(e.into()),
        Err(e) => return Err(ApiError::new("ssh.folder", e)),
    }
    hosts::set_folder(&state.ready()?.db, id, project_id, &there)?;
    Ok(there)
}

/// The absolute path of a folder as typed.
fn folder_there(home: &str, typed: &str) -> String {
    let typed = typed.trim();
    let inner = typed.strip_prefix('~').unwrap_or(typed);
    let full = if typed.starts_with('/') {
        typed.to_owned()
    } else {
        format!("{home}/{}", inner.trim_start_matches('/'))
    };
    match full.trim_end_matches('/') {
        "" => "/".into(),
        full => full.into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_is_taken_as_typed() {
        for (typed, full) in [
            ("~/code/app/", "/home/me/code/app"),
            ("code/app", "/home/me/code/app"),
            (" /srv/app ", "/srv/app"),
            ("~", "/home/me"),
            ("/", "/"),
        ] {
            assert_eq!(folder_there("/home/me", typed), full);
        }
    }
}
