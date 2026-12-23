//! What the window calls for SSH hosts (Phase 4 §6.8.2). `ssh://changed` tells it to read the
//! list again.

use super::SshError;
use super::config::{self, Resolved};
use super::hosts::{self, Host};
use super::link::{LinkState, Links};
use crate::commands::{ApiError, AppState, home_dir};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, Once};
use tauri::{AppHandle, Emitter, State};
use uuid::Uuid;

/// The links, and what the list shows beside them.
#[derive(Default)]
pub struct Hosts {
    links: Arc<Links>,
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
        rows.push(HostRow {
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
            .await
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
    ssh.links.disconnect(id).await;
    Ok(())
}
