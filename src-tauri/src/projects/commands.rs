//! Quick commands: command lines and agent prompts the user keeps, for one project or for all.
//! A project's command line runs in its folder through the user's shell.

use crate::adapters::ClientKind;
use crate::sessions::opt_uuid;
use crate::storage::{Db, StorageError, enum_from, enum_text, now_ms, uuid_from};
use crate::sync::outbox::{self, RecordKind};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// A saved command line or agent prompt.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SavedCommand {
    pub id: Uuid,
    /// None = shown in every project.
    pub project_id: Option<Uuid>,
    /// Empty = named after its command.
    pub label: String,
    /// The command line, or what to ask the agent.
    pub command: String,
    /// The CLI a prompt goes to; None = a command line for the terminal.
    pub agent: Option<ClientKind>,
    /// Whether Enter is pressed after typing it in a terminal.
    pub append_enter: bool,
    pub created_at: i64,
}

/// What the user fills in to save a command.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CommandInput {
    pub project_id: Option<Uuid>,
    pub label: String,
    pub command: String,
    pub agent: Option<ClientKind>,
    pub append_enter: bool,
}

impl CommandInput {
    /// A project's plain command line.
    pub fn terminal(project_id: Uuid, command: &str) -> Self {
        CommandInput {
            project_id: Some(project_id),
            label: String::new(),
            command: command.into(),
            agent: None,
            append_enter: true,
        }
    }
}

const COLUMNS: &str = "id, project_id, label, command, agent, append_enter, created_at";

/// Maps a row of `COLUMNS`.
fn row(r: &rusqlite::Row) -> rusqlite::Result<SavedCommand> {
    Ok(SavedCommand {
        id: uuid_from(&r.get::<_, String>(0)?)?,
        project_id: opt_uuid(r, 1)?,
        label: r.get(2)?,
        command: r.get(3)?,
        agent: r
            .get::<_, Option<String>>(4)?
            .map(|a| enum_from(&a))
            .transpose()?,
        append_enter: r.get(5)?,
        created_at: r.get(6)?,
    })
}

/// Reads one command.
fn read(c: &rusqlite::Connection, id: Uuid) -> rusqlite::Result<SavedCommand> {
    c.query_row(
        &format!("SELECT {COLUMNS} FROM commands WHERE id = ?1"),
        [id.to_string()],
        row,
    )
}

/// Saves a new command, or changes command `id`; fails when `id` is gone.
pub fn save(db: &Db, id: Option<Uuid>, input: &CommandInput) -> Result<SavedCommand, StorageError> {
    let now = now_ms();
    db.tx(|conn| {
        let new = id.is_none();
        let id = id.unwrap_or_else(Uuid::now_v7);
        let sql = if new {
            "INSERT INTO commands
                 (id, project_id, label, command, agent, append_enter, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)"
        } else {
            "UPDATE commands SET project_id = ?2, label = ?3, command = ?4, agent = ?5,
                 append_enter = ?6, updated_at = max(updated_at + 1, ?7) WHERE id = ?1"
        };
        conn.execute(
            sql,
            params![
                id.to_string(),
                input.project_id.map(|p| p.to_string()),
                input.label,
                input.command,
                input.agent.as_ref().map(enum_text),
                input.append_enter,
                now
            ],
        )?;
        let saved = read(conn, id)?;
        outbox::enqueue(conn, id, RecordKind::Command, false)?;
        Ok(saved)
    })
}

/// A project's commands, or those of every project (None), oldest first.
pub fn list(db: &Db, project_id: Option<Uuid>) -> Result<Vec<SavedCommand>, StorageError> {
    db.with(|c| {
        let mut st = c.prepare(&format!(
            "SELECT {COLUMNS} FROM commands WHERE project_id IS ?1 ORDER BY created_at, id"
        ))?;
        st.query_map([project_id.map(|p| p.to_string())], row)?
            .collect()
    })
}

/// One command, if it exists.
pub fn get(db: &Db, id: Uuid) -> Result<Option<SavedCommand>, StorageError> {
    db.with(|c| read(c, id).optional())
}

/// Forgets a saved command.
pub fn remove(db: &Db, id: Uuid) -> Result<(), StorageError> {
    db.tx(|c| {
        // Queued first: the marker's stamp builds on the row's stored version.
        outbox::enqueue(c, id, RecordKind::Command, true)?;
        c.execute("DELETE FROM commands WHERE id = ?1", [id.to_string()])?;
        Ok(())
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::test_db;

    #[test]
    fn commands_round_trip_and_cascade() {
        let (_d, db) = test_db();
        let p = crate::projects::add(
            &db,
            &std::env::temp_dir().join(uuid::Uuid::now_v7().to_string()),
        )
        .unwrap();
        let a = save(
            &db,
            None,
            &CommandInput::terminal(p.id, "bun run tauri dev"),
        )
        .unwrap();
        let b = save(&db, None, &CommandInput::terminal(p.id, "cargo test")).unwrap();
        let everywhere = CommandInput {
            project_id: None,
            label: "Review".into(),
            command: "Review my changes".into(),
            agent: Some(ClientKind::Claude),
            append_enter: true,
        };
        let c = save(&db, None, &everywhere).unwrap();
        assert_eq!(list(&db, Some(p.id)).unwrap(), vec![a.clone(), b.clone()]);
        assert_eq!(list(&db, None).unwrap(), vec![c.clone()]);
        assert_eq!(get(&db, a.id).unwrap(), Some(a.clone()));

        // An edit keeps the id, the age and the place in the list.
        let edit = CommandInput {
            label: "Start".into(),
            append_enter: false,
            ..CommandInput::terminal(p.id, "bun run dev")
        };
        let edited = save(&db, Some(a.id), &edit).unwrap();
        assert_eq!((edited.id, edited.created_at), (a.id, a.created_at));
        assert_eq!(list(&db, Some(p.id)).unwrap(), vec![edited, b.clone()]);
        assert!(matches!(
            save(&db, Some(Uuid::now_v7()), &edit),
            Err(StorageError::Sql(rusqlite::Error::QueryReturnedNoRows))
        ));

        remove(&db, a.id).unwrap();
        assert_eq!(list(&db, Some(p.id)).unwrap(), vec![b]);
        crate::projects::remove(&db, p.id).unwrap();
        assert!(list(&db, Some(p.id)).unwrap().is_empty());
        assert_eq!(list(&db, None).unwrap(), vec![c]);
    }
}
