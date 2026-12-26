//! Live usage (Phase 4 §6.9.3): asks each provider for the limits of an account, with the sign-in
//! its CLI already has (rule 2, exception a). Only when the user turned it on. A sign-in is read
//! in memory, goes only to that provider's own usage page, and is never saved, logged or renewed.
//! Endpoints and headers are Orca's (https://github.com/stablyai/orca), MIT, Copyright (c) 2026
//! Lovecast Inc.

mod answers;
mod token;

use crate::accounts::Account;
use crate::adapters::ClientKind;
use crate::events::UsageInfo;
use crate::storage::Db;
use reqwest::{RequestBuilder, StatusCode};
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::Path;
use std::sync::{LazyLock, Mutex, MutexGuard};
use std::time::Duration;
use token::{Secrets, SignIn};
use uuid::Uuid;

/// Why there is no reading.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stop {
    /// The CLI is not signed in, or not with a plan.
    SignedOut,
    /// The sign-in stopped working; the CLI renews it when it is used.
    Old,
    /// The system or the user didn't give it.
    Refused,
    /// The provider answered, without limits.
    NoLimits,
    /// Asked too often: wait so many seconds.
    Busy(i64),
    Failed,
}

/// How asking an account's provider went the last time.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum LiveState {
    Ok,
    SignedOut,
    Old,
    Refused,
    NoLimits,
    Busy,
    Failed,
}

/// What is known about an account's provider while the app runs. Never written anywhere.
#[derive(Default)]
struct Known {
    /// A sign-in out of the secret store, so the system doesn't ask the user every time.
    held: Option<SignIn>,
    last: Option<LiveState>,
    /// Not before then (ms), unless the user asks.
    quiet_until: i64,
    /// Not before then at all: the provider said so.
    busy_until: i64,
    /// The last reading (ms).
    read_at: i64,
    asking: bool,
}

static KNOWN: LazyLock<Mutex<HashMap<Uuid, Known>>> = LazyLock::new(Default::default);

/// The table of what is known.
fn known() -> MutexGuard<'static, HashMap<Uuid, Known>> {
    KNOWN.lock().unwrap_or_else(|e| e.into_inner())
}

/// Forgets every sign-in and result (live usage was turned off).
pub fn forget() {
    known().clear();
}

const MINUTE: i64 = 60_000;

/// Whether the provider itself was asked lately, so nothing else needs to look.
pub fn read_lately(account: Uuid, now: i64) -> bool {
    known()
        .get(&account)
        .is_some_and(|k| k.read_at > now - 20 * MINUTE)
}

/// Where things are; tests put their own here.
pub struct World {
    pub secrets: Secrets,
    /// Instead of the provider's address.
    pub origin: Option<String>,
}

impl World {
    /// The real one.
    pub fn real() -> Self {
        Self {
            secrets: token::system,
            origin: None,
        }
    }
}

/// Asks the provider of `account` and stores the reading. `force`: the user asked just now.
pub async fn refresh(
    db: &Db,
    account: &Account,
    force: bool,
    now: i64,
    world: &World,
) -> LiveState {
    // Its CLI and sign-in are on another computer.
    if account.host().is_some() {
        return LiveState::NoLimits;
    }
    let held = {
        let mut all = known();
        let k = all.entry(account.id).or_default();
        let until = if force { k.busy_until } else { k.quiet_until };
        let refused = k.last == Some(LiveState::Refused) && !force;
        if k.asking || now < until || refused {
            return k.last.unwrap_or(LiveState::Failed);
        }
        k.asking = true;
        k.held.take().filter(|s| !token::expired(s, now))
    };
    let (found, held) = look(account, held, now, world).await;
    let (state, quiet) = match &found {
        Ok(_) => (LiveState::Ok, 5),
        Err(Stop::SignedOut) => (LiveState::SignedOut, 5),
        // Nothing changes until the CLI is used.
        Err(Stop::Old) => (LiveState::Old, 60),
        Err(Stop::Refused) => (LiveState::Refused, 0),
        Err(Stop::NoLimits) => (LiveState::NoLimits, 60),
        Err(Stop::Busy(_)) => (LiveState::Busy, 0),
        // The app waits longer after each failure in a row.
        Err(Stop::Failed) => (LiveState::Failed, 0),
    };
    let stored = found
        .as_ref()
        .is_ok_and(|u| super::record(db, account.id, u, Some("live"), None).is_ok());
    let mut all = known();
    let k = all.entry(account.id).or_default();
    k.asking = false;
    k.last = Some(state);
    k.held = held;
    k.quiet_until = now + quiet * MINUTE;
    if stored {
        k.read_at = now;
    }
    if let Err(Stop::Busy(seconds)) = found {
        k.busy_until = now + seconds * 1000;
        k.quiet_until = k.busy_until;
    }
    state
}

/// One look, and the sign-in to keep in memory for the next one.
async fn look(
    account: &Account,
    held: Option<SignIn>,
    now: i64,
    world: &World,
) -> (Result<UsageInfo, Stop>, Option<SignIn>) {
    let client = account.client;
    let Some(at) = token::folder(client, account.config_dir.as_deref()) else {
        return (Err(Stop::NoLimits), None);
    };
    if client == ClientKind::Copilot {
        return (copilot(&at).await, None);
    }
    let sign_in = match held {
        Some(s) => s,
        None => {
            let own = account.config_dir.is_some() || token::folder_named(client);
            let secrets = world.secrets;
            // The system may ask the user: that takes as long as they take.
            let read =
                tokio::task::spawn_blocking(move || token::read(client, &at, own, now, secrets));
            match read.await.unwrap_or(Err(Stop::Failed)) {
                Ok(s) => s,
                Err(e) => return (Err(e), None),
            }
        }
    };
    let found = ask(client, &sign_in, world.origin.as_deref()).await;
    let keep = sign_in.from_store && found != Err(Stop::Old);
    (found, keep.then_some(sign_in))
}

/// Asks the provider itself, and no one else: no redirect is followed with a sign-in.
async fn ask(client: ClientKind, who: &SignIn, origin: Option<&str>) -> Result<UsageInfo, Stop> {
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .https_only(origin.is_none())
        .build()
        .map_err(|_| Stop::Failed)?;
    let url = |real: &str, path: &str| format!("{}{path}", origin.unwrap_or(real));
    let get = |real: &str, path: &str| {
        http.get(url(real, path))
            .bearer_auth(&*who.token)
            .header("accept", "application/json")
    };
    let id = who.who.as_ref().map(|w| w.as_str()).unwrap_or_default();
    let found = match client {
        ClientKind::Claude => {
            let r = get("https://api.anthropic.com", "/api/oauth/usage")
                .header("anthropic-beta", "oauth-2025-04-20")
                .header("user-agent", "claude-code/2.1.0");
            answers::claude(&answer(r).await?)
        }
        ClientKind::Codex => {
            let mut r = get("https://chatgpt.com", "/backend-api/wham/usage")
                .header("user-agent", "Nexum")
                .header("openai-beta", "codex-1")
                .header("originator", "nexum");
            if !id.is_empty() {
                r = r.header("chatgpt-account-id", id);
            }
            answers::codex(&answer(r).await?)
        }
        ClientKind::Cursor => {
            const SITE: &str = "https://cursor.com";
            // Its page knows a browser's cookie, not a header.
            let cookie = format!(
                "WorkosCursorSessionToken={}%3A%3A{}",
                id.replace('|', "%7C"),
                *who.token
            );
            let page = |r: RequestBuilder| {
                r.header("cookie", &cookie)
                    .header("accept", "application/json")
                    .header("origin", SITE)
                    .header("referer", "https://cursor.com/dashboard")
            };
            let month = answer(page(http.get(url(SITE, "/api/usage-summary")))).await?;
            match answers::cursor(&month) {
                // Newer plans leave zeros there and count elsewhere.
                Some(u) if u.long.as_ref().is_none_or(|l| l.pct > 0.0) => Some(u),
                zero => {
                    let path = "/api/dashboard/get-current-period-usage";
                    let r = page(http.post(url(SITE, path))).json(&json!({}));
                    let period = answer(r).await.ok();
                    period.as_ref().and_then(answers::cursor_period).or(zero)
                }
            }
        }
        ClientKind::Gemini => {
            const SITE: &str = "https://cloudcode-pa.googleapis.com";
            let post = |path: &str, body: Value| {
                let r = http.post(url(SITE, path));
                r.bearer_auth(&*who.token).json(&body)
            };
            let about = json!({ "metadata": { "ideType": "GEMINI_CLI", "pluginType": "GEMINI" } });
            let v = answer(post("/v1internal:loadCodeAssist", about)).await?;
            let project = &v["cloudaicompanionProject"];
            if !project.is_string() {
                return Err(Stop::NoLimits);
            }
            let body = json!({ "project": project });
            answers::gemini(&answer(post("/v1internal:retrieveUserQuota", body)).await?)
        }
        ClientKind::Grok => {
            let page = |path: &str| {
                let r = get("https://cli-chat-proxy.grok.com", path)
                    .header("x-xai-token-auth", "xai-grok-cli");
                if id.is_empty() {
                    r
                } else {
                    r.header("x-userid", id)
                }
            };
            match answers::grok(&answer(page("/v1/billing?format=credits")).await?) {
                // Some plans have their month only in the plain view.
                None => answers::grok(&answer(page("/v1/billing")).await?),
                found => found,
            }
        }
        ClientKind::Kimi => {
            answers::kimi(&answer(get("https://api.kimi.com", "/coding/v1/usages")).await?)
        }
        _ => None,
    };
    found.ok_or(Stop::NoLimits)
}

/// Sends a request and reads its JSON. An error says only its kind, never what was sent.
async fn answer(request: RequestBuilder) -> Result<Value, Stop> {
    const MOST: usize = 1024 * 1024;
    let mut res = request.send().await.map_err(|_| Stop::Failed)?;
    match res.status() {
        s if s.is_success() => {}
        // Sent away to a sign-in page.
        s if s == StatusCode::UNAUTHORIZED || s.is_redirection() => return Err(Stop::Old),
        StatusCode::TOO_MANY_REQUESTS => {
            let after = res.headers().get("retry-after");
            let seconds = after.and_then(|v| v.to_str().ok()?.parse::<i64>().ok());
            return Err(Stop::Busy(seconds.unwrap_or(900).clamp(60, 24 * 3600)));
        }
        _ => return Err(Stop::Failed),
    }
    let mut body = Vec::new();
    while let Some(part) = res.chunk().await.map_err(|_| Stop::Failed)? {
        body.extend_from_slice(&part);
        if body.len() > MOST {
            return Err(Stop::Failed);
        }
    }
    serde_json::from_slice(&body).map_err(|_| Stop::Failed)
}

/// Copilot: through the user's own `gh`, which needs no sign-in of Copilot's; only when it is the
/// same person.
async fn copilot(at: &Path) -> Result<UsageInfo, Stop> {
    let config = std::fs::read_to_string(at.join("config.json")).map_err(|_| Stop::SignedOut)?;
    let (login, host) = copilot_user(&config).ok_or(Stop::SignedOut)?;
    let args = ["api", "/copilot_internal/user", "--hostname", &host];
    let said = crate::github::gh(at, &args)
        .await
        .map_err(|_| Stop::Failed)?;
    let v: Value = serde_json::from_str(&said).map_err(|_| Stop::Failed)?;
    same_person(&v, &login)?;
    answers::copilot(&v).ok_or(Stop::NoLimits)
}

/// Another person's limits are never shown as this one's.
fn same_person(v: &Value, login: &str) -> Result<(), Stop> {
    match v["login"].as_str() {
        Some(l) if l.eq_ignore_ascii_case(login) => Ok(()),
        _ => Err(Stop::Failed),
    }
}

/// Who Copilot CLI is signed in as, and on which GitHub. Its file starts with comment lines.
fn copilot_user(config: &str) -> Option<(String, String)> {
    let lines = config.lines().filter(|l| !l.trim_start().starts_with("//"));
    let v: Value = serde_json::from_str(&lines.collect::<Vec<_>>().join("\n")).ok()?;
    let user = [
        &v["lastLoggedInUser"],
        &v["loggedInUsers"][0],
        &v["logged_in_users"][0],
    ]
    .into_iter()
    .find(|u| u.is_object())?;
    let host = user["host"].as_str().unwrap_or("github.com");
    let host = host.trim_start_matches("https://").trim_end_matches('/');
    let plain = |c: char| c.is_ascii_alphanumeric() || ".-:".contains(c);
    let ok = !host.is_empty() && !host.starts_with('-') && host.chars().all(plain);
    ok.then(|| Some((user["login"].as_str()?.to_owned(), host.to_owned())))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::test_db;
    use std::sync::Arc;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    const NOW: i64 = 1_800_000_000_000;

    /// A provider that gives these answers in turn, and what it was asked.
    async fn provider(answers: Vec<(&'static str, String)>) -> (World, Arc<Mutex<Vec<String>>>) {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = Some(format!("http://{}", l.local_addr().unwrap()));
        let asked = Arc::new(Mutex::new(Vec::new()));
        let heard = asked.clone();
        tokio::spawn(async move {
            for (head, body) in answers {
                let (mut s, _) = l.accept().await.unwrap();
                let mut buf = vec![0; 8192];
                let n = s.read(&mut buf).await.unwrap();
                let text = String::from_utf8_lossy(&buf[..n]).to_lowercase();
                heard.lock().unwrap().push(text);
                let head = format!(
                    "HTTP/1.1 {head}\r\nconnection: close\r\ncontent-length: {}\r\n\r\n",
                    body.len()
                );
                let _ = s.write_all((head + &body).as_bytes()).await;
            }
        });
        let secrets: Secrets = |_, _| Ok(None);
        (World { secrets, origin }, asked)
    }

    /// An account whose folder has this one file.
    fn account(db: &Db, client: ClientKind, file: &str, v: &Value) -> (tempfile::TempDir, Account) {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join(file), v.to_string()).unwrap();
        let dir = Some(d.path().to_path_buf());
        let a = crate::accounts::create(db, client, "W", "#fff", dir).unwrap();
        (d, a)
    }

    /// Claude's sign-in, made up.
    fn claude_file() -> Value {
        json!({ "claudeAiOauth": { "accessToken": "made-up", "expiresAt": NOW * 2 } })
    }

    const FINE: &str = "200 OK";

    #[tokio::test]
    async fn a_reading_is_stored_and_not_asked_again_at_once() {
        let (_d, db) = test_db();
        let (_f, a) = account(&db, ClientKind::Claude, token::CLAUDE_FILE, &claude_file());
        let body = json!({ "five_hour": { "utilization": 86 } }).to_string();
        let (world, asked) = provider(vec![(FINE, body.clone()), (FINE, body)]).await;
        assert_eq!(refresh(&db, &a, false, NOW, &world).await, LiveState::Ok);
        let latest = crate::usage::latest(&db, a.id).unwrap().unwrap();
        assert_eq!(latest.usage.five_hour_pct, Some(86.0));
        assert_eq!(latest.status.as_deref(), Some("live"));
        assert!(read_lately(a.id, NOW + 10 * MINUTE));
        assert!(!read_lately(a.id, NOW + 21 * MINUTE));
        // Another window asks a moment later: the same answer. The user's click asks again.
        assert_eq!(
            refresh(&db, &a, false, NOW + 1, &world).await,
            LiveState::Ok
        );
        assert_eq!(asked.lock().unwrap().len(), 1);
        assert_eq!(refresh(&db, &a, true, NOW + 1, &world).await, LiveState::Ok);
        let asked = asked.lock().unwrap();
        assert_eq!(asked.len(), 2);
        assert!(asked[0].starts_with("get /api/oauth/usage "));
        assert!(asked[0].contains("authorization: bearer made-up"));
    }

    #[tokio::test]
    async fn an_old_sign_in_is_said_and_never_follows_a_redirect() {
        let (_d, db) = test_db();
        let (_f, a) = account(&db, ClientKind::Claude, token::CLAUDE_FILE, &claude_file());
        let away = "302 Found\r\nlocation: /elsewhere";
        let (world, asked) = provider(vec![(away, String::new()), (FINE, "{}".into())]).await;
        assert_eq!(refresh(&db, &a, false, NOW, &world).await, LiveState::Old);
        assert_eq!(asked.lock().unwrap().len(), 1);
        assert_eq!(crate::usage::latest(&db, a.id).unwrap(), None);
        // An hour of quiet, then once more.
        let at = |m| NOW + m * MINUTE;
        assert_eq!(
            refresh(&db, &a, false, at(59), &world).await,
            LiveState::Old
        );
        assert_eq!(asked.lock().unwrap().len(), 1);
        assert_eq!(
            refresh(&db, &a, false, at(61), &world).await,
            LiveState::NoLimits
        );
    }

    #[tokio::test]
    async fn a_provider_that_says_wait_is_not_asked_even_by_a_click() {
        let (_d, db) = test_db();
        let (_f, a) = account(&db, ClientKind::Claude, token::CLAUDE_FILE, &claude_file());
        let busy = "429 Too Many\r\nretry-after: 600";
        let (world, asked) = provider(vec![(busy, String::new())]).await;
        assert_eq!(refresh(&db, &a, false, NOW, &world).await, LiveState::Busy);
        let state = refresh(&db, &a, true, NOW + 9 * MINUTE, &world).await;
        assert_eq!(state, LiveState::Busy);
        assert_eq!(asked.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn after_a_no_the_system_is_asked_only_when_the_user_asks() {
        let (_d, db) = test_db();
        let (_f, a) = account(&db, ClientKind::Claude, "other.json", &json!({}));
        let no = World {
            secrets: |_, _| Err(Stop::Refused),
            origin: None,
        };
        assert_eq!(refresh(&db, &a, false, NOW, &no).await, LiveState::Refused);
        let never = World {
            secrets: |_, _| panic!("asked again"),
            origin: None,
        };
        let later = NOW + 600 * MINUTE;
        assert_eq!(
            refresh(&db, &a, false, later, &never).await,
            LiveState::Refused
        );
        let gone = World {
            secrets: |_, _| Ok(None),
            origin: None,
        };
        assert_eq!(
            refresh(&db, &a, true, later, &gone).await,
            LiveState::SignedOut
        );
    }

    #[tokio::test]
    async fn a_sign_in_of_the_secret_store_is_kept_in_memory_until_turned_off() {
        let (_d, db) = test_db();
        let (_f, a) = account(&db, ClientKind::Claude, "other.json", &json!({}));
        let body = json!({ "seven_day": { "utilization": 5 } }).to_string();
        let (mut world, _) = provider(vec![(FINE, body.clone()), (FINE, body)]).await;
        world.secrets = |_, _| Ok(Some(claude_file().to_string().into()));
        assert_eq!(refresh(&db, &a, true, NOW, &world).await, LiveState::Ok);
        world.secrets = |_, _| Err(Stop::Refused);
        assert_eq!(refresh(&db, &a, true, NOW, &world).await, LiveState::Ok);
        // As `forget` does, for this account only: tests share the table.
        known().remove(&a.id);
        assert_eq!(
            refresh(&db, &a, true, NOW, &world).await,
            LiveState::Refused
        );
    }

    #[tokio::test]
    async fn gemini_first_asks_which_project_it_is() {
        let (_d, db) = test_db();
        let (d, a) = account(&db, ClientKind::Gemini, "x", &json!({}));
        std::fs::create_dir(d.path().join(".gemini")).unwrap();
        let file = json!({ "access_token": "made-up", "expiry_date": NOW * 2 });
        let path = d.path().join(".gemini").join(token::GEMINI_FILE);
        std::fs::write(path, file.to_string()).unwrap();
        let project = json!({ "cloudaicompanionProject": "p-1" }).to_string();
        let quota = json!({ "buckets": [{ "remainingFraction": 0.5, "resetTime": "x" }] });
        let (world, asked) = provider(vec![(FINE, project), (FINE, quota.to_string())]).await;
        assert_eq!(refresh(&db, &a, false, NOW, &world).await, LiveState::Ok);
        assert!(asked.lock().unwrap()[1].starts_with("post /v1internal:retrieveuserquota "));
        let latest = crate::usage::latest(&db, a.id).unwrap().unwrap();
        assert_eq!(latest.usage.long.unwrap().pct, 50.0);
    }

    #[test]
    fn copilot_is_read_for_the_same_person_only() {
        let config = "// made by Copilot\n{ \"lastLoggedInUser\": { \"login\": \"Ada\", \"host\": \"https://github.com\" } }";
        let who = copilot_user(config).unwrap();
        assert_eq!(who, ("Ada".into(), "github.com".into()));
        assert_eq!(copilot_user("{}"), None);
        let bad = r#"{ "loggedInUsers": [{ "login": "a", "host": "--x" }] }"#;
        assert_eq!(copilot_user(bad), None);
        assert_eq!(same_person(&json!({ "login": "ada" }), "Ada"), Ok(()));
        assert!(same_person(&json!({ "login": "bob" }), "Ada").is_err());
    }
}
