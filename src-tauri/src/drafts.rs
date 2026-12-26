//! What is typed in a chat's message box and not sent yet, kept so that closing the app never loses
//! it, and the messages the user put aside to send another day. On this device only.

use crate::attachments::{AttachmentSource, Picked};
use crate::commands::{ApiError, AppState};
use crate::storage::{Db, StorageError, now_ms};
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

/// A message put aside with ⌘S.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct KeptDraft {
    pub id: i64,
    /// Where it was written; it can be used anywhere.
    pub project_id: String,
    pub text: String,
    pub files: Vec<PathBuf>,
    pub saved_at: i64,
}

/// The most messages put aside at once.
const MOST_KEPT: i64 = 100;

/// The messages put aside, the newest first. Their files may be sent, as when they were picked.
#[tauri::command]
pub fn drafts_kept(
    state: State<'_, AppState>,
    picked: State<'_, Picked>,
) -> Result<Vec<KeptDraft>, ApiError> {
    let all = kept(&state.ready()?.db)?;
    picked.grant(all.iter().flat_map(|d| d.files.clone()).collect());
    Ok(all)
}

/// Puts a message aside.
#[tauri::command]
pub fn drafts_keep(
    state: State<'_, AppState>,
    picked: State<'_, Picked>,
    project_id: Uuid,
    text: String,
    files: Vec<PathBuf>,
) -> Result<(), ApiError> {
    check_picked(&picked, &files)?;
    if !keep(&state.ready()?.db, project_id, &text, &files)? {
        return Err(ApiError::new("drafts.full", MOST_KEPT));
    }
    Ok(())
}

/// Forgets a message put aside.
#[tauri::command]
pub fn drafts_forget(state: State<'_, AppState>, id: i64) -> Result<(), ApiError> {
    Ok(forget(&state.ready()?.db, id)?)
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
    check_picked(&picked, &files)?;
    Ok(save(
        &state.ready()?.db,
        session_id,
        project_id,
        &text,
        &files,
    )?)
}

/// Only files the user picked: the lists here allow them again in the next run.
fn check_picked(picked: &Picked, files: &[PathBuf]) -> Result<(), ApiError> {
    let sources: Vec<_> = files
        .iter()
        .map(|path| AttachmentSource::Path { path: path.clone() })
        .collect();
    Ok(picked.check(&sources)?)
}

/// Removes the pasted files in `staging` that no draft holds.
pub fn clear_staging(db: &Db, staging: &Path) -> Result<(), StorageError> {
    let unsent = list(db)?.into_iter().flat_map(|d| d.files);
    let held: Vec<_> = unsent
        .chain(kept(db)?.into_iter().flat_map(|d| d.files))
        .collect();
    for folder in std::fs::read_dir(staging).into_iter().flatten().flatten() {
        let folder = folder.path();
        if !held.iter().any(|f| f.starts_with(&folder)) {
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
            c.execute(
                "INSERT INTO drafts (session_id, project_id, text, files) VALUES (?1, ?2, ?3, ?4)",
                params![session, project, text, json(files)?],
            )?;
        }
        Ok(())
    })
}

/// Paths as their column holds them.
fn json(files: &[PathBuf]) -> rusqlite::Result<String> {
    serde_json::to_string(files).map_err(|e| rusqlite::Error::ToSqlConversionFailure(e.into()))
}

/// Reads the messages put aside, the newest first.
fn kept(db: &Db) -> Result<Vec<KeptDraft>, StorageError> {
    db.with(|c| {
        c.prepare("SELECT id, project_id, text, files, saved_at FROM kept_drafts ORDER BY id DESC")?
            .query_map([], |r| {
                Ok(KeptDraft {
                    id: r.get(0)?,
                    project_id: r.get(1)?,
                    text: r.get(2)?,
                    files: serde_json::from_str(&r.get::<_, String>(3)?).unwrap_or_default(),
                    saved_at: r.get(4)?,
                })
            })?
            .collect()
    })
}

/// Saves a message put aside; false when there are `MOST_KEPT` already.
fn keep(db: &Db, project: Uuid, text: &str, files: &[PathBuf]) -> Result<bool, StorageError> {
    db.with(|c| {
        let added = c.execute(
            "INSERT INTO kept_drafts (project_id, text, files, saved_at)
             SELECT ?1, ?2, ?3, ?4 WHERE (SELECT COUNT(*) FROM kept_drafts) < ?5",
            params![project.to_string(), text, json(files)?, now_ms(), MOST_KEPT],
        )?;
        Ok(added == 1)
    })
}

/// Deletes a message put aside.
fn forget(db: &Db, id: i64) -> Result<(), StorageError> {
    db.with(|c| c.execute("DELETE FROM kept_drafts WHERE id = ?1", [id]))?;
    Ok(())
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
    fn messages_put_aside_are_listed_newest_first_and_never_push_one_out() {
        let (_d, db) = test_db();
        let project = fixture::session(&db).project_id;
        for i in 0..MOST_KEPT {
            assert!(keep(&db, project, &i.to_string(), &["/a.png".into()]).unwrap());
        }
        assert!(!keep(&db, project, "one too many", &[]).unwrap());
        let all = kept(&db).unwrap();
        assert_eq!((all.len(), &*all[0].text, &*all[99].text), (100, "99", "0"));
        assert_eq!(all[0].files, [PathBuf::from("/a.png")]);
        forget(&db, all[0].id).unwrap();
        assert_eq!(kept(&db).unwrap()[0].text, "98");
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
        let (held, aside, left) = (file("1"), file("2"), file("3"));
        save(&db, Some(s.id), None, "", std::slice::from_ref(&held)).unwrap();
        keep(&db, s.project_id, "", std::slice::from_ref(&aside)).unwrap();
        clear_staging(&db, &staging).unwrap();
        assert!(held.exists() && aside.exists() && !left.exists());
        clear_staging(&db, &d.path().join("none")).unwrap();
    }
}
