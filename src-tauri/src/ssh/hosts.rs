//! The SSH hosts the user added (Phase 4 §6.8.2). Only names and addresses: keys and passwords
//! stay with their SSH.

use super::place;
use crate::storage::{Db, StorageError, now_ms, path_text, uuid_from};
use rusqlite::{OptionalExtension, params};
use serde::Serialize;
use uuid::Uuid;

/// A host as the user added it.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Host {
    pub id: Uuid,
    /// What `ssh` is given: a name from the user's config, or an address.
    pub host: String,
    pub name: String,
    /// Connected when the app last closed.
    pub in_use: bool,
}

/// Every host, oldest first.
pub fn list(db: &Db) -> Result<Vec<Host>, StorageError> {
    db.with(|c| {
        c.prepare("SELECT id, host, name, in_use FROM ssh_hosts ORDER BY rowid")?
            .query_map([], |r| {
                Ok(Host {
                    id: uuid_from(&r.get::<_, String>(0)?)?,
                    host: r.get(1)?,
                    name: r.get(2)?,
                    in_use: r.get(3)?,
                })
            })?
            .collect()
    })
}

/// One host.
pub fn get(db: &Db, id: Uuid) -> Result<Option<Host>, StorageError> {
    Ok(list(db)?.into_iter().find(|h| h.id == id))
}

/// Adds a host; None when it is in the list already.
pub fn add(db: &Db, host: &str, name: &str) -> Result<Option<Uuid>, StorageError> {
    let id = Uuid::now_v7();
    Ok(add_as(db, id, host, name)?.then_some(id))
}

/// Adds a host as `id`; false when it is in the list already.
pub fn add_as(db: &Db, id: Uuid, host: &str, name: &str) -> Result<bool, StorageError> {
    let added = db.with(|c| {
        c.execute(
            "INSERT INTO ssh_hosts (id, host, name, created_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (host) DO NOTHING",
            params![id.to_string(), host, name, now_ms()],
        )
    })?;
    Ok(added == 1)
}

/// Gives a host another name.
pub fn rename(db: &Db, id: Uuid, name: &str) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "UPDATE ssh_hosts SET name = ?2 WHERE id = ?1",
            params![id.to_string(), name],
        )
    })?;
    Ok(())
}

/// Notes whether a host is in use, for the next start of the app.
pub fn set_in_use(db: &Db, id: Uuid, on: bool) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "UPDATE ssh_hosts SET in_use = ?2 WHERE id = ?1",
            params![id.to_string(), on],
        )
    })?;
    Ok(())
}

/// The folder of a project on a host, as the host knows it.
pub fn folder(db: &Db, host: Uuid, project: Uuid) -> Result<Option<String>, StorageError> {
    db.with(|c| {
        c.query_row(
            "SELECT folder FROM project_places WHERE host_id = ?1 AND project_id = ?2",
            [host.to_string(), project.to_string()],
            |r| r.get(0),
        )
        .optional()
    })
}

/// Remembers the folder of a project on a host.
pub fn set_folder(db: &Db, host: Uuid, project: Uuid, folder: &str) -> Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "INSERT OR REPLACE INTO project_places (host_id, project_id, folder)
             VALUES (?1, ?2, ?3)",
            params![host.to_string(), project.to_string(), folder],
        )
    })?;
    Ok(())
}

/// Refuses a host that still has chats (`ssh.in_use`): they could not be opened any more.
pub fn unused(db: &Db, id: Uuid) -> Result<(), StorageError> {
    let there = place::root(id);
    let there = path_text(&there)?;
    let used: bool = db.with(|c| {
        c.query_row(
            "SELECT EXISTS (SELECT 1 FROM sessions WHERE account_id IN
                 (SELECT id FROM accounts WHERE config_dir = ?1))",
            [there],
            |r| r.get(0),
        )
    })?;
    match used {
        true => Err(StorageError::InUse("ssh.in_use")),
        false => Ok(()),
    }
}

/// Takes a host out of the list, with the accounts there. One that is not `unused` stays.
pub fn remove(db: &Db, id: Uuid) -> Result<(), StorageError> {
    unused(db, id)?;
    let there = place::root(id);
    let there = path_text(&there)?;
    db.tx(|c| {
        c.execute("DELETE FROM accounts WHERE config_dir = ?1", [there])?;
        c.execute("DELETE FROM ssh_hosts WHERE id = ?1", [id.to_string()])?;
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::test_db;

    #[test]
    fn a_host_is_added_once_and_keeps_its_place() {
        let (_dir, db) = test_db();
        let web = add(&db, "web", "Web").unwrap().unwrap();
        let other = add(&db, "me@box", "me@box").unwrap().unwrap();
        assert!(add(&db, "web", "Again").unwrap().is_none());
        rename(&db, web, "Shop").unwrap();
        set_in_use(&db, web, true).unwrap();
        let all = list(&db).unwrap();
        assert_eq!((all[0].name.as_str(), all[0].in_use), ("Shop", true));
        assert_eq!((all[1].id, all[1].in_use), (other, false));
        remove(&db, web).unwrap();
        assert_eq!(
            (get(&db, web).unwrap(), list(&db).unwrap().len()),
            (None, 1)
        );
    }
}
