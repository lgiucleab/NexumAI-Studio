//! Scans this computer's ports for the status bar, and knows which folders are projects'. The
//! scanners themselves are the helper's: they also run on hosts.
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

use super::{Fail, PortScan, Root, attribute, list, normalize};
use crate::commands::{ApiError, AppState};
use crate::storage::{Db, StorageError};
use tauri::State;

/// Every listening TCP port, each with its project when it has one.
#[tauri::command]
pub async fn ports_scan(state: State<'_, AppState>) -> Result<PortScan, ApiError> {
    let roots = roots(&state.ready()?.db)?;
    Ok(scan_now(&roots).await)
}

/// The ports now, each given to the project of `roots` it belongs to.
pub(super) async fn scan_now(roots: &[Root]) -> PortScan {
    match list().await {
        Ok(raws) => PortScan {
            ports: attribute(raws, roots),
            unavailable: None,
        },
        Err(f) => PortScan {
            ports: Vec::new(),
            unavailable: Some(
                if f == Fail::Timeout {
                    "timeout"
                } else {
                    "failed"
                }
                .into(),
            ),
        },
    }
}

/// Every project folder and live worktree, each also under its real path
/// (macOS `/tmp` is `/private/tmp`; a symlinked repo).
pub(super) fn roots(db: &Db) -> Result<Vec<Root>, StorageError> {
    let projects = crate::projects::list(db)?;
    let name = |id| projects.iter().find(|p| p.id == id).map(|p| p.name.clone());
    let mut found: Vec<(uuid::Uuid, String, std::path::PathBuf)> = projects
        .iter()
        .filter_map(|p| Some((p.id, p.name.clone(), p.path.clone()?)))
        .collect();
    for (id, path, branch) in crate::sessions::worktree_roots(db)? {
        if let Some(project) = name(id) {
            let label = branch.map_or(project.clone(), |b| format!("{project} · {b}"));
            found.push((id, label, path));
        }
    }
    let mut roots = Vec::new();
    for (project_id, label, path) in found {
        let real = std::fs::canonicalize(&path).ok().map(|r| normalize(&r));
        let path = normalize(&path);
        if let Some(real) = real.filter(|r| *r != path) {
            roots.push(Root {
                project_id,
                label: label.clone(),
                path: real,
            });
        }
        roots.push(Root {
            project_id,
            label,
            path,
        });
    }
    Ok(roots)
}
