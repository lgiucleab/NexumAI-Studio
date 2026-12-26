//! What is typed in a chat's message box and not sent yet, kept so that closing the app never loses
//! it. On this device only.

use crate::attachments::{AttachmentSource, Picked};
use crate::commands::{ApiError, AppState};
use crate::storage::{Db, StorageError};
use rusqlite::params;
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::State;
use uuid::Uuid;

/// What one message box holds.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct Draft {
    /// The chat, or the project whose new chat it is.
    pub id: String,
    pub text: String,
    pub files: Vec<PathBuf>,
}

/// Every kept draft. Its files may be sent again, as when they were picked.
#[tauri::command]
pub fn drafts_list(
    state: State<'_, AppState>,
    picked: State<'_, Picked>,
) -> Result<Vec<Draft>, ApiError> {
    let all = list(&state.ready()?.db)?;
    picked.grant(all.iter().flat_map(|d| d.files.clone()).collect());
    Ok(all)
}

/// Keeps what the box of a chat, or of a project's new chat, holds; forgets it when that is nothing.
#[tauri::command]
pub fn drafts_save(
    state: State<'_, AppState>,
    picked: State<'_, Picked>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
    text: String,
    files: Vec<PathBuf>,
) -> Result<(), ApiError> {
    // `drafts_list` allows them in the next run: only what the user picked gets there.
    let sources: Vec<_> = files
        .iter()
        .map(|path| AttachmentSource::Path { path: path.clone() })
        .collect();
    picked.check(&sources)?;
    Ok(save(
        &state.ready()?.db,
        session_id,
        project_id,
        &text,
        &files,
    )?)
}

/// Removes the pasted files in `staging` that no draft holds.
pub fn clear_staging(db: &Db, staging: &Path) -> Result<(), StorageError> {
    let kept = list(db)?;
    for folder in std::fs::read_dir(staging).into_iter().flatten().flatten() {
        let folder = folder.path();
        if !kept
            .iter()
            .flat_map(|d| &d.files)
            .any(|f| f.starts_with(&folder))
        {
            let _ = std::fs::remove_dir_all(folder);
        }
    }
    Ok(())
}

/// Reads every draft.
fn list(db: &Db) -> Result<Vec<Draft>, StorageError> {
    db.with(|c| {
        c.prepare("SELECT COALESCE(session_id, project_id), text, files FROM drafts")?
            .query_map([], |r| {
                Ok(Draft {
                    id: r.get(0)?,
                    text: r.get(1)?,
                    files: serde_json::from_str(&r.get::<_, String>(2)?).unwrap_or_default(),
                })
            })?
            .collect()
    })
}

/// Replaces a draft; an empty one is forgotten.
fn save(
    db: &Db,
    session: Option<Uuid>,
    project: Option<Uuid>,
    text: &str,
    files: &[PathBuf],
) -> Result<(), StorageError> {
    let (session, project) = (
        session.map(|id| id.to_string()),
        project.map(|id| id.to_string()),
    );
    db.tx(|c| {
        c.execute(
            "DELETE FROM drafts WHERE COALESCE(session_id, project_id) = COALESCE(?1, ?2)",
            params![session, project],
        )?;
        if !text.trim().is_empty() || !files.is_empty() {
            let files = serde_json::to_string(files)
                .map_err(|e| rusqlite::Error::ToSqlConversionFailure(e.into()))?;
            c.execute(
                "INSERT INTO drafts (session_id, project_id, text, files) VALUES (?1, ?2, ?3, ?4)",
                params![session, project, text, files],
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
        let texts = || {
            let mut all: Vec<_> = list(&db)
                .unwrap()
                .into_iter()
                .map(|d| (d.id, d.text))
                .collect();
            all.sort_by(|a, b| a.1.cmp(&b.1));
            all
        };
        let (chat, project) = (s.id.to_string(), s.project_id.to_string());
        save(&db, Some(s.id), None, "1", &[]).unwrap();
        save(&db, Some(s.id), None, "2", &["/a.png".into()]).unwrap();
        // The project's new chat is another box.
        save(&db, None, Some(s.project_id), "3", &[]).unwrap();
        assert_eq!(texts(), [(chat, "2".into()), (project, "3".into())]);
        assert_eq!(list(&db).unwrap()[0].files, [PathBuf::from("/a.png")]);
        save(&db, None, Some(s.project_id), " \n", &[]).unwrap();
        assert_eq!(texts().len(), 1);
        db.with(|c| c.execute("DELETE FROM sessions", [])).unwrap();
        assert_eq!(texts(), []);
    }

    #[test]
    fn a_pasted_file_stays_while_a_draft_holds_it() {
        let (d, db) = test_db();
        let s = fixture::session(&db);
        let staging = d.path().join("staging");
        let file = |name: &str| {
            let folder = staging.join(name);
            std::fs::create_dir_all(&folder).unwrap();
            std::fs::write(folder.join("a.png"), "x").unwrap();
            folder.join("a.png")
        };
        let (held, left) = (file("1"), file("2"));
        save(&db, Some(s.id), None, "", std::slice::from_ref(&held)).unwrap();
        clear_staging(&db, &staging).unwrap();
        assert!(held.exists() && !left.exists());
        clear_staging(&db, &d.path().join("none")).unwrap();
    }
}
