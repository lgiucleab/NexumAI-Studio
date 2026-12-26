//! The `nexum` command: its words, who gets an answer, and where its data is.

use super::args::{Command, Create, parse};
use super::*;
use crate::issues::Source;

/// Reads a command line as a shell would split it.
fn read(line: &str) -> Result<(Command, bool), String> {
    parse(&shell_words::split(line).unwrap())
}

#[test]
fn the_words_of_a_command() {
    let (create, json) =
        read("worktree create --agent codex --name fix-login --base=origin/main \"Fix it\" --json")
            .unwrap();
    assert!(json);
    assert_eq!(
        create,
        Command::Create(Create {
            name: "fix-login".into(),
            agent: Some("codex".into()),
            base: Some("origin/main".into()),
            prompt: Some("Fix it".into()),
            ..Create::default()
        })
    );
    assert_eq!(
        read("chat send fix-login 'Run the tests again'").unwrap().0,
        Command::Send {
            chat: "fix-login".into(),
            text: "Run the tests again".into()
        }
    );
    assert_eq!(
        read("tasks list --source linear --mine").unwrap().0,
        Command::Tasks {
            source: Source::Linear,
            mine: true,
            pulls: false,
            search: String::new(),
            project: None
        }
    );
    // After `--`, a text may look like an option.
    assert_eq!(
        read("chat send a -- --help").unwrap().0,
        Command::Send {
            chat: "a".into(),
            text: "--help".into()
        }
    );
}

#[test]
fn a_command_that_makes_no_sense_says_why() {
    for (line, why) in [
        ("chat send a run the tests", "quotes"),
        ("chat send a ''", "empty"),
        ("chat fly a", "unknown command"),
        ("chat list --colour", "--colour"),
        ("chat list --name x", "--name"),
        ("chat list --project", "needs a value"),
        ("worktree create", "--name"),
        ("tasks list --source trello", "github"),
        ("chat wait a --timeout soon", "seconds"),
    ] {
        let told = read(line).unwrap_err();
        assert!(told.contains(why), "{line}: {told}");
    }
}

#[test]
fn the_data_folder_is_the_apps() {
    let conf: serde_json::Value =
        serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
    assert_eq!(conf["identifier"], IDENTIFIER);
}

/// The app, listening with its data in a new folder and saying back what it was asked.
async fn app() -> tempfile::TempDir {
    let d = tempfile::tempdir().unwrap();
    crate::automations::closed::take_over(d.path());
    let (listener, key) = server::listen(d.path()).await.unwrap();
    let echo = |r: Request| async move {
        Reply {
            code: 0,
            text: r.args.join(" "),
        }
    };
    tokio::spawn(server::serve(listener, key, echo));
    d
}

/// The command, run with its data in `d`.
async fn ask(d: &tempfile::TempDir) -> Result<Reply, String> {
    let dir = d.path().to_path_buf();
    tokio::task::spawn_blocking(move || client::ask(&dir, vec!["chat".into(), "list".into()]))
        .await
        .unwrap()
}

#[tokio::test]
async fn the_open_app_answers_who_knows_its_key() {
    let d = app().await;
    assert_eq!(ask(&d).await.unwrap().text, "chat list");
    let file = d.path().join(ADDRESS);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(&file).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
    }
    // Another key: no answer, and no word on why.
    let mut address: Address =
        serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
    address.key = "0".repeat(64);
    std::fs::write(&file, serde_json::to_string(&address).unwrap()).unwrap();
    assert!(ask(&d).await.unwrap_err().contains("did not answer"));
}

#[tokio::test]
async fn a_closed_app_is_told_even_when_it_left_its_address() {
    let d = tempfile::tempdir().unwrap();
    server::listen(d.path()).await.unwrap();
    assert!(ask(&d).await.unwrap_err().contains("not open"));
}
