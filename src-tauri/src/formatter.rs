//! Format on save (Phase 4 §6.5.3): runs the command written in a project's settings on this
//! device, never one found in the repository. It gets the text and answers with it formatted;
//! no shell is involved, so a file's name can't add to the command.

use crate::adapters::discovery;
use crate::process::{RunError, output_within};
use crate::ssh::place;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::time::Duration;

/// How long a formatter may take.
const TIMEOUT: Duration = Duration::from_secs(10);

/// A project's formatter.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct FormatSettings {
    pub on: bool,
    /// The program and its arguments; `${file}` is the file's full path.
    pub command: String,
    /// Which files, as names split by commas (`*.ts, *.tsx`); empty means every file.
    pub files: String,
}

/// `text` formatted, or None when `path` isn't one of the files to format. The error says why
/// it failed, for the user.
pub async fn format(
    s: &FormatSettings,
    dir: &Path,
    path: &str,
    text: String,
) -> Result<Option<String>, String> {
    if !s.on || s.command.trim().is_empty() || !wanted(&s.files, path) {
        return Ok(None);
    }
    let args = split(&s.command).ok_or("a quote is missing in the command")?;
    let (program, args) = args.split_first().ok_or("the command is empty")?;
    let program = match place::host(dir) {
        // Looked up there, where it runs.
        Some(_) => program.into(),
        None => discovery::find_program(program, None)
            .ok_or_else(|| format!("{program} was not found on this computer"))?,
    };
    let mut cmd = tokio::process::Command::new(program);
    // The full path: a file named like an option (`--config=x`) must not become one.
    let file = dir.join(path);
    let file = file.to_string_lossy();
    cmd.args(args.iter().map(|a| a.replace("${file}", &file)))
        .current_dir(dir);
    let empty = text.trim().is_empty();
    let out = output_within(cmd, Some(text.into_bytes()), TIMEOUT)
        .await
        .map_err(|e| match e {
            RunError::Spawn(e) | RunError::Io(e) => e.to_string(),
            RunError::Timeout => format!("it took more than {} seconds", TIMEOUT.as_secs()),
        })?;
    if !out.status.success() {
        let why = String::from_utf8_lossy(&out.stderr);
        let why = why.trim();
        return Err(if why.is_empty() {
            out.status.to_string()
        } else {
            why.chars().take(300).collect()
        });
    }
    let out = String::from_utf8(out.stdout).map_err(|_| "its answer is not text")?;
    // Silence is a formatter that works on files, not on text: never an emptied file.
    if out.trim().is_empty() && !empty {
        return Err("it answered with nothing".into());
    }
    Ok(Some(out))
}

/// Whether `path` is one of `files`: by its name, or by its whole path when a pattern has a `/`.
fn wanted(files: &str, path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path);
    let mut all = files.split([',', ' ']).filter(|p| !p.is_empty()).peekable();
    all.peek().is_none()
        || all.any(|p| {
            matches(
                p.as_bytes(),
                if p.contains('/') { path } else { name }.as_bytes(),
            )
        })
}

/// A pattern where `*` stands for any characters and `?` for one.
fn matches(pattern: &[u8], text: &[u8]) -> bool {
    match (pattern.split_first(), text.split_first()) {
        (None, None) => true,
        (Some((b'*', rest)), _) => {
            matches(rest, text) || text.split_first().is_some_and(|(_, t)| matches(pattern, t))
        }
        (Some((b'?', p)), Some((_, t))) => matches(p, t),
        (Some((a, p)), Some((b, t))) => a == b && matches(p, t),
        _ => false,
    }
}

/// A command's words; quotes keep spaces in one. None when a quote isn't closed. A backslash is
/// just a character: it is in every Windows path.
fn split(command: &str) -> Option<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    let mut word: Option<String> = None;
    let mut quote = None;
    for c in command.chars() {
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (None, '"' | '\'') => {
                quote = Some(c);
                word.get_or_insert_default();
            }
            (None, c) if c.is_whitespace() => out.extend(word.take()),
            _ => word.get_or_insert_default().push(c),
        }
    }
    out.extend(word);
    quote.is_none().then_some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn commands_are_split_into_words_without_a_shell() {
        let words = |s: &str| split(s).unwrap();
        assert_eq!(
            words("bunx oxfmt --stdin-filepath ${file}"),
            ["bunx", "oxfmt", "--stdin-filepath", "${file}"]
        );
        assert_eq!(
            words("  'my tool' -a \"\" x'y z' "),
            ["my tool", "-a", "", "xy z"]
        );
        assert_eq!(
            words(r"C:\bin\fmt.exe $(x); y"),
            [r"C:\bin\fmt.exe", "$(x);", "y"]
        );
        assert_eq!(split("a 'b"), None);
    }

    #[test]
    fn files_are_picked_by_name_or_by_path() {
        assert!(wanted("", "src/a.rs"));
        assert!(wanted("*.ts, *.tsx", "src/ui/a.tsx"));
        assert!(!wanted("*.ts, *.tsx", "src/a.rs"));
        assert!(wanted("src/*.ts", "src/a/b.ts"));
        assert!(!wanted("src/*.ts", "lib/b.ts"));
        assert!(wanted("?.md", "a.md") && !wanted("?.md", "ab.md"));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn the_text_goes_through_the_command_and_a_failure_says_why() {
        let d = tempfile::tempdir().unwrap();
        let s = |command: &str| FormatSettings {
            on: true,
            command: command.into(),
            files: "*.ts".into(),
        };
        let run = async |command: &str, path: &str| {
            format(&s(command), d.path(), path, "b\na\n".into()).await
        };
        assert_eq!(run("sort", "x.ts").await, Ok(Some("a\nb\n".into())));
        assert_eq!(run("sort", "x.rs").await, Ok(None));
        // The path is one argument, whatever is in it.
        assert_eq!(
            run("sh -c 'printf %s \"$1\"' sh ${file}", "a $(id); 'b.ts").await,
            Ok(Some(format!("{}/a $(id); 'b.ts", d.path().display())))
        );
        assert_eq!(
            run("sh -c 'echo broken >&2; exit 2'", "x.ts").await,
            Err("broken".into())
        );
        assert_eq!(
            run("true", "x.ts").await,
            Err("it answered with nothing".into())
        );
        assert!(
            run("no-such-tool-xyz", "x.ts")
                .await
                .unwrap_err()
                .contains("not found")
        );
        let off = FormatSettings {
            on: false,
            ..s("sort")
        };
        assert_eq!(format(&off, d.path(), "x.ts", "b".into()).await, Ok(None));
    }
}
