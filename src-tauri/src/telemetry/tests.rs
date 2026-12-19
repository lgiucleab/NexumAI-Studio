//! Tests for the telemetry module: what may be sent, when, and in what shape.

use super::*;
use serde_json::json;
use std::sync::{Arc, Mutex};

/// A telemetry instance in a temp folder that records what it would send.
fn open(
    key: Option<&'static str>,
    blocked: Option<&'static str>,
) -> (Telemetry, Arc<Mutex<Vec<Value>>>, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let sent = Arc::new(Mutex::new(vec![]));
    let into = sent.clone();
    let t = Telemetry::open(
        dir.path(),
        key,
        blocked,
        Box::new(move |body| into.lock().unwrap().push(body)),
    );
    (t, sent, dir)
}

#[test]
fn nothing_is_sent_until_the_user_turns_it_on() {
    let (t, sent, _dir) = open(Some("phc_test"), None);
    assert!(!t.status().enabled);
    t.track(Event::AppOpened);
    assert!(sent.lock().unwrap().is_empty());
}

#[test]
fn turning_it_on_sends_the_opt_in_then_events_with_the_common_properties() {
    let (t, sent, _dir) = open(Some("phc_test"), None);
    t.set_enabled(true);
    t.track(Event::MessageSent {
        agent_kind: ClientKind::Codex,
    });
    let sent = sent.lock().unwrap();
    assert_eq!(sent.len(), 2);
    assert_eq!(sent[0]["event"], "telemetry_opted_in");
    let body = &sent[1];
    assert_eq!(body["api_key"], "phc_test");
    assert_eq!(body["event"], "message_sent");
    let id = t.status().install_id;
    assert_eq!(body["distinct_id"], id.as_str());
    let p = &body["properties"];
    assert_eq!(p["agent_kind"], "codex");
    assert_eq!(p["install_id"], id.as_str());
    assert_eq!(p["$geoip_disable"], true);
    assert_eq!(p["$process_person_profile"], false);
    for key in [
        "app_version",
        "platform",
        "arch",
        "os_release",
        "session_id",
    ] {
        assert!(p[key].as_str().is_some_and(|v| !v.is_empty()), "{key}");
    }
}

#[test]
fn turning_it_off_sends_nothing_more_not_even_a_goodbye() {
    let (t, sent, _dir) = open(Some("phc_test"), None);
    t.set_enabled(true);
    t.set_enabled(false);
    t.track(Event::AppOpened);
    assert_eq!(sent.lock().unwrap().len(), 1, "only the opt-in");
}

#[test]
fn without_a_key_or_when_the_environment_blocks_it_nothing_is_sent() {
    for (key, blocked) in [(None, None), (Some("phc_test"), Some("DO_NOT_TRACK"))] {
        let (t, sent, _dir) = open(key, blocked);
        t.set_enabled(true);
        t.track(Event::AppOpened);
        assert!(sent.lock().unwrap().is_empty());
        let s = t.status();
        assert!(!s.available);
        assert_eq!(s.blocked_by.as_deref(), blocked);
    }
}

#[test]
fn the_choice_and_the_id_are_kept_and_reset_makes_a_new_id() {
    let (t, _sent, dir) = open(Some("phc_test"), None);
    t.set_enabled(true);
    let first = t.status().install_id;
    assert_eq!(first.len(), 36);
    let again = Telemetry::open(dir.path(), Some("phc_test"), None, Box::new(|_| {}));
    assert_eq!(again.status().install_id, first);
    assert!(again.status().enabled);
    again.reset_id();
    assert_ne!(again.status().install_id, first);
}

#[test]
fn the_environment_can_block_it() {
    let env = |pairs: &'static [(&'static str, &'static str)]| {
        move |k: &str| {
            pairs
                .iter()
                .find(|(n, _)| *n == k)
                .map(|(_, v)| v.to_string())
        }
    };
    assert_eq!(blocked_by(env(&[])), None);
    assert_eq!(
        blocked_by(env(&[("DO_NOT_TRACK", "1")])),
        Some("DO_NOT_TRACK")
    );
    assert_eq!(blocked_by(env(&[("DO_NOT_TRACK", "0")])), None);
    assert_eq!(
        blocked_by(env(&[("NEXUM_TELEMETRY_DISABLED", "true")])),
        Some("NEXUM_TELEMETRY_DISABLED")
    );
    // Any CI marker, even a build number, turns it off.
    assert_eq!(
        blocked_by(env(&[("GITHUB_ACTIONS", "true")])),
        Some("GITHUB_ACTIONS")
    );
    assert_eq!(blocked_by(env(&[("BUILDKITE_BUILD_NUMBER", "12")])), None);
    assert_eq!(blocked_by(env(&[("CI", "")])), None);
}

#[test]
fn events_are_strict_and_carry_no_free_text() {
    let parse = |v: Value| serde_json::from_value::<Event>(v);
    assert!(parse(json!({"event": "pane_split", "properties": {"panes": 3}})).is_ok());
    // Unknown events, extra keys and free strings are refused.
    assert!(parse(json!({"event": "prompt_text", "properties": {}})).is_err());
    assert!(
        parse(
            json!({"event": "message_sent", "properties": {"agent_kind": "claude", "text": "hi"}})
        )
        .is_err()
    );
    assert!(parse(json!({"event": "setting_changed", "properties": {"setting": "theme", "value": "/Users/x"}})).is_err());
    assert!(parse(json!({"event": "setting_changed", "properties": {"setting": "language", "value": "zh-Hant"}})).is_ok());
    // Out-of-range counts are dropped, not sent.
    let (t, sent, _dir) = open(Some("phc_test"), None);
    t.set_enabled(true);
    t.track(Event::PaneSplit { panes: 9 });
    assert_eq!(sent.lock().unwrap().len(), 1);
}

#[test]
fn a_burst_is_capped() {
    let (t, sent, _dir) = open(Some("phc_test"), None);
    t.set_enabled(true);
    for _ in 0..500 {
        t.track(Event::AppOpened);
    }
    assert_eq!(sent.lock().unwrap().len(), BURST_CAP);
}

#[test]
fn error_messages_become_categories() {
    assert_eq!(
        ErrorClass::of("Please run /login: not signed in"),
        ErrorClass::SignIn
    );
    assert_eq!(
        ErrorClass::of("You've hit your usage limit"),
        ErrorClass::Limit
    );
    assert_eq!(
        ErrorClass::of("connection refused (os error 61)"),
        ErrorClass::Network
    );
    assert_eq!(ErrorClass::of("something odd"), ErrorClass::Other);
    // Words that only contain a keyword stay "other".
    assert_eq!(
        ErrorClass::of("failed to generate the author list"),
        ErrorClass::Other
    );
}
