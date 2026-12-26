//! Reads the sign-in a CLI already has, in memory, to ask that CLI's own provider for the usage
//! (rule 2, exception a). The only file that may name the CLIs' sign-in files and secret-store
//! entries (`tests/guard_credentials.rs`). It never writes, renews or logs one.
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

use super::Stop;
use crate::adapters::ClientKind;
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde_json::Value;
use std::path::{Path, PathBuf};
use zeroize::Zeroizing;

/// Claude Code's and Gemini CLI's sign-in files.
pub const CLAUDE_FILE: &str = ".credentials.json";
pub const GEMINI_FILE: &str = "oauth_creds.json";

/// A sign-in, wiped from memory when dropped. It has no `Debug`, so nothing can print it.
#[derive(Clone)]
pub struct SignIn {
    pub token: Zeroizing<String>,
    /// Who it is, where the provider wants to hear it with the token.
    pub who: Option<Zeroizing<String>>,
    /// When it stops working (ms), if it says so.
    pub expires_at: Option<i64>,
    /// It came from the system's secret store, which may ask the user each time.
    pub from_store: bool,
}

/// Asks the system's secret store for (service, account); `None` when it has no such entry.
pub type Secrets = fn(&str, &str) -> Result<Option<Zeroizing<String>>, Stop>;

/// The macOS Keychain, which asks the user first; only they answer.
#[cfg(target_os = "macos")]
pub fn system(service: &str, account: &str) -> Result<Option<Zeroizing<String>>, Stop> {
    let entry = keyring::Entry::new(service, account).map_err(|_| Stop::Refused)?;
    match entry.get_password() {
        Ok(secret) => Ok(Some(Zeroizing::new(secret))),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err(Stop::Refused),
    }
}

/// Elsewhere Claude Code keeps its sign-in in a file.
// shortcut: not Cursor's entry in the secret store of Linux and Windows (Cursor shows as signed
// out there); port Orca's `cursor-linux-keyring` and `cursor-windows-safe-storage` when asked for.
#[cfg(not(target_os = "macos"))]
pub fn system(_: &str, _: &str) -> Result<Option<Zeroizing<String>>, Stop> {
    Ok(None)
}

/// The folder a CLI keeps its things in: the account's, else the one its variable names, else its
/// usual one.
pub fn folder(client: ClientKind, dir: Option<&Path>) -> Option<PathBuf> {
    let home = std::env::home_dir()?;
    let (var, usual) = match client {
        ClientKind::Claude => ("CLAUDE_CONFIG_DIR", home.join(".claude")),
        ClientKind::Codex => ("CODEX_HOME", home.join(".codex")),
        ClientKind::Gemini => ("GEMINI_CLI_HOME", home.clone()),
        ClientKind::Copilot => ("COPILOT_HOME", home.join(".copilot")),
        ClientKind::Grok => ("GROK_HOME", home.join(".grok")),
        ClientKind::Kimi => ("KIMI_CODE_HOME", home.join(".kimi-code")),
        // One sign-in per computer.
        ClientKind::Cursor if cfg!(target_os = "macos") => return Some(home.join(".cursor")),
        ClientKind::Cursor if cfg!(windows) => {
            return std::env::var_os("APPDATA").map(|p| PathBuf::from(p).join("Cursor"));
        }
        ClientKind::Cursor => ("XDG_CONFIG_HOME", home.join(".config")),
        _ => return None,
    };
    let named = || std::env::var_os(var).filter(|v| !v.is_empty());
    let at = dir
        .map(Path::to_path_buf)
        .or_else(|| named().map(PathBuf::from))
        .unwrap_or(usual);
    Some(match client {
        ClientKind::Gemini => at.join(".gemini"),
        ClientKind::Cursor => at.join("cursor"),
        _ => at,
    })
}

/// Whether Claude Code's own variable names its folder.
pub fn folder_named(client: ClientKind) -> bool {
    client == ClientKind::Claude
        && std::env::var_os("CLAUDE_CONFIG_DIR").is_some_and(|v| !v.is_empty())
}

/// Reads the sign-in of `client` in `at` (see [`folder`]). `own`: that folder is not the CLI's
/// usual one, which is part of the name of Claude Code's entry in the secret store.
pub fn read(
    client: ClientKind,
    at: &Path,
    own: bool,
    now: i64,
    secrets: Secrets,
) -> Result<SignIn, Stop> {
    let file = |name: &str| json(&at.join(name));
    // The file first: it never makes the system ask.
    let fresh = |found: Option<SignIn>| found.filter(|s| !expired(s, now));
    let found = match client {
        ClientKind::Claude => {
            let kept = file(CLAUDE_FILE)?.as_ref().and_then(claude);
            match fresh(kept.clone()) {
                Some(s) => Some(s),
                None => stored(secrets, &claude_entry(at, own), &user(), |text| {
                    claude(&serde_json::from_str(text).ok()?)
                })?
                .or(kept),
            }
        }
        ClientKind::Cursor => {
            let kept = file("auth.json")?
                .as_ref()
                .and_then(|v| jwt(v["accessToken"].as_str()?));
            match fresh(kept.clone()) {
                Some(s) => Some(s),
                None => stored(secrets, "cursor-access-token", "cursor-user", jwt)?.or(kept),
            }
        }
        ClientKind::Codex => file("auth.json")?.as_ref().and_then(codex),
        ClientKind::Gemini => file(GEMINI_FILE)?.as_ref().and_then(|v| {
            let token = v["access_token"].as_str()?;
            Some(sign_in(token, None, v["expiry_date"].as_i64()))
        }),
        ClientKind::Grok => file("auth.json")?.as_ref().and_then(grok),
        // A Kimi set up for another server keeps its sign-in under another name: never sent to
        // Kimi's own.
        ClientKind::Kimi => file("credentials/kimi-code.json")?.as_ref().and_then(|v| {
            let token = v["access_token"].as_str()?;
            Some(sign_in(
                token,
                None,
                v["expires_at"].as_i64().map(|s| s * 1000),
            ))
        }),
        _ => None,
    };
    let found = found
        .filter(|s| !s.token.is_empty())
        .ok_or(Stop::SignedOut)?;
    if expired(&found, now) {
        return Err(Stop::Old);
    }
    Ok(found)
}

/// Whether it stopped working, or is about to.
pub fn expired(s: &SignIn, now: i64) -> bool {
    s.expires_at.is_some_and(|at| at <= now + 5_000)
}

/// A JSON file; `None` when there is none.
pub fn json(path: &Path) -> Result<Option<Value>, Stop> {
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&Zeroizing::new(bytes))
            .map(Some)
            .map_err(|_| Stop::Failed),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(Stop::Failed),
    }
}

/// A sign-in out of the secret store.
fn stored(
    secrets: Secrets,
    service: &str,
    account: &str,
    parse: impl Fn(&str) -> Option<SignIn>,
) -> Result<Option<SignIn>, Stop> {
    let found = secrets(service, account)?.and_then(|text| parse(&text));
    Ok(found.map(|s| SignIn {
        from_store: true,
        ..s
    }))
}

/// A sign-in as a file has it.
fn sign_in(token: &str, who: Option<&str>, expires_at: Option<i64>) -> SignIn {
    SignIn {
        token: Zeroizing::new(token.to_owned()),
        who: who.map(|w| Zeroizing::new(w.to_owned())),
        expires_at,
        from_store: false,
    }
}

/// Claude Code's.
fn claude(v: &Value) -> Option<SignIn> {
    let o = &v["claudeAiOauth"];
    Some(sign_in(
        o["accessToken"].as_str()?,
        None,
        o["expiresAt"].as_i64(),
    ))
}

/// Codex's: only a ChatGPT sign-in has usage limits, an API key has none.
fn codex(v: &Value) -> Option<SignIn> {
    let t = &v["tokens"];
    let token = t["access_token"].as_str()?;
    let until = claims(token).and_then(|c| c["exp"].as_i64());
    Some(sign_in(
        token,
        t["account_id"].as_str(),
        until.map(|s| s * 1000),
    ))
}

/// Grok's file keeps one sign-in per issuer; only xAI's own one goes to xAI.
fn grok(v: &Value) -> Option<SignIn> {
    const ISSUER: &str = "https://auth.x.ai";
    let all = v.as_object()?.iter();
    all.filter(|(k, _)| *k == ISSUER || k.starts_with(&format!("{ISSUER}::")))
        .filter_map(|(_, e)| {
            let until = e["expires_at"]
                .as_str()
                .and_then(|t| chrono::DateTime::parse_from_rfc3339(t).ok());
            Some(sign_in(
                e["key"].as_str()?,
                e["user_id"].as_str(),
                until.map(|t| t.timestamp_millis()),
            ))
        })
        .max_by_key(|s| s.expires_at.unwrap_or(i64::MAX))
}

/// A token that says itself whose it is and until when (Cursor's).
fn jwt(token: &str) -> Option<SignIn> {
    let token = token.trim();
    let c = claims(token)?;
    Some(sign_in(
        token,
        Some(c["sub"].as_str()?),
        c["exp"].as_i64().map(|s| s * 1000),
    ))
}

/// What such a token says; its signature is the provider's business.
fn claims(token: &str) -> Option<Value> {
    let body = token.split('.').nth(1)?.trim_end_matches('=');
    serde_json::from_slice(&URL_SAFE_NO_PAD.decode(body).ok()?).ok()
}

/// The name of Claude Code's entry in the secret store.
// shortcut: a folder name typed in another Unicode form than Claude Code's (NFC) isn't found;
// normalize it if someone's account folder has accents.
fn claude_entry(at: &Path, own: bool) -> String {
    const NAME: &str = "Claude Code-credentials";
    if !own {
        return NAME.into();
    }
    let at = at.to_string_lossy();
    let hash = aws_lc_rs::digest::digest(&aws_lc_rs::digest::SHA256, at.as_bytes());
    format!("{NAME}-{}", &hex::encode(hash)[..8])
}

/// The user's name as Claude Code writes it on its entry.
fn user() -> String {
    std::env::var("USER")
        .ok()
        .filter(|u| {
            !u.is_empty()
                && u.chars()
                    .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
        })
        .unwrap_or_else(|| "claude-code-user".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const NOW: i64 = 1_800_000_000_000;

    /// A made-up token that says `sub` and `exp`.
    fn made_up(exp: i64) -> String {
        let body = json!({ "sub": "auth0|user_1", "exp": exp }).to_string();
        format!("x.{}.y", URL_SAFE_NO_PAD.encode(body))
    }

    /// A folder with one file in it.
    fn with(name: &str, v: &Value) -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        let path = d.path().join(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, v.to_string()).unwrap();
        d
    }

    /// Reads with a secret store nothing may ask.
    fn read_file(c: ClientKind, name: &str, v: &Value) -> Result<SignIn, Stop> {
        let d = with(name, v);
        read(c, d.path(), true, NOW, |_, _| panic!("the file is enough"))
    }

    #[test]
    fn each_cli_keeps_it_its_own_way() {
        let later = NOW + 3_600_000;
        let ok = |r: Result<SignIn, Stop>| {
            let s = r.unwrap_or_else(|e| panic!("{e:?}"));
            (s.token.to_string(), s.who.map(|w| w.to_string()))
        };
        let v = json!({ "claudeAiOauth": { "accessToken": "t1", "expiresAt": later } });
        let s = read_file(ClientKind::Claude, CLAUDE_FILE, &v);
        assert_eq!(ok(s), ("t1".into(), None));
        let t = made_up(later / 1000);
        let v = json!({ "tokens": { "access_token": t, "account_id": "acc" } });
        let s = read_file(ClientKind::Codex, "auth.json", &v);
        assert_eq!(ok(s), (t.clone(), Some("acc".into())));
        let v = json!({ "accessToken": t });
        let s = read_file(ClientKind::Cursor, "auth.json", &v);
        assert_eq!(ok(s), (t, Some("auth0|user_1".into())));
        let v = json!({ "access_token": "t4", "expiry_date": later });
        let s = read_file(ClientKind::Gemini, GEMINI_FILE, &v);
        assert_eq!(ok(s).0, "t4");
        let v = json!({ "access_token": "t5", "expires_at": later / 1000 });
        let s = read_file(ClientKind::Kimi, "credentials/kimi-code.json", &v);
        assert_eq!(ok(s).0, "t5");
    }

    #[test]
    fn only_xais_own_sign_in_goes_to_xai() {
        let v = json!({
            "cursor::session": { "key": "theirs" },
            "https://auth.x.ai::1": { "key": "old", "expires_at": "2020-01-01T00:00:00Z" },
            "https://auth.x.ai::2": { "key": "new", "expires_at": "2099-01-01T00:00:00Z", "user_id": "u" }
        });
        let s = read_file(ClientKind::Grok, "auth.json", &v).ok().unwrap();
        assert_eq!(*s.token, "new");
        let v = json!({ "cursor::session": { "key": "theirs" } });
        let s = read_file(ClientKind::Grok, "auth.json", &v);
        assert_eq!(s.err(), Some(Stop::SignedOut));
    }

    #[test]
    fn an_old_or_missing_sign_in_says_so() {
        let v = json!({ "access_token": "t", "expiry_date": NOW - 1 });
        let s = read_file(ClientKind::Gemini, GEMINI_FILE, &v);
        assert_eq!(s.err(), Some(Stop::Old));
        // An API key has no plan to show.
        let s = read_file(
            ClientKind::Codex,
            "auth.json",
            &json!({ "OPENAI_API_KEY": "k" }),
        );
        assert_eq!(s.err(), Some(Stop::SignedOut));
        let d = tempfile::tempdir().unwrap();
        let s = read(ClientKind::Kimi, d.path(), true, NOW, |_, _| Ok(None));
        assert_eq!(s.err(), Some(Stop::SignedOut));
        std::fs::write(d.path().join("auth.json"), "{").unwrap();
        let s = read(ClientKind::Codex, d.path(), true, NOW, |_, _| Ok(None));
        assert_eq!(s.err(), Some(Stop::Failed));
    }

    #[test]
    fn the_secret_store_is_asked_only_without_a_fresh_file() {
        let d = tempfile::tempdir().unwrap();
        let entry = |service: &str, _: &str| {
            assert!(service.starts_with("Claude Code-credentials-"), "{service}");
            let v = json!({ "claudeAiOauth": { "accessToken": "s", "expiresAt": NOW * 2 } });
            Ok(Some(Zeroizing::new(v.to_string())))
        };
        let s = read(ClientKind::Claude, d.path(), true, NOW, entry)
            .ok()
            .unwrap();
        assert!(s.from_store);
        assert_eq!(*s.token, "s");
        let no = |_: &str, _: &str| Err(Stop::Refused);
        let s = read(ClientKind::Claude, d.path(), true, NOW, no);
        assert_eq!(s.err(), Some(Stop::Refused));
        assert_eq!(claude_entry(d.path(), false), "Claude Code-credentials");
    }
}
