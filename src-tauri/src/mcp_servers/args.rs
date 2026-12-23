//! Each CLI's own words for adding and removing an MCP server. A key goes in as a reference to
//! its environment variable, in the way that CLI reads one; the CLI fills it in when it starts.

use super::Setup;
use crate::adapters::ClientKind;
use crate::market::MarketError;
use std::ffi::OsString;

/// Splits a command line into its program and arguments, as a shell would, without running one.
pub fn split(line: &str) -> Result<Vec<String>, MarketError> {
    // On Windows a backslash is part of a path, not an escape.
    let line = if cfg!(windows) {
        line.replace('\\', "\\\\")
    } else {
        line.to_string()
    };
    match shell_words::split(&line) {
        Ok(words) if words.first().is_some_and(|w| !w.starts_with('-')) => Ok(words),
        _ => Err(MarketError::InvalidId(String::new())),
    }
}

/// Whether a CLI's argument parser may take `word` for a number.
fn is_number(word: &str) -> bool {
    word.parse::<f64>().is_ok() || word.starts_with("0x")
}

/// The arguments that add `s`: for the whole account or, in `project`, only for the folder the
/// command runs in. `Unsupported` where the CLI has no way to say it.
pub fn add(client: ClientKind, s: &Setup, project: bool) -> Result<Vec<OsString>, MarketError> {
    s.check()?;
    // Gemini has projects too, but writes them into a file of the repository.
    if project && client != ClientKind::Claude {
        return Err(MarketError::Unsupported);
    }
    let name = s.name.as_str();
    let scope = if project { "local" } else { "user" };
    // `KEY=<how this CLI reads the variable KEY>`.
    let env = |flag: &str, reference: fn(&str) -> String| -> Vec<String> {
        s.keys
            .iter()
            .flat_map(|k| [flag.to_string(), format!("{k}={}", reference(k))])
            .collect()
    };
    let words = |w: &[&str]| w.iter().map(|x| x.to_string()).collect::<Vec<_>>();
    let mut args = words(&["mcp", "add"]);
    let key = s.keys.first();
    if s.is_url() {
        let url = s.target.as_str();
        match client {
            ClientKind::Claude | ClientKind::Gemini => {
                args.extend(words(&["--scope", scope, "--transport", "http", name, url]));
                if let Some(k) = key {
                    let k = if client == ClientKind::Claude {
                        format!("${{{k}}}")
                    } else {
                        format!("${k}")
                    };
                    args.extend(["--header".into(), format!("Authorization: Bearer {k}")]);
                }
            }
            ClientKind::Codex => {
                args.extend(words(&[name, "--url", url]));
                if let Some(k) = key {
                    args.extend(words(&["--bearer-token-env-var", k]));
                }
            }
            ClientKind::OpenCode => {
                args.extend(words(&[name, "--url", url]));
                if let Some(k) = key {
                    let header = format!("Authorization=Bearer {{env:{k}}}");
                    args.extend(["--header".into(), header]);
                }
            }
            _ => return Err(MarketError::Unsupported),
        }
    } else {
        let command = split(&s.target)?;
        match client {
            ClientKind::Claude => {
                args.extend(words(&["--scope", scope, name]));
                args.extend(env("-e", |k| format!("${{{k}}}")));
                args.push("--".into());
                args.extend(command);
            }
            // `--env` would write the value itself into its settings.
            ClientKind::Codex if key.is_some() => return Err(MarketError::Unsupported),
            ClientKind::Codex => {
                args.extend(words(&[name, "--"]));
                args.extend(command);
            }
            // It rewrites a number in its own way: `1e3` becomes `1000`.
            ClientKind::Gemini
                if command.iter().any(|w| {
                    is_number(w) && w.parse::<u32>().map(|n| n.to_string()) != Ok(w.clone())
                }) =>
            {
                return Err(MarketError::Unsupported);
            }
            ClientKind::Gemini => {
                args.extend(words(&["--scope", scope]));
                args.extend(env("-e", |k| format!("${k}")));
                args.extend([name.to_string(), command[0].clone()]);
                if command.len() > 1 {
                    args.push("--".into());
                    args.extend_from_slice(&command[1..]);
                }
            }
            // Its `mcp add` stores a number as a number, and then can't read its own settings.
            ClientKind::OpenCode if command.iter().any(|w| is_number(w)) => {
                return Err(MarketError::Unsupported);
            }
            ClientKind::OpenCode => {
                args.push(name.into());
                args.extend(env("--env", |k| format!("{{env:{k}}}")));
                args.push("--".into());
                args.extend(command);
            }
            _ => return Err(MarketError::Unsupported),
        }
    }
    Ok(args.into_iter().map(OsString::from).collect())
}

/// The arguments that remove the server `name`. OpenCode has no such command.
pub fn remove(client: ClientKind, name: &str, project: bool) -> Result<Vec<OsString>, MarketError> {
    crate::market::runner::validate_id(name)?;
    let args = match client {
        ClientKind::Claude => {
            let scope = if project { "local" } else { "user" };
            vec!["mcp", "remove", "--scope", scope, name]
        }
        ClientKind::Codex => vec!["mcp", "remove", name],
        ClientKind::Gemini => vec!["mcp", "remove", "--scope", "user", name],
        _ => return Err(MarketError::Unsupported),
    };
    Ok(args.into_iter().map(OsString::from).collect())
}

/// The arguments that open the sign-in of the server `name`, in the built-in terminal. Gemini
/// signs in only inside a chat (`/mcp auth`).
pub fn sign_in(client: ClientKind, name: &str) -> Result<Vec<OsString>, MarketError> {
    crate::market::runner::shell_safe(name)?;
    let verb = match client {
        ClientKind::Claude | ClientKind::Codex => "login",
        ClientKind::OpenCode => "auth",
        _ => return Err(MarketError::Unsupported),
    };
    Ok(["mcp", verb, name]
        .into_iter()
        .map(OsString::from)
        .collect())
}
