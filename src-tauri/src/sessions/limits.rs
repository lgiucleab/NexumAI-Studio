//! What a chat does when its account's usage limit is used up (Phase 4 §6.2.5): it can go on with
//! another account of the same CLI. That account's folder gets a copy of this one conversation's
//! file, so its CLI can resume it; nothing else is copied, and never a sign-in (rule 3). Which
//! account, and when, is decided in `src/stores/limits.ts`.

use super::service::{ServiceError, SessionService};
use super::{Local, SessionMode, messages};
use crate::accounts::{self, Account, shared};
use crate::adapters::{ClientKind, limit};
use crate::events::AgentEvent;
use crate::sessions;
use chrono::{DateTime, Utc};
use serde_json::Value;
use std::io;
use std::path::{Path, PathBuf};
use uuid::Uuid;

/// Where a CLI keeps its conversations, for the two whose accounts can stand in for each other.
pub(super) fn history_dir(account: &Account, home: &Path) -> Option<PathBuf> {
    let own = account.config_dir.as_deref();
    match account.client {
        ClientKind::Claude => Some(shared::account_dir(own, home).join("projects")),
        ClientKind::Codex => {
            let default = || {
                std::env::var_os("CODEX_HOME").map_or_else(|| home.join(".codex"), PathBuf::from)
            };
            Some(own.map_or_else(default, Path::to_path_buf).join("sessions"))
        }
        _ => None,
    }
}

/// The conversation's file under `dir`, as a path relative to it: Claude's
/// `<project>/<id>.jsonl`, Codex's `<year>/<month>/<day>/rollout-<time>-<id>.jsonl`.
pub(super) fn find(dir: &Path, id: &str) -> Option<PathBuf> {
    // The id comes from the CLI: only a plain name may be looked for.
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return None;
    }
    let ends = [format!("{id}.jsonl"), format!("{id}.jsonl.zst")];
    let mut folders = vec![(dir.to_path_buf(), 0)];
    while let Some((folder, depth)) = folders.pop() {
        for e in std::fs::read_dir(folder).into_iter().flatten().flatten() {
            let Ok(kind) = e.file_type() else { continue };
            let name = e.file_name().to_string_lossy().into_owned();
            if kind.is_dir() && depth < 3 {
                folders.push((e.path(), depth + 1));
            } else if kind.is_file()
                && ends.iter().any(|end| {
                    name.strip_suffix(end.as_str())
                        .is_some_and(|before| before.is_empty() || before.starts_with("rollout-"))
                })
            {
                return e.path().strip_prefix(dir).ok().map(Path::to_path_buf);
            }
        }
    }
    None
}

/// Copies a conversation to another account's folder, over an older copy of it. False when there
/// is no such conversation.
fn carry(from: &Path, to: &Path, id: &str) -> io::Result<bool> {
    let Some(file) = find(from, id) else {
        return Ok(false);
    };
    let target = to.join(&file);
    if from.join(&file) == target {
        return Ok(true);
    }
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    // Written beside it first: a copy cut short must not replace a good one.
    let part = target.with_extension("nexum-part");
    std::fs::copy(from.join(&file), &part)?;
    std::fs::rename(&part, &target)?;
    // Claude keeps the subagents' transcripts and long outputs in a folder of the same name.
    let extra = file.with_extension("");
    copy_dir(&from.join(&extra), &to.join(&extra))?;
    Ok(true)
}

/// Copies a folder's files; links are left out, and a missing folder is nothing to copy.
fn copy_dir(from: &Path, to: &Path) -> io::Result<()> {
    let Ok(list) = std::fs::read_dir(from) else {
        return Ok(());
    };
    std::fs::create_dir_all(to)?;
    for e in list {
        let e = e?;
        let kind = e.file_type()?;
        if kind.is_dir() {
            copy_dir(&e.path(), &to.join(e.file_name()))?;
        } else if kind.is_file() {
            std::fs::copy(e.path(), to.join(e.file_name()))?;
        }
    }
    Ok(())
}

/// How much of a conversation's end is read to see whether it stopped at a limit.
const TAIL: u64 = 256 * 1024;

/// The limit a conversation file ends with, if it does: Claude's error reply marked `rate_limit`,
/// Codex's `usage_limit_exceeded`. One from before `since` (Unix ms) is a past one; anything said
/// after it means the conversation went on.
fn limit_at_end(tail: &str, since: f64, now: DateTime<Utc>) -> Option<AgentEvent> {
    let mut found = None;
    for v in tail
        .lines()
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .filter(|v| v["isSidechain"] != true)
    {
        let at = v["timestamp"]
            .as_str()
            .and_then(|t| DateTime::parse_from_rfc3339(t).ok());
        let recent = at.is_some_and(|t| t.timestamp_millis() as f64 >= since);
        let p = &v["payload"];
        if v["type"] == "assistant" && v["error"] == "rate_limit" {
            let text = v["message"]["content"][0]["text"]
                .as_str()
                .unwrap_or_default();
            let e = limit::event(text.into(), now);
            found = (recent && matches!(e, AgentEvent::Limit { .. })).then_some(e);
        } else if [&p["codex_error_info"], &p["error"]["codex_error_info"]]
            .iter()
            .any(|i| **i == "usage_limit_exceeded")
        {
            let message = p["message"].as_str().or(p["error"]["message"].as_str());
            let message = message.unwrap_or_default().to_string();
            let resets_at = match limit::event(message.clone(), now) {
                AgentEvent::Limit { resets_at, .. } => resets_at,
                _ => None,
            };
            found = recent.then_some(AgentEvent::Limit { message, resets_at });
        } else if v["type"] == "user"
            || v["type"] == "assistant"
            || p["type"] == "user_message"
            || p["type"] == "agent_message"
        {
            found = None;
        }
    }
    found
}

/// The end of a file: its last `most` bytes, which may start inside a line.
pub(super) fn tail(path: &Path, most: u64) -> io::Result<String> {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = std::fs::File::open(path)?;
    let from = file.metadata()?.len().saturating_sub(most);
    file.seek(SeekFrom::Start(from))?;
    let mut bytes = Vec::new();
    file.take(most).read_to_end(&mut bytes)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

impl SessionService {
    /// Goes on with another account of the same CLI: its CLI gets the conversation and resumes it
    /// with the next message. When there is no file to copy, a chat starts a new conversation with
    /// its history as text; a chat open as a terminal is refused (nothing changes). `left` is only
    /// shown. Never during a turn.
    pub async fn switch_account(
        &self,
        session_id: Uuid,
        account_id: Uuid,
        left: Option<f64>,
        home: &Path,
    ) -> Result<(), ServiceError> {
        let session =
            sessions::get(&self.db, session_id)?.ok_or(ServiceError::NotFound(session_id))?;
        let get = |id| accounts::get(&self.db, id)?.ok_or(ServiceError::NotFound(id));
        let (old, new) = (get(session.account_id)?, get(account_id)?);
        if new.client != session.client || new.host() != old.host() {
            return Err(ServiceError::NotFound(account_id));
        }
        if self.is_working(session_id) {
            return Err(ServiceError::Busy(session_id));
        }
        // A chat open as a terminal has no process of the chat's to stop.
        let terminal = self.in_cli.lock().unwrap().contains_key(&session_id);
        if !terminal {
            self.stop_fully(session_id).await?;
        }
        let id = match &session.cli_session_id {
            Some(id) => Some(id.clone()),
            None => sessions::fork_from(&self.db, session_id)?,
        };
        let copied = match (id, history_dir(&old, home), history_dir(&new, home)) {
            (Some(id), Some(from), Some(to)) => {
                tokio::task::spawn_blocking(move || carry(&from, &to, &id))
                    .await
                    .is_ok_and(|r| r.unwrap_or(false))
            }
            _ => false,
        };
        if !copied {
            if terminal || session.mode == SessionMode::Cli {
                return Err(ServiceError::NoCopy);
            }
            sessions::set_cli_session_id(&self.db, session_id, None)?;
            sessions::set_fork_from(&self.db, session_id, None)?;
            sessions::set_local(&self.db, session_id, Local::ForkAt, None)?;
            sessions::set_local(&self.db, session_id, Local::CliPoint, None)?;
            sessions::set_local(&self.db, session_id, Local::Recap, Some("1"))?;
        }
        sessions::set_account(&self.db, session_id, account_id)?;
        let e = AgentEvent::AccountSwitched {
            account: new.name,
            left,
        };
        messages::append(&self.db, session_id, "system", &e)?;
        self.tell(session_id, &e);
        Ok(())
    }

    /// The limit a chat open as a terminal stopped at since then (Unix ms), read from its
    /// conversation file.
    pub fn cli_limit(
        &self,
        session_id: Uuid,
        since: f64,
        home: &Path,
    ) -> Result<Option<AgentEvent>, ServiceError> {
        let session =
            sessions::get(&self.db, session_id)?.ok_or(ServiceError::NotFound(session_id))?;
        let account = accounts::get(&self.db, session.account_id)?
            .ok_or(ServiceError::NotFound(session.account_id))?;
        let (Some(id), Some(dir)) = (session.cli_session_id, history_dir(&account, home)) else {
            return Ok(None);
        };
        Ok(find(&dir, &id)
            .and_then(|file| tail(&dir.join(file), TAIL).ok())
            .and_then(|text| limit_at_end(&text, since, Utc::now())))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_conversation_is_copied_with_its_folder_and_nothing_else() {
        let dir = tempfile::tempdir().unwrap();
        let (a, b) = (dir.path().join("a"), dir.path().join("b"));
        let project = a.join("-Users-x-José");
        std::fs::create_dir_all(project.join("id-1/subagents")).unwrap();
        std::fs::write(project.join("id-1.jsonl"), "one").unwrap();
        std::fs::write(project.join("id-1/subagents/s.jsonl"), "sub").unwrap();
        std::fs::write(project.join("id-2.jsonl"), "other").unwrap();
        assert!(carry(&a, &b, "id-1").unwrap());
        let copied = b.join("-Users-x-José");
        assert_eq!(
            std::fs::read_to_string(copied.join("id-1.jsonl")).unwrap(),
            "one"
        );
        assert!(copied.join("id-1/subagents/s.jsonl").exists());
        assert!(!copied.join("id-2.jsonl").exists());
        // Back again later: the newer copy replaces the old one.
        std::fs::write(copied.join("id-1.jsonl"), "one two").unwrap();
        assert!(carry(&b, &a, "id-1").unwrap());
        assert_eq!(
            std::fs::read_to_string(project.join("id-1.jsonl")).unwrap(),
            "one two"
        );
        assert!(!carry(&a, &b, "gone").unwrap());
        assert!(!carry(&a, &b, "../id-1").unwrap());
    }

    #[test]
    fn a_codex_rollout_is_found_by_its_id() {
        let dir = tempfile::tempdir().unwrap();
        let day = dir.path().join("2026/12/22");
        std::fs::create_dir_all(&day).unwrap();
        std::fs::write(day.join("rollout-2026-12-22T10-00-00-abc-1.jsonl"), "").unwrap();
        let found = find(dir.path(), "abc-1").unwrap();
        assert!(found.ends_with("rollout-2026-12-22T10-00-00-abc-1.jsonl"));
        assert_eq!(find(dir.path(), "abc-2"), None);
    }

    #[test]
    fn a_conversation_that_ends_at_a_limit() {
        let now = Utc::now();
        let ago = |min: i64| (now - chrono::Duration::minutes(min)).to_rfc3339();
        let limit = |min| {
            format!(
                r#"{{"type":"assistant","error":"rate_limit","isApiErrorMessage":true,"timestamp":"{}","message":{{"content":[{{"type":"text","text":"You've hit your session limit · resets 3pm"}}]}}}}"#,
                ago(min)
            )
        };
        let codex = format!(
            r#"{{"timestamp":"{}","type":"event_msg","payload":{{"type":"error","message":"You've hit your usage limit.","codex_error_info":"usage_limit_exceeded"}}}}"#,
            ago(1)
        );
        let after = r#"{"type":"system","subtype":"turn_duration"}"#;
        let said = r#"{"type":"user","message":{"content":"go on"}}"#;
        let since = (now.timestamp_millis() - 10 * 60_000) as f64;
        let hit = |t: &str| limit_at_end(t, since, now).is_some();
        // The first line may be cut in half.
        assert!(hit(&format!("ge\":1}}\n{said}\n{}\n{after}", limit(1))));
        assert!(hit(&codex));
        assert!(!hit(&format!("{}\n{said}", limit(1))), "went on");
        assert!(!hit(&limit(60)), "a past limit");
        // Talk about limits is not a limit.
        assert!(!hit(
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"You've hit your session limit"}]}}"#
        ));
    }
}
