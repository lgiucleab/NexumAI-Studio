//! What the window calls for SSH hosts (Phase 4 §6.8.2). `ssh://changed` tells it to read the
//! list again.

use super::SshError;
use super::config::{self, Resolved};
use super::helper::Helper;
use super::hosts::{self, Host};
use super::install;
use super::link::{LinkState, Links};
use crate::commands::{ApiError, AppState, home_dir};
use serde::Serialize;
use std::collections::HashMap;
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
#[derive(Default)]
struct Served {
    helper: Arc<Helper>,
    /// None while not connected.
    state: Option<HelperState>,
    line: Option<JoinHandle<()>>,
}

impl Served {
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
                .or_default()
                .helper
                .clone();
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
            let s = all.entry(id).or_default();
            s.hang_up();
            (s.state, s.line) = (Some(state), line);
        }
        changed(app);
        Ok(())
    }

    /// Lets go of the helper of `id`; what it runs goes on.
    fn hang_up(&self, id: Uuid) {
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
        if state != Some(HelperState::On) {
            return (state, 0);
        }
        let all = tokio::time::timeout(LIST_LIMIT, helper.list()).await;
        let all = all.ok().and_then(Result::ok).unwrap_or_default();
        (state, all.iter().filter(|p| p.running).count() as u32)
    }

    /// Tells the window of every change of a link, from the first look at the list on.
    fn follow(&self, app: &AppHandle) {
        self.told.call_once(|| {
            let (links, app) = (self.links.clone(), app.clone());
            tauri::async_runtime::spawn(async move {
                loop {
                    links.changed().await;
                    changed(&app);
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
    let mut rows = vec![];
    for host in hosts::list(&state.ready()?.db)? {
        let at = ssh.resolve(&host.host, false).await.ok();
        let (helper, running) = ssh.helper(host.id).await;
        rows.push(HostRow {
            helper,
            running,
            address: at.as_ref().map(|r| format!("{}@{}", r.user, r.hostname)),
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

/// Adds a host: a name from the config, or an address as typed.
#[tauri::command]
pub async fn ssh_add(
    app: AppHandle,
    state: State<'_, AppState>,
    host: String,
    name: String,
) -> Result<Uuid, ApiError> {
    let to = config::typed(&host).ok_or_else(|| ApiError::new("ssh.address", "not an address"))?;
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
    ssh.hang_up(id);
    ssh.served.lock().unwrap().remove(&id);
    ssh.links.disconnect(id).await;
    ssh.errors.lock().unwrap().remove(&id);
    changed(&app);
    Ok(())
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
    let connected = async {
        let to = ssh.resolve(&host.host, true).await?;
        ssh.links
            .connect(id, &to, use_system, trust.as_deref())
            .await?;
        ssh.settle(&app, id).await
    };
    match connected.await {
        Ok(()) => {
            hosts::set_in_use(db, id, ssh.links.state(id) == LinkState::On)?;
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
