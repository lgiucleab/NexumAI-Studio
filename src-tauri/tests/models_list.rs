//! The models each CLI offers, asked of a fake CLI that answers as the real ones do.

mod common;

use nexum_lib::adapters::models::{ModelList, list};
use nexum_lib::adapters::{AccountRef, ClientKind};
use std::ffi::OsString;

/// Asks `client`, played by the fake CLI with `env`.
async fn ask(client: ClientKind, env: &[(&str, OsString)]) -> Option<ModelList> {
    let account = AccountRef {
        id: uuid::Uuid::now_v7(),
        client,
        config_dir: None,
    };
    let env: Vec<_> = env.iter().map(|(k, v)| ((*k).into(), v.clone())).collect();
    list(&account, Some(&common::fake_cli()), &env)
        .await
        .unwrap()
}

/// Strings, owned.
fn ids(all: &[&str]) -> Vec<String> {
    all.iter().map(|s| (*s).to_string()).collect()
}

#[tokio::test]
async fn claudes_aliases_are_its_newest_models_and_full_ids_its_older_ones() {
    let d = tempfile::tempdir().unwrap();
    let answers = d.path().join("answers.json");
    let models = serde_json::json!({"initialize": {"models": [
        {"value": "default", "resolvedModel": "claude-opus-5-6"},
        {"value": "fable", "resolvedModel": "claude-fable-5-2"},
        {"value": "opus", "resolvedModel": "claude-opus-5-6"},
        {"value": "claude-opus-5-6", "resolvedModel": "claude-opus-5-6"},
        {"value": "claude-opus-5-5", "resolvedModel": "claude-opus-5-5"},
    ]}});
    std::fs::write(&answers, models.to_string()).unwrap();
    let fixture = common::claude_fixture("auth_status_signed_out.json");
    let got = ask(
        ClientKind::Claude,
        &[
            ("FAKE_CLI_CONTROL", answers.into()),
            ("FAKE_CLI_FIXTURE", fixture.into()),
        ],
    )
    .await
    .unwrap();
    assert_eq!(got.main, ids(&["claude-fable-5-2", "claude-opus-5-6"]));
    assert_eq!(got.more, ids(&["claude-opus-5-5"]));
}

/// An older Claude Code lists a new model by its full id while its alias still means the one before.
#[tokio::test]
async fn claudes_newest_of_each_family_is_a_main_one_whatever_the_alias_says() {
    let d = tempfile::tempdir().unwrap();
    let answers = d.path().join("answers.json");
    let models = serde_json::json!({"initialize": {"models": [
        {"value": "opus", "resolvedModel": "claude-opus-5-5"},
        {"value": "haiku", "resolvedModel": "claude-haiku-5-5"},
        {"value": "claude-opus-5-6", "resolvedModel": "claude-opus-5-6"},
        {"value": "claude-haiku-4-5-20251001", "resolvedModel": "claude-haiku-4-5-20251001"},
        {"value": "claude-opus-5", "resolvedModel": "claude-opus-5"},
        {"value": "claude-opus-4-20250514", "resolvedModel": "claude-opus-4-20250514"},
    ]}});
    std::fs::write(&answers, models.to_string()).unwrap();
    let env = [
        ("FAKE_CLI_CONTROL", answers.into()),
        (
            "FAKE_CLI_FIXTURE",
            common::claude_fixture("auth_status_signed_out.json").into(),
        ),
    ];
    let got = ask(ClientKind::Claude, &env).await.unwrap();
    assert_eq!(got.main, ids(&["claude-opus-5-6", "claude-haiku-5-5"]));
    assert_eq!(
        got.more,
        ids(&[
            "claude-opus-5-5",
            "claude-haiku-4-5-20251001",
            "claude-opus-5",
            "claude-opus-4-20250514"
        ])
    );
}

#[tokio::test]
async fn codex_lists_the_newest_of_each_kind_first_and_no_hidden_one() {
    let d = tempfile::tempdir().unwrap();
    let fixture = d.path().join("codex.jsonl");
    std::fs::write(
        &fixture,
        concat!(
            r#"{"id":1,"result":{}}"#,
            "\n",
            r#"{"id":2,"result":{"data":[{"model":"gpt-7-sol"},{"model":"x","hidden":true},{"model":"gpt-6-sol"},{"model":"gpt-6-luna"},{"model":"gpt-5.5"}]}}"#,
            "\n"
        ),
    )
    .unwrap();
    let env = [
        ("FAKE_CLI_MODE", "acp".into()),
        ("FAKE_CLI_FIXTURE", fixture.into()),
    ];
    let got = ask(ClientKind::Codex, &env).await.unwrap();
    assert_eq!(got.main, ids(&["gpt-7-sol", "gpt-6-luna"]));
    assert_eq!(got.more, ids(&["gpt-6-sol", "gpt-5.5"]));
}

#[tokio::test]
async fn the_other_clis_are_not_asked() {
    assert_eq!(ask(ClientKind::Gemini, &[]).await, None);
}

/// The CLIs installed here, asked for real: no message is sent.
#[tokio::test]
#[ignore = "needs Claude Code and Codex"]
async fn spike_the_installed_clis_list_their_models() {
    for client in [ClientKind::Claude, ClientKind::Codex] {
        let account = AccountRef {
            id: uuid::Uuid::now_v7(),
            client,
            config_dir: None,
        };
        let got = list(&account, None, &[]).await.unwrap().unwrap();
        println!("{client:?}: {got:?}");
        assert!(!got.main.is_empty());
    }
}
