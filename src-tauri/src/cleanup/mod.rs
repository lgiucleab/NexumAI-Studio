//! Worktree cleanup (Phase 4 §6.1.7): which worktrees may go and why. The rules follow Orca's
//! cleanup policy (MIT, Copyright (c) 2026 Lovecast Inc.): all off at first, and nothing pinned,
//! in use, uncommitted or not pushed is ever removed by a rule. Removing a worktree archives
//! its chats: the conversation stays.

pub mod commands;

use crate::git::{self, GitError, READ_TIMEOUT, branches, compare, leftover};
use crate::projects::repos::{self, Checkout};
use crate::projects::{self, Project, hooks};
use crate::sessions::service::{ServiceError, SessionService};
use crate::sessions::{self, Session, SessionStatus};
use crate::ssh::place;
use crate::storage::{Db, StorageError, now_ms};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use uuid::Uuid;

/// One day, in milliseconds.
const DAY: i64 = 24 * 60 * 60 * 1000;
/// Orca's limits for a rule's days.
const DAYS: std::ops::RangeInclusive<u32> = 1..=3650;
/// How many automatic removals the activity list keeps.
const LOG: u32 = 20;

/// Why a rule removes a worktree.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Rule {
    /// Its branch is already in the base branch.
    Merged,
    /// No commits or edits since it was made.
    Unchanged,
    /// No activity for a while.
    Inactive,
}

/// Which worktrees are removed automatically.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct CleanupRules {
    pub merged: bool,
    pub unchanged: bool,
    pub unchanged_days: u32,
    pub inactive: bool,
    pub inactive_days: u32,
    /// Also keep a worktree that has files git ignores.
    pub keep_ignored: bool,
}

impl Default for CleanupRules {
    fn default() -> Self {
        Self {
            merged: false,
            unchanged: false,
            unchanged_days: 1,
            inactive: false,
            inactive_days: 30,
            keep_ignored: false,
        }
    }
}

impl CleanupRules {
    /// The rules with their days within limits.
    fn clamped(mut self) -> Self {
        let fit = |d: u32| d.clamp(*DAYS.start(), *DAYS.end());
        self.unchanged_days = fit(self.unchanged_days);
        self.inactive_days = fit(self.inactive_days);
        self
    }

    /// Whether any rule is on.
    fn any(&self) -> bool {
        self.merged || self.unchanged || self.inactive
    }
}

/// Which rules a project follows.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ProjectCleanup {
    /// The app's.
    #[default]
    Follow,
    Off,
    /// Its own.
    Custom,
}

/// A chat's worktree and what cleaning it up would mean.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    /// The newest chat that works in it.
    pub session_id: Uuid,
    pub project_id: Uuid,
    pub title: String,
    /// The newest activity of its chats (Unix ms).
    pub active_at: i64,
    /// Changes that exist nowhere else: files not committed, and commits on no branch.
    pub changes: u32,
    /// Commits neither pushed nor in the base.
    pub unpushed: u32,
    /// It had commits, and they are all in the base.
    pub merged: bool,
    /// No commits and no edits.
    pub untouched: bool,
    /// A pinned chat, a running agent or a terminal is in it.
    pub in_use: bool,
    /// The rules, of those asked about, that would remove it.
    pub rules: Vec<Rule>,
}

/// Removals a rule made in one run.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Removal {
    pub at: i64,
    pub rule: Rule,
    pub removed: u32,
    pub bytes: u64,
}

/// The app's rules.
pub fn rules(db: &Db) -> Result<CleanupRules, StorageError> {
    let json: Option<String> = db.with(|c| {
        c.query_row("SELECT rules FROM cleanup_rules", [], |r| r.get(0))
            .optional()
    })?;
    // Unreadable rules (a newer app's shape) are all off: nothing is removed by mistake.
    Ok(json
        .and_then(|j| serde_json::from_str::<CleanupRules>(&j).ok())
        .unwrap_or_default()
        .clamped())
}

/// Saves the app's rules.
pub fn save_rules(db: &Db, rules: CleanupRules) -> Result<(), StorageError> {
    let json = serde_json::to_string(&rules.clamped()).expect("rules serialize");
    db.with(|c| {
        c.execute(
            "INSERT INTO cleanup_rules (id, rules) VALUES (1, ?1)
             ON CONFLICT(id) DO UPDATE SET rules = excluded.rules",
            [json],
        )
    })?;
    Ok(())
}

/// What the rules removed, newest first.
pub fn log(db: &Db) -> Result<Vec<Removal>, StorageError> {
    db.with(|c| {
        c.prepare("SELECT at, rule, removed, bytes FROM cleanup_log ORDER BY id DESC LIMIT ?1")?
            .query_map([LOG], |r| {
                Ok(Removal {
                    at: r.get(0)?,
                    rule: crate::storage::enum_from(&r.get::<_, String>(1)?)?,
                    removed: r.get(2)?,
                    bytes: r.get::<_, i64>(3)?.max(0) as u64,
                })
            })?
            .collect()
    })
}

/// Records one run's removals by `rule`.
fn record(db: &Db, rule: Rule, removed: u32, bytes: u64) -> Result<(), StorageError> {
    let bytes = i64::try_from(bytes).unwrap_or(i64::MAX);
    db.tx(|c| {
        c.execute(
            "INSERT INTO cleanup_log (at, rule, removed, bytes) VALUES (?1, ?2, ?3, ?4)",
            params![now_ms(), crate::storage::enum_text(&rule), removed, bytes],
        )?;
        c.execute(
            "DELETE FROM cleanup_log WHERE id <= (SELECT MAX(id) FROM cleanup_log) - ?1",
            [LOG],
        )?;
        Ok(())
    })
}

/// The rules in force for a project; `None` when cleanup is off for it.
fn rules_for(
    db: &Db,
    project: Uuid,
    app: &CleanupRules,
) -> Result<Option<CleanupRules>, StorageError> {
    let s = hooks::settings(db, project)?;
    Ok(match s.cleanup {
        ProjectCleanup::Follow => Some(app.clone()),
        ProjectCleanup::Off => None,
        ProjectCleanup::Custom => Some(s.cleanup_rules.clamped()),
    })
}

/// One worktree and every chat that works in it, the newest first.
#[derive(Debug, Clone)]
pub struct Shared {
    /// Its worktree, or one per repository of a task folder.
    pub checkouts: Vec<Checkout>,
    pub path: PathBuf,
    pub branch: String,
    pub chats: Vec<Session>,
}

impl Shared {
    /// The newest activity of its chats (Unix ms).
    fn active_at(&self) -> i64 {
        let at = |s: &Session| s.last_activity_at.unwrap_or(s.created_at);
        self.chats.iter().map(at).max().unwrap_or_default()
    }
}

/// The worktrees of `project`'s chats that are on this computer.
pub fn worktrees(db: &Db, project: &Project) -> Result<Vec<Shared>, StorageError> {
    let Some(repo) = &project.path else {
        return Ok(Vec::new());
    };
    let mut found: Vec<Shared> = Vec::new();
    // Never another tool's.
    for s in sessions::list(db, project.id)?
        .into_iter()
        .filter(|s| !s.outside)
    {
        let (Some(path), Some(branch)) = (s.worktree_path.clone(), s.branch.clone()) else {
            continue;
        };
        match found.iter_mut().find(|w| w.path == path) {
            Some(w) => w.chats.push(s),
            None if path.exists() => found.push(Shared {
                checkouts: repos::checkouts(db, &s, repo)?,
                path,
                branch,
                chats: vec![s],
            }),
            None => {}
        }
    }
    for w in &mut found {
        w.chats
            .sort_by_key(|s| std::cmp::Reverse(s.last_activity_at.unwrap_or(s.created_at)));
    }
    Ok(found)
}

/// Whether the worktree at `path` has files git ignores; a link is not one (its file is elsewhere).
async fn has_ignored(path: &Path) -> Result<bool, GitError> {
    let args = [
        "ls-files",
        "-z",
        "--others",
        "--ignored",
        "--exclude-standard",
        "--directory",
    ];
    let out = git::run(path, &args, READ_TIMEOUT).await?;
    Ok(out
        .split('\0')
        .filter(|f| !f.is_empty())
        .any(|f| !path.join(f.trim_end_matches('/')).is_symlink()))
}

/// What one checkout has that would be lost or is not merged.
#[derive(Debug, Default)]
struct Work {
    /// Files not committed, and commits no branch has.
    changes: u32,
    unpushed: u32,
    /// Everything on its branch is in a base.
    merged: bool,
    /// Its branch has moved since it was made.
    moved: bool,
}

/// Looks at one checkout, whose branch is `branch`.
async fn work(c: &Checkout, branch: &str) -> Result<Work, GitError> {
    // Without its `.git` file a folder counts as part of whatever repository is above it (a home
    // folder kept in git): what git says there is not about this one.
    let at = compare::prefix(&c.path).await?;
    if !at.is_empty() && at != compare::prefix(&c.repo).await? {
        return Err(GitError::NotRepo);
    }
    let status = git::status(&c.path).await?.ok_or(GitError::NotRepo)?;
    let bases = leftover::bases(&c.repo, c.base.as_deref(), c.default.as_deref()).await;
    let head = branches::commit_of(&c.path, "HEAD").await;
    let tip = branches::commit_of(&c.repo, &format!("refs/heads/{branch}")).await;
    let (mut unpushed, mut merged, mut moved) = (0, false, false);
    if let Some(tip) = &tip {
        moved = leftover::moved(&c.repo, branch, tip).await;
        merged = leftover::merged(&c.repo, tip, &bases).await?;
        if !merged {
            unpushed = leftover::ahead(&c.repo, &[tip], &bases, true).await?;
        }
    }
    // The agent may have left the worktree on another branch, or on none.
    let mut loose = 0;
    if let Some(head) = head.as_deref().filter(|h| Some(*h) != tip.as_deref()) {
        moved = true;
        unpushed += leftover::ahead(&c.repo, &[head], &bases, true).await?;
        let args = [
            "rev-list",
            "--count",
            head,
            "--not",
            "--branches",
            "--tags",
            "--remotes",
        ];
        let out = git::run(&c.repo, &args, READ_TIMEOUT).await?;
        loose = out.trim().parse().unwrap_or(1);
    }
    Ok(Work {
        changes: status.files.len() as u32 + loose,
        unpushed,
        merged,
        moved,
    })
}

/// Looks at a worktree and says which of `rules` would remove it. `up` says whether an agent or
/// a terminal runs in it.
pub async fn look(
    w: &Shared,
    rules: Option<&CleanupRules>,
    up: bool,
) -> Result<Worktree, GitError> {
    let mut all = Work {
        merged: true,
        ..Default::default()
    };
    let mut ignored = false;
    let made_from = w.chats.iter().find_map(|s| s.base.as_ref());
    for c in &w.checkouts {
        let mut c = c.clone();
        c.base = c.base.or_else(|| made_from.cloned());
        let one = work(&c, &w.branch).await?;
        all.changes += one.changes;
        all.unpushed += one.unpushed;
        all.merged &= one.merged;
        all.moved |= one.moved;
        ignored |= rules.is_some_and(|r| r.keep_ignored && r.any()) && has_ignored(&c.path).await?;
    }
    let members: Vec<PathBuf> = w.checkouts.iter().map(|c| c.path.clone()).collect();
    if members != [w.path.clone()] {
        all.changes += repos::loose_work(&w.path, &members);
    }
    let first = &w.chats[0];
    let mut found = Worktree {
        session_id: first.id,
        project_id: first.project_id,
        title: first.title.clone(),
        active_at: w.active_at(),
        changes: all.changes,
        unpushed: all.unpushed,
        merged: all.merged && all.moved,
        untouched: !all.moved && all.changes == 0,
        in_use: up
            || w.chats
                .iter()
                .any(|s| s.pinned || s.status == SessionStatus::Running),
        rules: Vec::new(),
    };
    if let Some(r) = rules {
        let kept = found.in_use || found.changes > 0 || found.unpushed > 0 || ignored;
        if !kept {
            let idle = |days: u32| now_ms() - found.active_at >= i64::from(days) * DAY;
            let all = [
                (Rule::Merged, r.merged && found.merged),
                (
                    Rule::Unchanged,
                    r.unchanged && found.untouched && idle(r.unchanged_days),
                ),
                (Rule::Inactive, r.inactive && idle(r.inactive_days)),
            ];
            found.rules = all
                .into_iter()
                .filter(|(_, on)| *on)
                .map(|(r, _)| r)
                .collect();
        }
    }
    Ok(found)
}

/// Which of the chats `ids`, deleted together with their worktrees, would lose work that exists
/// nowhere else, and how many changes (`None`: git can't tell). A worktree that another chat
/// shares stays, so it loses nothing.
pub async fn losing(
    service: &SessionService,
    db: &Db,
    ids: &[Uuid],
) -> Result<Vec<(Uuid, Option<u32>)>, ServiceError> {
    let mut seen: Vec<PathBuf> = Vec::new();
    let mut found = Vec::new();
    for id in ids {
        let s = sessions::get(db, *id)?.ok_or(ServiceError::NotFound(*id))?;
        let (false, Some(path), Some(branch)) = (s.outside, &s.worktree_path, &s.branch) else {
            continue;
        };
        let stays = sessions::list(db, s.project_id)?
            .iter()
            .any(|o| o.worktree_path.as_ref() == Some(path) && !ids.contains(&o.id));
        if stays || seen.contains(path) {
            continue;
        }
        // Only a host that is away can't say.
        if !place::exists(path).await.map_err(|_| GitError::HostAway)? {
            continue;
        }
        seen.push(path.clone());
        let repo = service.repo(s.project_id, place::host(path))?;
        let w = Shared {
            checkouts: repos::checkouts(db, &s, &repo)?,
            path: path.clone(),
            branch: branch.clone(),
            chats: vec![s],
        };
        let changes = look(&w, None, false).await.ok().map(|l| l.changes);
        if changes != Some(0) {
            found.push((*id, changes));
        }
    }
    Ok(found)
}

/// The disk space a folder takes, links not followed.
pub fn disk_size(path: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(path) else {
        return 0;
    };
    entries
        .flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => disk_size(&e.path()),
            Ok(t) if t.is_file() => e.metadata().map_or(0, |m| m.len()),
            _ => 0,
        })
        .sum()
}

/// The projects `project` stands for: that one, or all.
fn projects_of(db: &Db, project: Option<Uuid>) -> Result<Vec<Project>, StorageError> {
    Ok(match project {
        Some(id) => projects::get(db, id)?.into_iter().collect(),
        None => projects::list(db)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::testing::{git, repo_with_commit};
    use crate::git::worktree;
    use crate::storage::test_db;

    /// Every rule on.
    fn every() -> CleanupRules {
        CleanupRules {
            merged: true,
            unchanged: true,
            inactive: true,
            ..Default::default()
        }
    }

    /// A worktree on `nexum/x` with one chat, last active `days` ago.
    async fn shared(days: i64) -> (tempfile::TempDir, tempfile::TempDir, Shared) {
        let (repo, d) = (repo_with_commit(), tempfile::tempdir().unwrap());
        let path = d.path().join("wt");
        worktree::add(repo.path(), &path, "nexum/x").await.unwrap();
        let (_db_dir, db) = test_db();
        let mut chat = crate::sessions::fixture::session(&db);
        chat.last_activity_at = Some(now_ms() - days * DAY - 1000);
        chat.status = SessionStatus::Stopped;
        let w = Shared {
            checkouts: vec![Checkout {
                repo: repo.path().into(),
                path: path.clone(),
                base: None,
                default: None,
            }],
            path,
            branch: "nexum/x".into(),
            chats: vec![chat],
        };
        (repo, d, w)
    }

    /// Commits `file` in `dir`.
    fn commit(dir: &Path, file: &str) {
        std::fs::write(dir.join(file), file).unwrap();
        git(dir, &["add", "-A"]);
        git(dir, &["commit", "-q", "-m", file]);
    }

    #[tokio::test]
    async fn rules_match_only_what_loses_nothing() {
        let (repo, _d, mut w) = shared(40).await;
        let rules = every();
        let see = |w: Shared| {
            let rules = rules.clone();
            async move { look(&w, Some(&rules), false).await.unwrap() }
        };
        // Never used: unchanged and inactive, but not "merged".
        let seen = see(w.clone()).await;
        assert!(seen.untouched && !seen.merged);
        assert_eq!(seen.rules, [Rule::Unchanged, Rule::Inactive]);
        // Too recent for both.
        w.chats[0].last_activity_at = Some(now_ms());
        assert_eq!(see(w.clone()).await.rules, []);
        w.chats[0].last_activity_at = Some(now_ms() - 40 * DAY);
        // An uncommitted file keeps it.
        std::fs::write(w.path.join("new.txt"), "n").unwrap();
        let seen = see(w.clone()).await;
        assert_eq!((seen.changes, seen.rules.len()), (1, 0));
        // So does a commit that is nowhere else.
        commit(&w.path, "new.txt");
        let seen = see(w.clone()).await;
        assert_eq!((seen.changes, seen.unpushed, seen.rules.len()), (0, 1, 0));
        // Merged: it may go, unless pinned or in use.
        git(repo.path(), &["merge", "-q", "--no-edit", "nexum/x"]);
        let seen = see(w.clone()).await;
        assert!(seen.merged && !seen.untouched);
        assert_eq!(seen.rules, [Rule::Merged, Rule::Inactive]);
        assert!(look(&w, Some(&rules), true).await.unwrap().rules.is_empty());
        w.chats[0].pinned = true;
        assert!(see(w).await.rules.is_empty());
    }

    #[tokio::test]
    async fn commits_on_no_branch_count_as_changes() {
        let (_repo, _d, w) = shared(40).await;
        git(&w.path, &["checkout", "-q", "--detach"]);
        commit(&w.path, "loose.txt");
        let seen = look(&w, Some(&every()), false).await.unwrap();
        assert_eq!((seen.changes, seen.rules.len()), (1, 0));
    }

    #[tokio::test]
    async fn ignored_files_keep_it_only_when_asked() {
        let (repo, _d, w) = shared(40).await;
        std::fs::write(repo.path().join(".git/info/exclude"), ".env\n").unwrap();
        std::fs::write(w.path.join(".env"), "A=1").unwrap();
        let mut rules = every();
        assert!(
            !look(&w, Some(&rules), false)
                .await
                .unwrap()
                .rules
                .is_empty()
        );
        rules.keep_ignored = true;
        assert!(
            look(&w, Some(&rules), false)
                .await
                .unwrap()
                .rules
                .is_empty()
        );
    }

    #[test]
    fn rules_and_log_are_kept() {
        let (_d, db) = test_db();
        assert_eq!(rules(&db).unwrap(), CleanupRules::default());
        let mine = CleanupRules {
            merged: true,
            inactive_days: 0,
            ..Default::default()
        };
        save_rules(&db, mine.clone()).unwrap();
        save_rules(&db, mine).unwrap();
        let read = rules(&db).unwrap();
        assert!(read.merged && read.inactive_days == 1);
        for n in 0..LOG + 5 {
            record(&db, Rule::Merged, n, 10).unwrap();
        }
        let log = log(&db).unwrap();
        assert_eq!((log.len() as u32, log[0].removed), (LOG, LOG + 4));
    }

    #[test]
    fn a_project_follows_opts_out_or_has_its_own() {
        let (_d, db) = test_db();
        let project = crate::sessions::fixture::session(&db).project_id;
        let app = every();
        assert_eq!(rules_for(&db, project, &app).unwrap(), Some(app.clone()));
        let mut s = hooks::HookSettings {
            cleanup: ProjectCleanup::Off,
            ..Default::default()
        };
        hooks::save_settings(&db, project, &s).unwrap();
        assert_eq!(rules_for(&db, project, &app).unwrap(), None);
        s.cleanup = ProjectCleanup::Custom;
        hooks::save_settings(&db, project, &s).unwrap();
        assert_eq!(
            rules_for(&db, project, &app).unwrap(),
            Some(CleanupRules::default())
        );
    }
}
