//! The Tauri commands of notebooks: the Pythons to choose from, installing what a kernel needs,
//! and starting, driving and closing a notebook's kernel.

use super::{Kernel, KernelCommand, KernelFrame, KernelStart, Python};
use crate::commands::{ApiError, AppState, project_folder};
use crate::files;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use tauri::State;
use tauri::ipc::Channel;
use uuid::Uuid;

/// The running kernels, by the id given when each started.
#[derive(Default)]
pub struct Kernels(Mutex<HashMap<String, Kernel>>);

impl Kernels {
    fn all(&self) -> MutexGuard<'_, HashMap<String, Kernel>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// The project's folder and the notebook's, for a notebook that may be opened.
fn folders(
    state: &AppState,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<&str>,
    path: &str,
) -> Result<(PathBuf, PathBuf), ApiError> {
    let at = project_folder(state.ready()?, session_id, project_id, repo)?;
    // Notebooks run on this computer: one on a host is not found.
    let file = files::resolve(&at.dir, path, &at.home, &at.extra)?;
    let dir = at.dir;
    let folder = file.parent().unwrap_or(&dir).to_path_buf();
    // The resolved file's folder has its links followed; the project's must too, to compare.
    Ok((dir.canonicalize().unwrap_or(dir), folder))
}

/// A Python to run is a file named in full, never a name to look up.
fn checked(python: &Path) -> Result<&Path, ApiError> {
    if python.is_absolute() && python.is_file() {
        Ok(python)
    } else {
        Err(ApiError::new("notebook.no_python", python.display()))
    }
}

/// The Pythons that could run this notebook; the project's own come first.
#[tauri::command]
pub async fn notebook_pythons(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
) -> Result<Vec<Python>, ApiError> {
    let (root, folder) = folders(&state, session_id, project_id, repo.as_deref(), &path)?;
    Ok(super::pythons(&root, &folder).await)
}

/// Lets the user choose a Python file. None = they cancelled.
#[tauri::command]
pub async fn notebook_pick_python(app: tauri::AppHandle) -> Result<Option<Python>, ApiError> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().pick_file(move |f| {
        let _ = tx.send(f);
    });
    let Some(path) = rx.await.ok().flatten().and_then(|f| f.into_path().ok()) else {
        return Ok(None);
    };
    let python = super::describe(checked(&path)?).await;
    python
        .map(Some)
        .ok_or_else(|| ApiError::new("notebook.no_python", path.display()))
}

/// Installs `ipykernel` in a Python, on the user's click.
#[tauri::command]
pub async fn notebook_install(python: PathBuf) -> Result<(), ApiError> {
    super::install(checked(&python)?)
        .await
        .map_err(|e| ApiError::new("notebook.install_failed", e))
}

/// Makes `.venv` in the project with `ipykernel` in it, on the user's click.
#[tauri::command]
pub async fn notebook_make_env(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    python: PathBuf,
) -> Result<Python, ApiError> {
    let at = project_folder(state.ready()?, session_id, project_id, repo.as_deref())?;
    super::make_env(checked(&python)?, &at.here()?.dir)
        .await
        .map_err(|e| ApiError::new("notebook.install_failed", e))
}

/// Starts a notebook's kernel in its folder. The frontend has asked the user first.
#[tauri::command]
#[allow(clippy::too_many_arguments)] // the notebook's place is four of them
pub async fn notebook_start(
    state: State<'_, AppState>,
    kernels: State<'_, Kernels>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
    python: PathBuf,
    on_frame: Channel<KernelFrame>,
) -> Result<KernelStart, ApiError> {
    let (_, folder) = folders(&state, session_id, project_id, repo.as_deref(), &path)?;
    let started = super::start(checked(&python)?, &folder, &[], move |frame| {
        let _ = on_frame.send(frame);
    });
    Ok(match started.await {
        Ok(kernel) => {
            let id = Uuid::now_v7().to_string();
            kernels.all().insert(id.clone(), kernel);
            KernelStart::Ready { id }
        }
        Err(why) => why,
    })
}

/// Runs code in a kernel, or interrupts it.
#[tauri::command]
pub fn notebook_send(kernels: State<'_, Kernels>, id: String, command: KernelCommand) {
    if let Some(kernel) = kernels.all().get(&id) {
        kernel.send(command);
    }
}

/// Closes a kernel.
#[tauri::command]
pub fn notebook_stop(kernels: State<'_, Kernels>, id: String) {
    kernels.all().remove(&id);
}
