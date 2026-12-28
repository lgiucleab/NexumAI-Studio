//! Projects: folders the user works on. One row per folder.

pub mod commands;
pub mod hooks;
pub mod repos;
pub mod share;
pub mod start;
pub mod worktree_files;

use crate::storage::{Db, StorageError, now_ms, path_text, uuid_from};
use crate::sync::outbox::{self, RecordKind};
use crate::sync::records;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use uuid::Uuid;

/// A project as the UI sees it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: Uuid,
    pub name: String,
    /// `None` = synced from another device, no folder chosen here yet.
    pub path: Option<PathBuf>,
    pub created_at: i64,
    /// Not a project: the chats without one, each in a folder of its own inside `path`.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[specta(optional)]
    pub scratch: bool,
}

/// Maps a row of `SELECT id, name, path, created_at, scratch`.
fn row(r: &rusqlite::Row) -> rusqlite::Result<Project> {
    Ok(Project {
        id: uuid_from(&r.get::<_, String>(0)?)?,
        name: r.get(1)?,
        path: r.get::<_, Option<String>>(2)?.map(PathBuf::from),
        created_at: r.get(3)?,
        scratch: r.get(4)?,
    })
}

/// Adds the folder at `path`, named after the folder. Adding the same path
/// twice fails (the column is UNIQUE).
pub fn add(db: &Db, path: &Path) -> Result<Project, StorageError> {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.display().to_string());
    insert(db, path, name, false)
}

/// Where this computer's chats without a project are, made at `path` the first time and called
/// `name`.
pub fn scratch(db: &Db, path: &Path, name: &str) -> Result<Project, StorageError> {
    match list(db)?.into_iter().find(|p| p.scratch) {
        Some(p) => Ok(p),
        None => insert(db, path, name.into(), true),
    }
}

/// Adds a project, last in the sidebar.
fn insert(db: &Db, path: &Path, name: String, scratch: bool) -> Result<Project, StorageError> {
    let p = Project {
        id: Uuid::now_v7(),
        name,
        path: Some(path.to_path_buf()),
        created_at: now_ms(),
        scratch,
    };
    db.tx(|c| {
        // Last in the sidebar: one past the highest position.
        c.execute(
            "INSERT INTO projects (id, name, path, created_at, updated_at, scratch, position)
             VALUES (?1, ?2, ?3, ?4, ?4, ?5, (SELECT COALESCE(MAX(position), -1) + 1 FROM projects))",
            params![p.id.to_string(), p.name, path_text(path)?, p.created_at, scratch],
        )?;
        outbox::enqueue(c, p.id, RecordKind::Project, false)
    })?;
    Ok(p)
}

/// Every project, in the sidebar's order (ties, such as projects from before ordering, oldest first).
pub fn list(db: &Db) -> Result<Vec<Project>, StorageError> {
    db.with(|c| {
        let mut st = c.prepare(
            "SELECT id, name, path, created_at, scratch FROM projects ORDER BY position, created_at, id",
        )?;
        st.query_map([], row)?.collect()
    })
}

/// One project, if it exists.
pub fn get(db: &Db, id: Uuid) -> Result<Option<Project>, StorageError> {
    db.with(|c| {
        c.query_row(
            "SELECT id, name, path, created_at, scratch FROM projects WHERE id = ?1",
            [id.to_string()],
            row,
        )
        .optional()
    })
}

/// Puts the projects in the order of `ids` (the sidebar's order after a drag). Only projects
/// whose position changes are stamped and queued for sync; unknown ids are ignored.
pub fn reorder(db: &Db, ids: &[Uuid]) -> Result<(), StorageError> {
    db.tx(|c| {
        let now = now_ms();
        for (position, id) in ids.iter().enumerate() {
            // The stamp always moves forward, even within the same millisecond as the last edit,
            // so a receiving device never takes this change for an older copy.
            let changed = c.execute(
                "UPDATE projects SET position = ?2, updated_at = MAX(?3, updated_at + 1)
                 WHERE id = ?1 AND position != ?2",
                params![id.to_string(), position as i64, now],
            )?;
            if changed > 0 {
                outbox::enqueue(c, *id, RecordKind::Project, false)?;
            }
        }
        Ok(())
    })?;
    Ok(())
}

/// Calls a project `name` on every device; the folder keeps its own name.
pub fn rename(db: &Db, id: Uuid, name: &str) -> Result<(), StorageError> {
    db.tx(|c| {
        // The stamp always moves forward (see `reorder`).
        let changed = c.execute(
            "UPDATE projects SET name = ?2, updated_at = MAX(?3, updated_at + 1)
             WHERE id = ?1 AND name != ?2",
            params![id.to_string(), name, now_ms()],
        )?;
        if changed > 0 {
            outbox::enqueue(c, id, RecordKind::Project, false)?;
        }
        Ok(())
    })?;
    Ok(())
}

/// Sets this device's folder for a project. The path never syncs, so
/// nothing is queued.
pub fn set_path(db: &Db, id: Uuid, path: &Path) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "UPDATE projects SET path = ?2 WHERE id = ?1",
            params![id.to_string(), path_text(path)?],
        )
    })?;
    Ok(())
}

/// Forgets a project and its sessions (the folder itself is untouched).
/// Queues a deletion marker for the project and every synced child (its
/// sessions, their messages, its commands and layout), as the sync spec asks.
pub fn remove(db: &Db, id: Uuid) -> Result<(), StorageError> {
    db.tx(|c| {
        // Collected before the DELETE: the cascade destroys the child rows,
        // and with them the only record of their ids.
        // Markers are queued before the DELETE too, since their stamp builds
        // on each row's stored version; a missing project queues nothing.
        let children = records::children(c, id, RecordKind::Project)?;
        outbox::enqueue(c, id, RecordKind::Project, true)?;
        for (child, kind) in children {
            outbox::enqueue(c, child, kind, true)?;
        }
        c.execute("DELETE FROM projects WHERE id = ?1", [id.to_string()])?;
        Ok(())
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::test_db;

    #[test]
    fn set_path_fills_a_synced_project() {
        let (_d, db) = test_db();
        let p = add(&db, Path::new("/code/a")).unwrap();
        db.with(|c| c.execute("UPDATE projects SET path = NULL", []))
            .unwrap();
        set_path(&db, p.id, Path::new("/code/b")).unwrap();
        assert_eq!(
            get(&db, p.id).unwrap().unwrap().path.unwrap(),
            Path::new("/code/b")
        );
    }

    #[test]
    fn chats_without_a_project_stay_here_until_they_get_one() {
        let (_d, db) = test_db();
        db.with(|c| crate::sync::outbox::set_enabled(c, true))
            .unwrap();
        let none = scratch(&db, Path::new("/data/scratch"), "No project").unwrap();
        assert_eq!(scratch(&db, Path::new("/data/scratch"), "x").unwrap(), none);
        let s = crate::sessions::fixture::session(&db);
        let to = s.project_id;
        db.with(|c| {
            c.execute("UPDATE sessions SET project_id = ?1", [none.id.to_string()])?;
            c.execute("DELETE FROM sync_outbox", [])
        })
        .unwrap();
        let queued = || -> Vec<String> {
            db.with(|c| {
                c.prepare("SELECT kind FROM sync_outbox ORDER BY kind")?
                    .query_map([], |r| r.get(0))?
                    .collect()
            })
            .unwrap()
        };
        let said = crate::events::AgentEvent::TextDelta { text: "hi".into() };
        crate::sessions::messages::append(&db, s.id, "assistant", &said).unwrap();
        crate::sessions::set_title(&db, s.id, "new").unwrap();
        rename(&db, none.id, "Nothing").unwrap();
        assert!(queued().is_empty(), "{:?}", queued());
        crate::sessions::move_to(&db, s.id, to).unwrap();
        assert_eq!(queued(), ["message", "session"]);
        assert!(crate::sessions::list(&db, none.id).unwrap().is_empty());
        assert_eq!(crate::sessions::list(&db, to).unwrap().len(), 1);
    }

    #[test]
    fn reorder_sets_the_list_order_and_new_projects_go_last() {
        let (_d, db) = test_db();
        let a = add(&db, Path::new("/code/a")).unwrap();
        let b = add(&db, Path::new("/code/b")).unwrap();
        let c = add(&db, Path::new("/code/c")).unwrap();
        reorder(&db, &[c.id, a.id, b.id]).unwrap();
        let names = |db: &Db| {
            list(db)
                .unwrap()
                .into_iter()
                .map(|p| p.name)
                .collect::<Vec<_>>()
        };
        assert_eq!(names(&db), ["c", "a", "b"]);
        add(&db, Path::new("/code/d")).unwrap();
        assert_eq!(names(&db), ["c", "a", "b", "d"]);
    }

    #[test]
    fn reorder_queues_only_the_projects_that_moved() {
        let (_d, db) = test_db();
        db.with(|c| crate::sync::outbox::set_enabled(c, true))
            .unwrap();
        let a = add(&db, Path::new("/code/a")).unwrap();
        let b = add(&db, Path::new("/code/b")).unwrap();
        let c = add(&db, Path::new("/code/c")).unwrap();
        db.with(|c| c.execute("DELETE FROM sync_outbox", []))
            .unwrap();
        // a stays first; b and c swap.
        reorder(&db, &[a.id, c.id, b.id]).unwrap();
        let queued: i64 = db
            .with(|c| c.query_row("SELECT count(*) FROM sync_outbox", [], |r| r.get(0)))
            .unwrap();
        assert_eq!(queued, 2);
    }

    #[test]
    fn rename_changes_the_name_and_queues_it_once() {
        let (_d, db) = test_db();
        db.with(|c| crate::sync::outbox::set_enabled(c, true))
            .unwrap();
        let p = add(&db, Path::new("/code/a")).unwrap();
        db.with(|c| c.execute("DELETE FROM sync_outbox", []))
            .unwrap();
        let queued = || -> i64 {
            db.with(|c| c.query_row("SELECT count(*) FROM sync_outbox", [], |r| r.get(0)))
                .unwrap()
        };
        rename(&db, p.id, "a").unwrap();
        assert_eq!(queued(), 0);
        rename(&db, p.id, "My shop").unwrap();
        let now = get(&db, p.id).unwrap().unwrap();
        assert_eq!((now.name.as_str(), &now.path), ("My shop", &p.path));
        assert_eq!(queued(), 1);
    }

    #[test]
    fn project_add_rejects_duplicate_path() {
        let (_d, db) = test_db();
        let p = add(&db, Path::new("/code/nexum")).unwrap();
        assert_eq!(p.name, "nexum");
        assert!(add(&db, Path::new("/code/nexum")).is_err());
        assert_eq!(list(&db).unwrap(), vec![p.clone()]);
        assert_eq!(get(&db, p.id).unwrap(), Some(p.clone()));
        remove(&db, p.id).unwrap();
        assert!(list(&db).unwrap().is_empty());
    }
}
