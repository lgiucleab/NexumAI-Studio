//! The file editor's commands (Phase 4 §6.5): saving a project file, and keeping text that isn't
//! saved yet, so closing the app never loses it.

use crate::commands::{ApiError, AppState, home_dir, project_folder};
use crate::file_tree::{self, FileEntry, Place};
use crate::files;
use crate::formatter;
use crate::git::blame::{self, Blame};
use crate::projects::hooks;
use crate::sessions;
use crate::storage::{Db, StorageError};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;

/// Text typed in the editor that isn't in its file yet.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
pub struct FileDraft {
    pub text: String,
    /// What the file held when the typing began.
    pub base: String,
}

/// Saves a project file. With `expected`, only while the file still holds that text; else the
/// answer is `file.changed` and nothing is written.
#[tauri::command]
pub fn files_save(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
    text: String,
    expected: Option<String>,
) -> Result<(), ApiError> {
    let (dir, extra) = project_folder(state.ready()?, session_id, project_id, repo.as_deref())?;
    Ok(files::save_text(
        &dir,
        &path,
        &home_dir(),
        &extra,
        &text,
        expected.as_deref(),
    )?)
}

/// What is in a folder of the project ('' is its own), for the Files tab.
#[tauri::command]
pub async fn files_list(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    folder: String,
) -> Result<Vec<FileEntry>, ApiError> {
    let (dir, extra) = project_folder(state.ready()?, session_id, project_id, repo.as_deref())?;
    let home = home_dir();
    let at = Place {
        dir: &dir,
        home: &home,
        extra: &extra,
    };
    Ok(file_tree::list(&at, &folder).await?)
}

/// Makes an empty file, or a folder.
#[tauri::command(async)]
pub fn files_create(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
    folder: bool,
) -> Result<(), ApiError> {
    let (dir, extra) = project_folder(state.ready()?, session_id, project_id, repo.as_deref())?;
    let home = home_dir();
    let at = Place {
        dir: &dir,
        home: &home,
        extra: &extra,
    };
    Ok(file_tree::create(&at, &path, folder)?)
}

/// Renames or moves a file or folder; never over another one.
#[tauri::command(async)]
pub fn files_rename(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
    to: String,
) -> Result<(), ApiError> {
    let (dir, extra) = project_folder(state.ready()?, session_id, project_id, repo.as_deref())?;
    let home = home_dir();
    let at = Place {
        dir: &dir,
        home: &home,
        extra: &extra,
    };
    Ok(file_tree::rename(&at, &path, &to)?)
}

/// Copies a file or folder beside itself; the copy's path.
#[tauri::command(async)]
pub fn files_duplicate(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
) -> Result<String, ApiError> {
    let (dir, extra) = project_folder(state.ready()?, session_id, project_id, repo.as_deref())?;
    let home = home_dir();
    let at = Place {
        dir: &dir,
        home: &home,
        extra: &extra,
    };
    Ok(file_tree::duplicate(&at, &path)?)
}

/// Moves a file or folder to the system's Trash.
#[tauri::command(async)]
pub fn files_trash(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
) -> Result<(), ApiError> {
    let (dir, extra) = project_folder(state.ready()?, session_id, project_id, repo.as_deref())?;
    let home = home_dir();
    let at = Place {
        dir: &dir,
        home: &home,
        extra: &extra,
    };
    Ok(file_tree::trash(&at, &path)?)
}

/// Shows a file or folder in the system's file manager.
#[tauri::command(async)]
pub fn files_reveal(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
) -> Result<(), ApiError> {
    let (dir, extra) = project_folder(state.ready()?, session_id, project_id, repo.as_deref())?;
    let file = files::resolve(&dir, &path, &home_dir(), &extra)?;
    tauri_plugin_opener::reveal_item_in_dir(file)
        .map_err(|e| ApiError::new("file.failed", e.to_string()))
}

/// Copies a file dropped from outside the app into a folder of the project; its path there. The
/// webview has its bytes, not its path: they are the request's body, and the rest its headers.
#[tauri::command]
pub async fn files_import(
    request: tauri::ipc::Request<'_>,
    state: State<'_, AppState>,
) -> Result<String, ApiError> {
    let bad = |what: &str| ApiError::new("command.bad_path", what);
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(bad("expected the file's bytes"));
    };
    if bytes.len() > crate::drops::MAX_DROP {
        return Err(ApiError::new("drop.too_big", "the file is too big to drop"));
    }
    let header = |name: &str| {
        let value = request.headers().get(name)?.to_str().ok()?;
        Some(crate::attachments::percent_decode(value))
    };
    let id = |name: &str| {
        header(name)
            .map(|v| v.parse::<Uuid>().map_err(|_| bad(name)))
            .transpose()
    };
    let name = header("x-name").ok_or_else(|| bad("expected a name"))?;
    let (session_id, project_id) = (id("x-session")?, id("x-project")?);
    let (dir, extra) = project_folder(state.ready()?, session_id, project_id, None)?;
    let home = home_dir();
    let at = Place {
        dir: &dir,
        home: &home,
        extra: &extra,
    };
    let folder = header("x-folder").unwrap_or_default();
    Ok(file_tree::import(&at, &folder, &name, bytes)?)
}

/// Who last changed each line of a project file, as it is on disk; None outside git.
#[tauri::command]
pub async fn files_blame(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
) -> Result<Option<Blame>, ApiError> {
    let (dir, extra) = project_folder(state.ready()?, session_id, project_id, repo.as_deref())?;
    let file = files::resolve(&dir, &path, &home_dir(), &extra)?;
    Ok(blame::blame(&file).await?)
}

/// A file's text formatted by the project's own command; None when there is nothing to do.
#[tauri::command]
pub async fn files_format(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    repo: Option<String>,
    path: String,
    text: String,
) -> Result<Option<String>, ApiError> {
    let ready = state.ready()?;
    let project = match session_id {
        Some(id) => sessions::get(&ready.db, id)?.map(|s| s.project_id),
        None => project_id,
    };
    let Some(project) = project else {
        return Ok(None);
    };
    let settings = hooks::settings(&ready.db, project)?.format;
    let (dir, _) = project_folder(ready, session_id, project_id, repo.as_deref())?;
    formatter::format(&settings, &dir, &path, text)
        .await
        .map_err(|e| ApiError::new("file.format", e))
}

/// A file's unsaved text, if some was kept.
#[tauri::command]
pub fn files_draft(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    path: String,
) -> Result<Option<FileDraft>, ApiError> {
    Ok(draft(&state.ready()?.db, session_id, project_id, &path)?)
}

/// Keeps a file's unsaved text, or forgets it (None).
#[tauri::command]
pub fn files_keep_draft(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    path: String,
    draft: Option<FileDraft>,
) -> Result<(), ApiError> {
    Ok(keep_draft(
        &state.ready()?.db,
        session_id,
        project_id,
        &path,
        draft.as_ref(),
    )?)
}

/// Reads a kept draft.
fn draft(
    db: &Db,
    session: Option<Uuid>,
    project: Option<Uuid>,
    path: &str,
) -> Result<Option<FileDraft>, StorageError> {
    let of = session.or(project).map(|id| id.to_string());
    db.with(|c| {
        c.query_row(
            "SELECT text, base FROM file_drafts
             WHERE COALESCE(session_id, project_id) = ?1 AND path = ?2",
            params![of, path],
            |r| {
                Ok(FileDraft {
                    text: r.get(0)?,
                    base: r.get(1)?,
                })
            },
        )
        .optional()
    })
}

/// Replaces a kept draft; None forgets it.
fn keep_draft(
    db: &Db,
    session: Option<Uuid>,
    project: Option<Uuid>,
    path: &str,
    draft: Option<&FileDraft>,
) -> Result<(), StorageError> {
    let of = session.or(project).map(|id| id.to_string());
    db.tx(|c| {
        c.execute(
            "DELETE FROM file_drafts WHERE COALESCE(session_id, project_id) = ?1 AND path = ?2",
            params![of, path],
        )?;
        if let Some(d) = draft {
            // A chat's folder is the chat's; the project is only named when there is no chat.
            let project = project.filter(|_| session.is_none());
            c.execute(
                "INSERT INTO file_drafts (session_id, project_id, path, text, base)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    session.map(|id| id.to_string()),
                    project.map(|id| id.to_string()),
                    path,
                    d.text,
                    d.base
                ],
            )?;
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sessions::fixture;
    use crate::storage::test_db;

    #[test]
    fn a_draft_is_kept_replaced_forgotten_and_goes_with_its_chat() {
        let (_d, db) = test_db();
        let s = fixture::session(&db);
        let new = |text: &str| FileDraft {
            text: text.into(),
            base: "old".into(),
        };
        let get = |session, project| draft(&db, session, project, "a.ts").unwrap();
        keep_draft(&db, Some(s.id), None, "a.ts", Some(&new("1"))).unwrap();
        keep_draft(&db, Some(s.id), None, "a.ts", Some(&new("2"))).unwrap();
        // The same path in the project's own folder is another file.
        keep_draft(&db, None, Some(s.project_id), "a.ts", Some(&new("3"))).unwrap();
        assert_eq!(get(Some(s.id), None), Some(new("2")));
        assert_eq!(get(None, Some(s.project_id)), Some(new("3")));
        keep_draft(&db, None, Some(s.project_id), "a.ts", None).unwrap();
        assert_eq!(get(None, Some(s.project_id)), None);
        db.with(|c| c.execute("DELETE FROM sessions", [])).unwrap();
        assert_eq!(get(Some(s.id), None), None);
    }
}
