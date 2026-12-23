//! GitHub Projects as boards (Phase 4 §6.7.2), through the user's `gh`, which needs the right
//! to projects for it (`gh auth refresh -s project`).

use super::github::parse;
use super::{Choice, IssueError, all, choice, text};
use crate::github::gh;
use serde::Serialize;
use serde_json::Value;
use std::path::Path;

/// The most cards read of a board.
/// shortcut: a board with more shows its first ones; read it in pages if one ever has.
const CARDS: &str = "500";

/// A project's board: a column for each choice of its Status field.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct Board {
    /// What moving a card needs.
    pub id: String,
    pub field: String,
    pub columns: Vec<Choice>,
    pub cards: Vec<BoardCard>,
}

/// One card.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct BoardCard {
    pub id: String,
    pub title: String,
    /// Its column's name; None = no status.
    pub column: Option<String>,
    /// `#482`; None for a draft.
    pub label: Option<String>,
    pub url: Option<String>,
}

/// Who owns the repository, and so the projects shown.
async fn owner(dir: &Path) -> Result<String, IssueError> {
    let args = ["repo", "view", "--json", "owner", "--jq", ".owner.login"];
    Ok(gh(dir, &args).await?.trim().into())
}

/// The owner's open projects: their numbers and titles.
pub async fn list(dir: &Path) -> Result<Vec<Choice>, IssueError> {
    let owner = owner(dir).await?;
    let args = [
        "project", "list", "--owner", &owner, "--format", "json", "--limit", "100",
    ];
    Ok(all(&parse(&gh(dir, &args).await?)["projects"], |p| {
        Some(Choice {
            id: p["number"].as_u64()?.to_string(),
            name: text(&p["title"]),
        })
    }))
}

/// The board of project `number`.
pub async fn board(dir: &Path, number: u32) -> Result<Board, IssueError> {
    let owner = owner(dir).await?;
    let number = number.to_string();
    let ask = |what: &'static str, more: &'static [&'static str]| {
        let args = [
            "project", what, &number, "--owner", &owner, "--format", "json",
        ];
        let args = [&args[..], more].concat();
        async move { gh(dir, &args).await }
    };
    let (project, fields, items) = tokio::try_join!(
        ask("view", &[]),
        ask("field-list", &["--limit", "100"]),
        ask("item-list", &["--limit", CARDS])
    )?;
    read(&parse(&project), &parse(&fields), &parse(&items))
        .ok_or_else(|| IssueError::Refused("this project has no Status field".into()))
}

/// Puts the replies together; None without a Status field.
pub(super) fn read(project: &Value, fields: &Value, items: &Value) -> Option<Board> {
    let status = fields["fields"]
        .as_array()?
        .iter()
        .find(|f| f["name"] == "Status")?;
    Some(Board {
        id: project["id"].as_str()?.into(),
        field: status["id"].as_str()?.into(),
        columns: all(&status["options"], |o| choice(o, "name")),
        cards: all(&items["items"], |i| {
            let content = &i["content"];
            Some(BoardCard {
                id: i["id"].as_str()?.into(),
                title: text(
                    content["title"]
                        .as_str()
                        .map_or(&i["title"], |_| &content["title"]),
                ),
                column: i["status"].as_str().map(String::from),
                label: content["number"].as_u64().map(|n| format!("#{n}")),
                url: content["url"].as_str().map(String::from),
            })
        }),
    })
}

/// Moves a card to a column.
pub async fn place(
    dir: &Path,
    board: &str,
    field: &str,
    card: &str,
    column: &str,
) -> Result<(), IssueError> {
    #[rustfmt::skip]
    let args = [
        "project", "item-edit", "--id", card, "--project-id", board, "--field-id", field,
        "--single-select-option-id", column,
    ];
    gh(dir, &args).await?;
    Ok(())
}
