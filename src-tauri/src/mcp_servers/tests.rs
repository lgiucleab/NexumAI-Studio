//! The list, each CLI's words, and what must never get through. The words were checked with the
//! real CLIs (Claude Code, Codex, Gemini CLI and OpenCode) in empty config folders, 2026-12-23.

use super::*;
use crate::adapters::ClientKind::{Claude, Codex, Copilot, Gemini, OpenCode};
use crate::storage::Db;

/// A server `name` at `target` whose keys are in `keys`.
fn server(target: &str, keys: &[&str]) -> Setup {
    Setup {
        name: "docs".into(),
        target: target.into(),
        keys: keys.iter().map(|k| k.to_string()).collect(),
    }
}

/// `args::add` as one line.
fn add(client: crate::adapters::ClientKind, s: &Setup, project: bool) -> Option<String> {
    let args = args::add(client, s, project).ok()?;
    Some(
        args.iter()
            .map(|a| a.to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join("|"),
    )
}

#[test]
fn an_address_is_added_in_each_clis_words() {
    let s = server("https://x.dev/mcp", &["MY_TOKEN"]);
    let claude = add(Claude, &s, false).unwrap();
    assert_eq!(
        claude,
        "mcp|add|--scope|user|--transport|http|docs|https://x.dev/mcp|--header|Authorization: Bearer ${MY_TOKEN}"
    );
    assert!(add(Claude, &s, true).unwrap().contains("--scope|local|"));
    assert_eq!(
        add(Codex, &s, false).unwrap(),
        "mcp|add|docs|--url|https://x.dev/mcp|--bearer-token-env-var|MY_TOKEN"
    );
    assert!(
        add(Gemini, &s, false)
            .unwrap()
            .ends_with("Bearer $MY_TOKEN")
    );
    assert!(
        add(OpenCode, &s, false)
            .unwrap()
            .ends_with("--header|Authorization=Bearer {env:MY_TOKEN}")
    );
}

#[test]
fn a_command_is_added_in_each_clis_words() {
    let s = server("npx -y 'my server' --flag", &["A_KEY"]);
    assert_eq!(
        add(Claude, &s, false).unwrap(),
        "mcp|add|--scope|user|docs|-e|A_KEY=${A_KEY}|--|npx|-y|my server|--flag"
    );
    assert_eq!(
        add(Gemini, &s, false).unwrap(),
        "mcp|add|--scope|user|-e|A_KEY=$A_KEY|docs|npx|--|-y|my server|--flag"
    );
    assert_eq!(
        add(OpenCode, &s, false).unwrap(),
        "mcp|add|docs|--env|A_KEY={env:A_KEY}|--|npx|-y|my server|--flag"
    );
    assert_eq!(
        add(Codex, &server("npx x", &[]), false).unwrap(),
        "mcp|add|docs|--|npx|x"
    );
}

#[test]
fn what_a_cli_cannot_do_is_refused_not_guessed() {
    // Codex would write the key itself; only Claude keeps a server to a project without a file.
    assert!(add(Codex, &server("npx x", &["A_KEY"]), false).is_none());
    assert!(add(OpenCode, &server("npx x --port 8080", &[]), false).is_none());
    assert!(add(Gemini, &server("npx x --port 8080", &[]), false).is_some());
    assert!(add(Gemini, &server("npx x --size 1e3", &[]), false).is_none());
    let s = server("https://x.dev/mcp", &[]);
    for client in [Codex, Gemini, OpenCode] {
        assert!(add(client, &s, true).is_none());
    }
    assert!(add(Copilot, &s, false).is_none());
    assert!(args::remove(OpenCode, "docs", false).is_err());
    assert!(args::sign_in(Gemini, "docs").is_err());
}

#[test]
fn odd_servers_never_reach_a_cli() {
    for bad in [
        server("file:///etc/passwd", &[]),
        server("https://me:pass@x.dev/mcp", &[]),
        server("https://x.dev", &["A", "B"]),
        server("", &[]),
        server("--flag", &[]),
        server("npx 'open", &[]),
        server("npx x", &["sk-live-123"]),
        server("npx x", &["A=1"]),
        server("npx x", &["A;rm"]),
        // These would change how the CLI signs in.
        server("npx x", &["ANTHROPIC_API_KEY"]),
        server("npx x", &["PATH"]),
    ] {
        assert!(bad.check().is_err(), "{bad:?}");
    }
    for name in ["", "-s", "a b", "a;b"] {
        let s = Setup {
            name: name.into(),
            ..server("npx x", &[])
        };
        assert!(s.check().is_err(), "{name:?}");
    }
    // A refused key is not repeated: someone may have pasted the key itself.
    let told = server("npx x", &["sk-live-123"]).check().unwrap_err();
    assert!(!told.to_string().contains("sk-live"));
}

#[test]
fn the_list_remembers_where_each_server_is_on() {
    let dir = tempfile::tempdir().unwrap();
    let db = Db::open(&dir.path().join("db"), &[7; 32]).unwrap();
    let (account, project) = (Uuid::now_v7(), Uuid::now_v7());
    db.with(|c| {
        c.execute_batch("PRAGMA foreign_keys = OFF;")?;
        Ok(())
    })
    .unwrap();
    let s = server("https://x.dev/mcp", &["MY_TOKEN"]);
    keep(&db, &s).unwrap();
    let everywhere = Place {
        account_id: account,
        project_id: None,
    };
    let there = Place {
        account_id: account,
        project_id: Some(project),
    };
    for p in [everywhere, there] {
        set_place(&db, "docs", p, true).unwrap();
        assert!(set_place(&db, "docs", p, true).is_err(), "only once");
    }
    assert_eq!(list(&db).unwrap(), [(s, vec![everywhere, there])]);
    assert_eq!(
        changes(&[everywhere], &[there]),
        (vec![everywhere], vec![there])
    );
    set_place(&db, "docs", everywhere, false).unwrap();
    assert_eq!(list(&db).unwrap()[0].1, [there]);
    forget(&db, "docs").unwrap();
    assert!(list(&db).unwrap().is_empty());
}

#[test]
fn the_clis_words_for_how_a_server_stands() {
    use crate::market::{ConnectorHealth as H, health, service::parse_connectors};
    assert_eq!(health("✔ Connected"), Some(H::Works));
    assert_eq!(health("! Needs authentication"), Some(H::NeedsSignIn));
    assert_eq!(health("Disconnected"), Some(H::Failed));
    assert_eq!(health("- Not checked (folder not trusted)"), None);
    let stands = |client, text: &str| parse_connectors(client, text).unwrap()[0].health;
    assert_eq!(
        stands(
            Claude,
            "docs: https://x.dev/mcp (HTTP) - ✘ Failed to connect"
        ),
        Some(H::Failed)
    );
    assert_eq!(
        stands(
            OpenCode,
            "●  ⚠ docs needs authentication\n│      https://x.dev/mcp"
        ),
        Some(H::NeedsSignIn)
    );
    let codex = r#"[{"name":"docs","enabled":true,"auth_status":"not_logged_in",
        "transport":{"type":"streamable_http","url":"https://x.dev/mcp"}}]"#;
    assert_eq!(stands(Codex, codex), Some(H::NeedsSignIn));
}

/// With the CLIs of this computer, each in an empty config folder: no account is touched and no
/// sign-in used. Run by hand: `cargo test --lib -- --ignored real_clis`.
#[tokio::test]
#[ignore = "runs the installed CLIs"]
async fn real_clis_add_find_and_remove_a_server() {
    use super::commands::run;
    let dir = tempfile::tempdir().unwrap();
    for client in [Claude, Codex, Gemini, OpenCode] {
        let Some(cli) = crate::adapters::discovery::find_cli(client, None) else {
            println!("{client:?}: not installed");
            continue;
        };
        let config = dir.path().join(format!("{client:?}"));
        std::fs::create_dir_all(&config).unwrap();
        let a = crate::accounts::Account {
            id: Uuid::now_v7(),
            client,
            name: "a".into(),
            color: "#fff".into(),
            config_dir: Some(config),
            created_at: 0,
            icon: None,
        };
        // A command that ends at once; Codex can't take its key by name.
        let s = server(
            "node -e true",
            if client == Codex { &[] } else { &["A_KEY"] },
        );
        let words = args::add(client, &s, false).unwrap();
        run(&cli, &a, &s, &words, None, true)
            .await
            .unwrap_or_else(|e| panic!("{client:?}: {e}"));
        let twice = run(&cli, &a, &s, &words, None, true).await.unwrap_err();
        assert!(
            twice.to_string().contains("already exists"),
            "{client:?}: {twice}"
        );
        if client != OpenCode {
            let words = args::remove(client, "docs", false).unwrap();
            for _ in 0..2 {
                run(&cli, &a, &s, &words, None, false)
                    .await
                    .unwrap_or_else(|e| panic!("{client:?}: {e}"));
            }
            let words = args::add(client, &s, false).unwrap();
            run(&cli, &a, &s, &words, None, true)
                .await
                .unwrap_or_else(|e| panic!("{client:?} again: {e}"));
        }
        println!("{client:?}: ok");
    }
}

#[test]
fn a_server_the_agents_have_is_written_down_and_added_only_where_it_is_not() {
    let dir = tempfile::tempdir().unwrap();
    let db = Db::open(&dir.path().join("db"), &[7; 32]).unwrap();
    db.with(|c| c.execute_batch("PRAGMA foreign_keys = OFF;"))
        .unwrap();
    let (has, new) = (Uuid::now_v7(), Uuid::now_v7());
    let everywhere = |account_id| Place {
        account_id,
        project_id: None,
    };
    let s = server("https://x.dev/mcp", &[]);
    let now = adopt(&db, &s, &[has]).unwrap();
    assert_eq!(list(&db).unwrap(), [(s.clone(), vec![everywhere(has)])]);
    assert_eq!(
        changes(&now, &[everywhere(has), everywhere(new)]),
        (vec![], vec![everywhere(new)])
    );
    // One in the list keeps its own places, whatever the window says.
    assert_eq!(adopt(&db, &s, &[new]).unwrap(), [everywhere(has)]);
}
