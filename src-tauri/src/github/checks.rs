//! A pull request's checks: what gh says of each, the log of one that failed, and running it again.

use super::gh;
use crate::git::GitError;
use serde::Serialize;
use std::path::Path;

/// The state of one check, or of all of them together.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Checks {
    /// There are none; for a single check, it was skipped.
    None,
    Pending,
    Passing,
    Failing,
}

/// One check of a pull request.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CheckRun {
    pub name: String,
    pub workflow: Option<String>,
    pub state: Checks,
    /// Its page: a GitHub Actions job, or another service's.
    pub url: Option<String>,
    /// Whether it is a GitHub Actions job, which has a log and can run again.
    pub job: bool,
    /// RFC 3339, when it ended.
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
}

/// gh's `statusCheckRollup`: check runs (status and conclusion) and commit statuses (state). A
/// check that ran again is listed once, as it went last.
pub(super) fn read(rollup: &serde_json::Value) -> Vec<CheckRun> {
    let mut runs: Vec<CheckRun> = Vec::new();
    for c in rollup.as_array().into_iter().flatten() {
        let text = |key: &str| {
            // gh writes a missing time as year 1.
            c[key]
                .as_str()
                .filter(|s| !s.is_empty() && !s.starts_with("0001-"))
                .map(str::to_string)
        };
        let url = text("detailsUrl").or(text("targetUrl"));
        let run = CheckRun {
            name: text("name").or(text("context")).unwrap_or_default(),
            workflow: text("workflowName"),
            state: outcome(c),
            job: url.as_deref().is_some_and(|u| Job::read(u).is_some()),
            url,
            started_at: text("startedAt"),
            completed_at: text("completedAt"),
        };
        let same = |r: &&mut CheckRun| r.name == run.name && r.workflow == run.workflow;
        match runs.iter_mut().find(same) {
            Some(old) if old.started_at <= run.started_at => *old = run,
            Some(_) => {}
            None => runs.push(run),
        }
    }
    runs
}

/// How one check stands.
fn outcome(c: &serde_json::Value) -> Checks {
    if c["status"].as_str().is_some_and(|s| s != "COMPLETED") {
        return Checks::Pending;
    }
    let end = c["conclusion"].as_str().or(c["state"].as_str());
    match end.unwrap_or_default() {
        "SUCCESS" => Checks::Passing,
        "SKIPPED" | "NEUTRAL" | "STALE" => Checks::None,
        "FAILURE" | "ERROR" | "CANCELLED" | "TIMED_OUT" | "ACTION_REQUIRED" | "STARTUP_FAILURE" => {
            Checks::Failing
        }
        _ => Checks::Pending,
    }
}

/// All of them together: one that failed, else one that still runs, else they passed.
pub(super) fn roll_up(runs: &[CheckRun]) -> Checks {
    let any = |state| runs.iter().any(|r| r.state == state);
    if any(Checks::Failing) {
        Checks::Failing
    } else if any(Checks::Pending) {
        Checks::Pending
    } else if runs.is_empty() {
        Checks::None
    } else {
        Checks::Passing
    }
}

/// A GitHub Actions job, from its page's address.
#[derive(Debug, PartialEq)]
struct Job {
    /// `host/owner/name`, as gh's `-R` takes it.
    repo: String,
    host: String,
    /// `owner/name`.
    path: String,
    id: String,
}

impl Job {
    /// `https://host/owner/name/actions/runs/1/job/2`; anything else is not one.
    fn read(url: &str) -> Option<Self> {
        let rest = url.strip_prefix("https://")?;
        let rest = rest.split(['?', '#']).next()?;
        let parts: Vec<&str> = rest.split('/').collect();
        let [host, owner, name, "actions", "runs", run, "job", id] = parts[..] else {
            return None;
        };
        let number = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
        let word = |s: &str| {
            let plain = |b: u8| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.');
            !s.is_empty() && !s.starts_with(['-', '.']) && s.bytes().all(plain)
        };
        let good = number(run) && number(id) && [host, owner].into_iter().all(word);
        // A repository may be called `.github`.
        (good && word(name.trim_start_matches('.'))).then(|| Self {
            repo: format!("{host}/{owner}/{name}"),
            host: host.to_string(),
            path: format!("{owner}/{name}"),
            id: id.to_string(),
        })
    }

    /// The job at `url`, or why there is none.
    fn at(url: &str) -> Result<Self, GitError> {
        Self::read(url).ok_or_else(|| GitError::Failed(format!("not a GitHub Actions job: {url}")))
    }
}

/// The log of the failed steps of the job at `url`, cut to its end.
pub async fn log(dir: &Path, url: &str) -> Result<String, GitError> {
    let job = Job::at(url)?;
    let view = ["run", "view", "--job", &job.id, "--log-failed", "-R"];
    let text = match gh(dir, &[&view[..], &[&job.repo]].concat()).await {
        Ok(text) if !text.trim().is_empty() => text,
        // While other jobs of the run go on gh has no log yet, but GitHub has this job's.
        _ => {
            let path = format!("repos/{}/actions/jobs/{}/logs", job.path, job.id);
            let api = ["api", "--hostname", &job.host, &path];
            // Newer versions of gh want to be told that colors are fine; older don't know the flag.
            match gh(dir, &[&api[..], &["--allow-escape-sequences"]].concat()).await {
                Err(GitError::Failed(e)) if e.contains("unknown flag") => gh(dir, &api).await?,
                other => other?,
            }
        }
    };
    Ok(excerpt(&text))
}

/// Runs the job at `url` again.
pub async fn rerun(dir: &Path, url: &str) -> Result<(), GitError> {
    let job = Job::at(url)?;
    let args = ["run", "rerun", "--job", &job.id, "-R", &job.repo];
    gh(dir, &args).await.map(|_| ())
}

/// How much of a log is kept: its last lines, where a failure is told.
const LINES: usize = 200;
const BYTES: usize = 32 * 1024;

/// The end of a log, without each line's job, step and time, colors and control characters.
fn excerpt(log: &str) -> String {
    let lines: Vec<String> = log.lines().map(clean).collect();
    let from = lines.len().saturating_sub(LINES);
    let text = lines[from..].join("\n");
    let mut cut = text.len().saturating_sub(BYTES);
    while !text.is_char_boundary(cut) {
        cut += 1;
    }
    text[cut..].trim_matches('\n').to_string()
}

/// One line of a log: `job⇥step⇥time text` (gh) or `time text` (GitHub).
fn clean(line: &str) -> String {
    let mut parts = line.splitn(3, '\t');
    let text = match (parts.next(), parts.next(), parts.next()) {
        (Some(_), Some(_), Some(text)) if stamped(text) => text,
        _ => line,
    };
    let text = if stamped(text) {
        text.trim_start_matches('\u{feff}')
            .split_once(' ')
            .map_or("", |(_, rest)| rest)
    } else {
        text
    };
    crate::market::opencode::strip_ansi(text)
        .replace("##[error]", "")
        .chars()
        .filter(|c| !c.is_control() || *c == '\t')
        .collect()
}

/// Whether it starts with a time such as `2026-12-22T10:00:00.1234567Z`.
fn stamped(text: &str) -> bool {
    let b = text.trim_start_matches('\u{feff}').as_bytes();
    b.len() >= 20 && b[4] == b'-' && b[10] == b'T' && b[..4].iter().all(u8::is_ascii_digit)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_job_s_own_page_is_one() {
        let url = "https://github.com/o/.github/actions/runs/12/job/34?pr=5";
        let job = Job::read(url).unwrap();
        assert_eq!(
            (job.repo.as_str(), job.id.as_str()),
            ("github.com/o/.github", "34")
        );
        for bad in [
            "https://ci.example.com/build/1",
            "http://github.com/o/r/actions/runs/1/job/2",
            "https://github.com/-x/r/actions/runs/1/job/2",
            "https://github.com/o/../actions/runs/1/job/2",
            "https://github.com/o/r/actions/runs/1/job/--web",
            "https://github.com/o/r/actions/runs/1/job/",
        ] {
            assert_eq!(Job::read(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_log_keeps_its_end_and_loses_its_noise() {
        let gh = "test\tRun tests\t2026-12-22T10:00:00.1234567Z \u{1b}[31mFAIL\u{1b}[0m a.ts\n\
                  test\tRun tests\t\u{feff}2026-12-22T10:00:01.1234567Z ##[error]Process completed\n";
        assert_eq!(excerpt(gh), "FAIL a.ts\nProcess completed");
        // GitHub's own; a tab in the text is not a column.
        let api = "2026-12-22T10:00:00.1234567Z a\tb\tc\n2026-12-22T10:00:00.1234567Z \nplain";
        assert_eq!(excerpt(api), "a\tb\tc\n\nplain");
        let long: String = (0..500).map(|i| format!("line {i}\n")).collect();
        let kept = excerpt(&long);
        assert!(kept.starts_with("line 300\n") && kept.ends_with("line 499"));
        assert!(excerpt(&"é".repeat(40_000)).len() <= BYTES);
    }
}
