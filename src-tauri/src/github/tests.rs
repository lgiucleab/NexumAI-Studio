//! Tests of what is read from gh's JSON.

use super::*;

/// One pull request in gh's JSON.
fn pr(state: &str, draft: bool, checks: &str) -> PrInfo {
    read_pr(
        &serde_json::from_str(&format!(
            r#"{{"number":42,"url":"https://github.com/o/r/pull/42","title":"T","baseRefName":"main","state":"{state}","isDraft":{draft},"statusCheckRollup":{checks}}}"#
        ))
        .unwrap(),
    )
    .unwrap()
}

#[test]
fn a_pull_request_has_a_state_and_its_checks_together() {
    let ok = r#"[{"name":"a","status":"COMPLETED","conclusion":"SUCCESS"},{"context":"b","state":"SUCCESS"}]"#;
    let open = pr("OPEN", false, ok);
    assert_eq!(
        (open.number, open.state, open.checks),
        (42, PrState::Open, Checks::Passing)
    );
    assert_eq!((open.title.as_str(), open.base.as_str()), ("T", "main"));
    assert_eq!(pr("OPEN", true, "[]").state, PrState::Draft);
    assert_eq!(pr("OPEN", true, "[]").checks, Checks::None);
    assert_eq!(pr("MERGED", false, ok).state, PrState::Merged);
    let running = r#"[{"name":"a","status":"IN_PROGRESS","conclusion":""},{"name":"b","status":"COMPLETED","conclusion":"SUCCESS"}]"#;
    assert_eq!(pr("OPEN", false, running).checks, Checks::Pending);
    let failed = r#"[{"name":"a","status":"IN_PROGRESS","conclusion":""},{"name":"b","status":"COMPLETED","conclusion":"FAILURE"}]"#;
    assert_eq!(pr("OPEN", false, failed).checks, Checks::Failing);
}

#[test]
fn a_check_that_ran_again_counts_as_it_went_last() {
    let job = "https://github.com/o/r/actions/runs/1/job/2";
    let runs = pr(
        "OPEN",
        false,
        &format!(
            r#"[{{"name":"test","workflowName":"CI","status":"COMPLETED","conclusion":"FAILURE","startedAt":"2026-12-22T10:00:00Z","completedAt":"2026-12-22T10:02:14Z"}},
                {{"name":"test","workflowName":"CI","status":"COMPLETED","conclusion":"SUCCESS","detailsUrl":"{job}","startedAt":"2026-12-22T11:00:00Z","completedAt":"0001-01-01T00:00:00Z"}},
                {{"name":"test","workflowName":"Other","status":"COMPLETED","conclusion":"SKIPPED"}}]"#
        ),
    )
    .runs;
    assert_eq!(runs.len(), 2);
    assert_eq!(runs[0].state, Checks::Passing);
    assert!(runs[0].job && runs[0].completed_at.is_none());
    assert_eq!((runs[1].state, runs[1].job), (Checks::None, false));
}

#[test]
fn a_fork_s_branch_is_not_one_of_ours() {
    let one = |fork: bool| {
        format!(
            r#"{{"number":1,"url":"u","state":"OPEN","headRefName":"fix","isCrossRepository":{fork}}}"#
        )
    };
    let list = read_list(&format!("[{},{}]", one(true), one(false)));
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].branch, "fix");
    assert!(read_list("no pull requests").is_empty());
}
