//! What agents wrote in a file (Phase 4 §6.4.8): the changes their edit tools made, from the
//! chats on this computer. Nothing new is stored: the chats keep every change already.

use crate::adapters::ClientKind;
use crate::storage::{Db, StorageError, enum_from};
use rusqlite::params;
use serde::Serialize;
use std::path::Path;
use uuid::Uuid;

/// One change to a file, by an agent.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AgentEdit {
    /// The chat it was made in.
    pub session_id: Uuid,
    pub client: ClientKind,
    /// The chat's title.
    pub title: String,
    /// When, in milliseconds.
    pub at: f64,
    pub unified: String,
}

/// A file changed more often than this shows only the newest changes.
const MOST: usize = 500;

/// The changes agents made in `project` to the file with one of the names `paths` (from a chat's
/// folder, with `/`), the newest first. Chats of other devices don't count.
pub fn of_file(db: &Db, project: Uuid, paths: &[String]) -> Result<Vec<AgentEdit>, StorageError> {
    let Some(name) = paths.first().and_then(|p| p.rsplit('/').next()) else {
        return Ok(Vec::new());
    };
    db.with(|c| {
        // The file's name alone narrows them down; which folder it is in is told apart below.
        let mut st = c.prepare(
            "SELECT s.id, s.client, s.title, m.created_at, json_extract(m.payload_json, '$.path'),
                    json_extract(m.payload_json, '$.unified'), COALESCE(s.worktree_path, p.path)
             FROM messages m JOIN sessions s ON s.id = m.session_id
                  JOIN projects p ON p.id = s.project_id
             WHERE m.kind = 'diff' AND s.project_id = ?1 AND s.origin_device IS NULL
               AND substr(json_extract(m.payload_json, '$.path'), -length(?2)) = ?2
             ORDER BY m.created_at DESC, m.seq DESC",
        )?;
        let mut rows = st.query(params![project.to_string(), name])?;
        let mut edits = Vec::new();
        while let Some(r) = rows.next()? {
            let (path, dir): (String, Option<String>) = (r.get(4)?, r.get(6)?);
            if !paths.contains(&inside(&path, dir.as_deref())) {
                continue;
            }
            edits.push(AgentEdit {
                session_id: crate::storage::uuid_from(&r.get::<_, String>(0)?)?,
                client: enum_from(&r.get::<_, String>(1)?)?,
                title: r.get(2)?,
                at: r.get::<_, i64>(3)? as f64,
                unified: r.get(5)?,
            });
            if edits.len() == MOST {
                break;
            }
        }
        Ok(edits)
    })
}

/// `path` from its chat's folder, with `/`; as it is when it isn't in there.
fn inside(path: &str, dir: Option<&str>) -> String {
    let path = Path::new(path);
    // An agent on a host names a file as it is there.
    let dir = dir.map(|d| crate::ssh::place::own(Path::new(d)));
    let short = dir.and_then(|d| path.strip_prefix(d).ok()).unwrap_or(path);
    let short = short.strip_prefix(".").unwrap_or(short);
    // Windows' separator; elsewhere it may be part of a name.
    short
        .to_string_lossy()
        .replace(std::path::MAIN_SEPARATOR, "/")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::AgentEvent;
    use crate::sessions::{fixture, messages};
    use crate::storage::test_db;

    #[test]
    fn a_path_an_agent_said_on_a_host_is_found_in_its_folder() {
        let dir = crate::ssh::place::at(Uuid::now_v7(), "/home/me/wt");
        let dir = dir.to_str();
        assert_eq!(inside("/home/me/wt/src/a.ts", dir), "src/a.ts");
        assert_eq!(inside("/home/me/other/a.ts", dir), "/home/me/other/a.ts");
    }

    #[test]
    fn a_files_changes_are_found_by_its_place_in_the_chats_folder() {
        let (_d, db) = test_db();
        let s = fixture::session(&db);
        let dir = crate::projects::get(&db, s.project_id)
            .unwrap()
            .unwrap()
            .path
            .unwrap();
        let write = |path: std::path::PathBuf, unified: &str| {
            let unified = unified.to_string();
            let event = AgentEvent::Diff { path, unified };
            messages::append(&db, s.id, "assistant", &event).unwrap();
        };
        write(dir.join("src").join("a.ts"), "1");
        write("src/a.ts".into(), "2");
        write(dir.join("other").join("src").join("a.ts"), "3");
        write(dir.join("src").join("aa.ts"), "4");
        let found = |paths: &[&str]| {
            let paths: Vec<String> = paths.iter().map(|p| p.to_string()).collect();
            of_file(&db, s.project_id, &paths)
                .unwrap()
                .into_iter()
                .map(|e| e.unified)
                .collect::<Vec<_>>()
        };
        assert_eq!(found(&["src/a.ts"]), ["2", "1"]);
        assert_eq!(found(&["a.ts"]), [""; 0]);
        assert_eq!(found(&["other/src/a.ts", "src/a.ts"]).len(), 3);
        db.with(|c| c.execute("UPDATE sessions SET origin_device = ?1", [s.id.to_string()]))
            .unwrap();
        assert_eq!(found(&["src/a.ts"]), [""; 0]);
    }
}
