//! Cloud machines (Phase 4 §6.8.9, experimental): SSH hosts that the user's own scripts make and
//! take away again. A project's repo file names them under `machines:`, each with a `create` and
//! a `destroy` command. `create` prints how to reach the machine by SSH; Nexum knows no cloud and
//! no key to one. Like the other scripts of a repo file, both run only once the user approved
//! their exact text, and `destroy` runs as it was then, whatever the file says later.
//! Inspired by Orca's Cloud VM recipes (https://github.com/stablyai/orca), MIT, Copyright (c) 2026
//! Lovecast Inc.

use super::commands::{Hosts, forget};
use super::{config, hosts};
use crate::commands::{ApiError, AppState, project_dir};
use crate::process::StopSignal;
use crate::projects::hooks::{self, HookPlan, Machine};
use crate::storage::{Db, StorageError, path_text, uuid_from};
use rusqlite::{OptionalExtension, params};
use serde::Serialize;
use std::collections::HashMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, State};
use tokio::sync::watch;
use uuid::Uuid;

/// How long a script may take: some build the machine's image first.
const LIMIT: Duration = Duration::from_secs(60 * 60);

/// Why there is no machine, or still one.
#[derive(Debug, thiserror::Error)]
pub enum MachineError {
    /// A script failed; what it said. Nothing is left running, as far as the scripts know.
    #[error("{0}")]
    Failed(String),
    /// `destroy` failed too, or alone: the machine may still be there.
    #[error("{0}")]
    Left(String),
    /// The address belongs to a host that is in the list already.
    #[error("added already")]
    Exists,
    #[error(transparent)]
    Storage(#[from] StorageError),
}

impl From<MachineError> for ApiError {
    fn from(e: MachineError) -> Self {
        match e {
            MachineError::Failed(said) => Self::new("ssh.machine", said),
            MachineError::Left(said) => Self::new("ssh.machine_left", said),
            MachineError::Exists => Self::new("ssh.exists", "added already"),
            MachineError::Storage(e) => e.into(),
        }
    }
}

/// What ends a machine, kept from when it was made.
struct Made {
    name: String,
    folder: PathBuf,
    destroy: String,
}

/// What a script learns about the machine it is for. The id is the machine's alone.
fn env(id: Uuid, name: &str, folder: &Path, address: &str) -> Vec<(OsString, OsString)> {
    vec![
        ("NEXUM_ROOT_PATH".into(), folder.into()),
        ("NEXUM_MACHINE_ID".into(), id.to_string().into()),
        ("NEXUM_MACHINE_NAME".into(), name.into()),
        ("NEXUM_MACHINE_ADDRESS".into(), address.into()),
    ]
}

/// The address in what `create` printed: its last line, `user@address` with or without a port.
fn address(said: &str) -> Option<String> {
    let last = said.lines().rev().find(|l| !l.trim().is_empty())?;
    // With a user: any last word, like "done", could be a host's name.
    config::typed(last).filter(|a| a.contains('@'))
}

/// Makes a machine and adds it as a host. None when the user stopped it. After a failure
/// `destroy` runs too, so nothing goes on costing money unseen.
/// shortcut: quitting the app meanwhile leaves the machine to the user, until one is noted before
/// its script starts.
pub async fn create(
    db: &Db,
    folder: &Path,
    machine: &Machine,
    stop: StopSignal,
) -> Result<Option<Uuid>, MachineError> {
    let (id, name) = (Uuid::now_v7(), &machine.name);
    let stopped = stop.clone();
    let vars = env(id, name, folder, "");
    let made = hooks::run_output(&machine.create, folder, vars.clone(), LIMIT, Some(stop)).await;
    let made = made.map_err(|e| e.to_string()).and_then(|said| {
        address(&said).ok_or_else(|| format!("no address in the last line:\n{}", said.trim()))
    });
    let why = match made {
        Ok(address) => match add(db, id, &address, folder, machine) {
            Ok(true) => return Ok(Some(id)),
            // `destroy` might take away the one that is in use.
            Ok(false) => return Err(MachineError::Exists),
            Err(e) => e.to_string(),
        },
        Err(why) => why,
    };
    let ended = hooks::run_output(&machine.destroy, folder, vars, LIMIT, None).await;
    match ended {
        Err(e) => Err(MachineError::Left(format!("{why}\n{e}"))),
        Ok(_) if *stopped.borrow() => Ok(None),
        Ok(_) => Err(MachineError::Failed(why)),
    }
}

/// Adds the host of a machine; false when its address is in the list already.
fn add(
    db: &Db,
    id: Uuid,
    address: &str,
    folder: &Path,
    machine: &Machine,
) -> Result<bool, StorageError> {
    let same = |h: &hosts::Host| {
        let rest = h.name.strip_prefix(machine.name.as_str());
        rest.is_some_and(|r| r.is_empty() || r.starts_with(' '))
    };
    let name = match hosts::list(db)?.iter().filter(|h| same(h)).count() {
        0 => machine.name.clone(),
        n => format!("{} {}", machine.name, n + 1),
    };
    if !hosts::add_as(db, id, address, &name)? {
        return Ok(false);
    }
    db.with(|c| {
        c.execute(
            "INSERT INTO ssh_machines (host_id, name, folder, destroy) VALUES (?1, ?2, ?3, ?4)",
            params![
                id.to_string(),
                machine.name,
                path_text(folder)?,
                machine.destroy
            ],
        )
    })?;
    Ok(true)
}

/// Takes a machine away for good, then its host out of the list. One with chats stays.
pub async fn destroy(db: &Db, id: Uuid) -> Result<(), MachineError> {
    let host = hosts::get(db, id)?;
    let (Some(host), Some(made)) = (host, made(db, id)?) else {
        return Ok(());
    };
    hosts::unused(db, id)?;
    let vars = env(id, &made.name, &made.folder, &host.host);
    let ended = hooks::run_output(&made.destroy, &made.folder, vars, LIMIT, None).await;
    ended.map_err(|e| MachineError::Left(e.to_string()))?;
    Ok(hosts::remove(db, id)?)
}

/// How the machine of a host is ended; None when no script made it.
fn made(db: &Db, id: Uuid) -> Result<Option<Made>, StorageError> {
    db.with(|c| {
        c.query_row(
            "SELECT name, folder, destroy FROM ssh_machines WHERE host_id = ?1",
            [id.to_string()],
            |r| {
                Ok(Made {
                    name: r.get(0)?,
                    folder: r.get::<_, String>(1)?.into(),
                    destroy: r.get(2)?,
                })
            },
        )
        .optional()
    })
}

/// The hosts that scripts made, and which machine of the repo file each is.
pub fn names(db: &Db) -> Result<HashMap<Uuid, String>, StorageError> {
    db.with(|c| {
        c.prepare("SELECT host_id, name FROM ssh_machines")?
            .query_map([], |r| Ok((uuid_from(&r.get::<_, String>(0)?)?, r.get(1)?)))?
            .collect()
    })
}

/// A machine a project can have, and what the user has to approve first.
#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MachinePlan {
    pub name: String,
    /// Both commands, as they are shown.
    pub plan: HookPlan,
    pub trusted: bool,
    /// Untrusted, though something of the file was approved before.
    pub changed: bool,
    pub file_name: String,
}

/// The machines being made, and how each is stopped.
#[derive(Default)]
pub struct Making(Mutex<HashMap<(Uuid, String), watch::Sender<bool>>>);

/// The machines the project's repo file names.
#[tauri::command]
pub fn machines_list(
    state: State<'_, AppState>,
    project_id: Uuid,
) -> Result<Vec<MachinePlan>, ApiError> {
    let ready = state.ready()?;
    let settings = hooks::settings(&ready.db, project_id)?;
    // A file that can't be read says so in the project's settings.
    let found = hooks::read_repo_file(&project_dir(ready, project_id)?);
    let Ok(Some((file_name, file))) = found else {
        return Ok(vec![]);
    };
    let plan = |m: Machine| {
        let plan = m.plan();
        let trusted = hooks::trusted(&plan, &settings);
        MachinePlan {
            name: m.name,
            trusted,
            changed: !trusted && !settings.approved.is_empty(),
            file_name: file_name.clone(),
            plan,
        }
    };
    Ok(file.machines.into_iter().map(plan).collect())
}

/// Makes the machine `name` of a project and adds it as a host; None when the user stopped it.
/// `approved_once` is the hash a "Run once" approved; anything else needs trust.
#[tauri::command]
pub async fn machine_create(
    state: State<'_, AppState>,
    making: State<'_, Making>,
    project_id: Uuid,
    name: String,
    approved_once: Option<String>,
) -> Result<Option<Uuid>, ApiError> {
    let ready = state.ready()?;
    let folder = project_dir(ready, project_id)?;
    let settings = hooks::settings(&ready.db, project_id)?;
    let file = hooks::read_repo_file(&folder).ok().flatten();
    let machine = file.and_then(|(_, f)| f.machines.into_iter().find(|m| m.name == name));
    let machine = machine
        .filter(|m| hooks::may_run(&m.plan(), &settings, approved_once.as_deref()))
        .ok_or_else(|| ApiError::new("hooks.untrusted", "the scripts are not approved"))?;
    let (stop, stopped) = watch::channel(false);
    let key = (project_id, name);
    {
        let mut all = making.0.lock().unwrap();
        if all.contains_key(&key) {
            return Ok(None);
        }
        all.insert(key.clone(), stop);
    }
    let made = create(&ready.db, &folder, &machine, stopped).await;
    making.0.lock().unwrap().remove(&key);
    Ok(made?)
}

/// Stops making a machine; its `destroy` takes away what was made.
#[tauri::command]
pub fn machine_stop(making: State<'_, Making>, project_id: Uuid, name: String) {
    if let Some(stop) = making.0.lock().unwrap().get(&(project_id, name)) {
        stop.send_replace(true);
    }
}

/// Runs the `destroy` of a host's machine, then takes the host out of the list.
#[tauri::command]
pub async fn machine_destroy(
    app: AppHandle,
    state: State<'_, AppState>,
    ssh: State<'_, Hosts>,
    id: Uuid,
) -> Result<(), ApiError> {
    destroy(&state.ready()?.db, id).await?;
    forget(&app, &ssh, id).await;
    Ok(())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::storage::test_db;

    /// A machine whose scripts write down what they were told in `log`.
    fn machine(create: &str, destroy: &str) -> Machine {
        let log = "echo \"$NEXUM_MACHINE_ID $NEXUM_MACHINE_ADDRESS\" >> log";
        Machine {
            name: "sandbox".into(),
            create: format!("echo making; {create}"),
            destroy: format!("{log}; {destroy}"),
        }
    }

    /// Makes one that nobody stops.
    async fn make(db: &Db, dir: &Path, m: &Machine) -> Result<Option<Uuid>, MachineError> {
        create(db, dir, m, watch::channel(false).1).await
    }

    #[tokio::test]
    async fn a_machine_is_a_host_until_it_is_destroyed() {
        let ((_d, db), dir) = (test_db(), tempfile::tempdir().unwrap());
        let m = machine("echo 'me@10.0.0.7:2222'; echo", "true");
        let id = make(&db, dir.path(), &m).await.unwrap().unwrap();
        let host = hosts::get(&db, id).unwrap().unwrap();
        assert_eq!(
            (host.host.as_str(), host.name.as_str()),
            ("ssh://me@10.0.0.7:2222", "sandbox")
        );
        assert_eq!(names(&db).unwrap()[&id], "sandbox");
        // The same address again is no other machine, and the one in use stays.
        let again = make(&db, dir.path(), &m).await;
        assert!(matches!(again, Err(MachineError::Exists)));
        assert!(!dir.path().join("log").exists());
        let second = machine("echo me@10.0.0.8", "echo gone wrong; exit 3");
        let second = make(&db, dir.path(), &second).await.unwrap().unwrap();
        assert_eq!(hosts::get(&db, second).unwrap().unwrap().name, "sandbox 2");

        destroy(&db, id).await.unwrap();
        let log = std::fs::read_to_string(dir.path().join("log")).unwrap();
        assert_eq!(log, format!("{id} ssh://me@10.0.0.7:2222\n"));
        assert_eq!(hosts::get(&db, id).unwrap(), None);
        // One that can't be destroyed stays in the list, and says why.
        let left = destroy(&db, second).await;
        assert!(matches!(left, Err(MachineError::Left(why)) if why.contains("gone wrong")));
        assert!(hosts::get(&db, second).unwrap().is_some());
    }

    #[tokio::test]
    async fn a_failed_one_is_taken_away_again() {
        let ((_d, db), dir) = (test_db(), tempfile::tempdir().unwrap());
        for (script, why) in [("echo no credit; exit 1", "no credit"), ("true", "making")] {
            let failed = make(&db, dir.path(), &machine(script, "true")).await;
            assert!(matches!(failed, Err(MachineError::Failed(said)) if said.contains(why)));
        }
        let left = make(&db, dir.path(), &machine("exit 1", "exit 2")).await;
        assert!(matches!(left, Err(MachineError::Left(_))));
        let log = std::fs::read_to_string(dir.path().join("log")).unwrap();
        assert_eq!(log.lines().count(), 3);
        assert!(hosts::list(&db).unwrap().is_empty());
    }

    #[tokio::test]
    async fn one_that_is_stopped_is_taken_away_without_an_error() {
        let ((_d, db), dir) = (test_db(), tempfile::tempdir().unwrap());
        let (stop, stopped) = watch::channel(false);
        let m = machine("sleep 30", "true");
        let making = create(&db, dir.path(), &m, stopped);
        let stopping = async {
            tokio::time::sleep(Duration::from_millis(200)).await;
            stop.send_replace(true);
        };
        let (made, ()) = tokio::join!(making, stopping);
        assert_eq!(made.unwrap(), None);
        assert!(dir.path().join("log").exists());
    }
}
