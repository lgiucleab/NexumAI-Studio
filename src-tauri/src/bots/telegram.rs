//! The calls to Telegram's Bot API. The token is part of every address, so no address is ever
//! logged or put in an error, and nothing is followed to another one.

use super::service::BotTexts;
use reqwest::StatusCode;
use serde_json::{Value, json};
use std::time::Duration;

/// Telegram's own address.
pub const API: &str = "https://api.telegram.org";
/// How long Telegram holds a request for messages open when there are none.
const HOLD: u64 = 25;
/// The most a message may have, in UTF-16 units, as Telegram counts.
pub const LONGEST: usize = 4096;

/// Why Telegram did not do it.
#[derive(Debug, thiserror::Error)]
pub enum TelegramError {
    #[error("Telegram does not know this token")]
    Token,
    /// Another program reads this bot's messages.
    #[error("another program is using this bot")]
    Elsewhere,
    /// Too many messages: how many seconds to wait.
    #[error("Telegram asks to wait {0} s")]
    Wait(u64),
    /// Telegram's own words.
    #[error("{0}")]
    Refused(String),
    #[error("could not reach Telegram: {0}")]
    Offline(String),
}

impl TelegramError {
    /// Stable code for the frontend's translated error text.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Token => "bot.token",
            Self::Offline(_) => "bot.offline",
            _ => "bot.refused",
        }
    }
}

/// Who a token belongs to.
pub struct Me {
    pub id: i64,
    pub username: String,
}

/// One bot's line to Telegram.
#[derive(Clone)]
pub struct Telegram {
    client: reqwest::Client,
    /// The address of every method, up to its name. Holds the token.
    base: String,
}

/// Whether `token` looks like one from BotFather: anything else could change the address.
fn well_formed(token: &str) -> bool {
    token.split_once(':').is_some_and(|(id, secret)| {
        !id.is_empty()
            && id.bytes().all(|b| b.is_ascii_digit())
            && secret.len() >= 30
            && secret
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    })
}

impl Telegram {
    /// `api` is [`API`], or the tests' own server.
    pub fn new(api: &str, token: &str) -> Result<Self, TelegramError> {
        let token = token.trim();
        if !well_formed(token) {
            return Err(TelegramError::Token);
        }
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(HOLD + 15))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(offline)?;
        let base = format!("{api}/bot{token}/");
        Ok(Self { client, base })
    }

    /// Calls `method` and returns its result.
    async fn call(&self, method: &str, body: Value) -> Result<Value, TelegramError> {
        let reply = self
            .client
            .post(format!("{}{method}", self.base))
            .header("Content-Type", "application/json")
            .body(body.to_string())
            .send()
            .await
            .map_err(offline)?;
        let status = reply.status();
        let bytes = reply.bytes().await.map_err(offline)?;
        let mut v: Value = serde_json::from_slice(&bytes).unwrap_or_default();
        if v["ok"] == true {
            return Ok(v["result"].take());
        }
        Err(match status {
            StatusCode::UNAUTHORIZED | StatusCode::NOT_FOUND => TelegramError::Token,
            StatusCode::CONFLICT => TelegramError::Elsewhere,
            StatusCode::TOO_MANY_REQUESTS => {
                TelegramError::Wait(v["parameters"]["retry_after"].as_u64().unwrap_or(5))
            }
            s if s.is_client_error() => {
                TelegramError::Refused(v["description"].as_str().unwrap_or("refused").into())
            }
            // Its trouble, or a network that answers for it: tried again.
            s => TelegramError::Offline(s.to_string()),
        })
    }

    /// The bot the token belongs to.
    pub async fn me(&self) -> Result<Me, TelegramError> {
        let v = self.call("getMe", json!({})).await?;
        match (v["id"].as_i64(), v["username"].as_str()) {
            (Some(id), Some(name)) => Ok(Me {
                id,
                username: name.into(),
            }),
            _ => Err(TelegramError::Refused("no bot".into())),
        }
    }

    /// Whether a server somewhere gets this bot's messages (a webhook).
    pub async fn has_webhook(&self) -> Result<bool, TelegramError> {
        let v = self.call("getWebhookInfo", json!({})).await?;
        Ok(v["url"].as_str().is_some_and(|url| !url.is_empty()))
    }

    /// Takes the bot away from that server.
    pub async fn drop_webhook(&self) -> Result<(), TelegramError> {
        self.call("deleteWebhook", json!({})).await.map(drop)
    }

    /// What came after update `seen`; waits a while when there is nothing.
    pub async fn updates(&self, seen: i64) -> Result<Vec<Value>, TelegramError> {
        let asked = json!({
            "offset": seen + 1,
            "timeout": HOLD,
            "allowed_updates": ["message", "callback_query"],
        });
        let v = self.call("getUpdates", asked).await?;
        Ok(v.as_array().cloned().unwrap_or_default())
    }

    /// Sends a message, with one row for each button (its text and what a press sends back).
    /// Waits for the network and for Telegram's limits as long as it takes; returns its number.
    pub async fn send(
        &self,
        chat: i64,
        text: &str,
        buttons: &[(String, String)],
    ) -> Result<i64, TelegramError> {
        let mut body = json!({
            "chat_id": chat,
            "text": text,
            "link_preview_options": {"is_disabled": true},
        });
        if !buttons.is_empty() {
            let rows = buttons
                .iter()
                .map(|(text, data)| json!([{"text": text, "callback_data": data}]));
            body["reply_markup"] = json!({"inline_keyboard": rows.collect::<Vec<_>>()});
        }
        let mut pause = 2;
        loop {
            let wait = match self.call("sendMessage", body.clone()).await {
                Ok(v) => return Ok(v["message_id"].as_i64().unwrap_or_default()),
                Err(TelegramError::Wait(s)) => s,
                Err(TelegramError::Offline(_)) => pause,
                Err(e) => return Err(e),
            };
            pause = (pause * 2).min(60);
            tokio::time::sleep(Duration::from_secs(wait)).await;
        }
    }

    /// Replaces a message's text and takes its buttons away.
    pub async fn edit(&self, chat: i64, message: i64, text: &str) -> Result<(), TelegramError> {
        let body = json!({"chat_id": chat, "message_id": message, "text": text});
        self.call("editMessageText", body).await.map(drop)
    }

    /// Ends the wait of a pressed button, with a note when there is something to say.
    pub async fn pressed(&self, press: &str, note: Option<&str>) -> Result<(), TelegramError> {
        let body = json!({"callback_query_id": press, "text": note});
        self.call("answerCallbackQuery", body).await.map(drop)
    }

    /// Shows "typing…" for a few seconds.
    pub async fn typing(&self, chat: i64) -> Result<(), TelegramError> {
        let body = json!({"chat_id": chat, "action": "typing"});
        self.call("sendChatAction", body).await.map(drop)
    }

    /// The names of the bot's own commands, for Telegram's menu.
    pub async fn menu(&self, texts: &BotTexts) -> Result<(), TelegramError> {
        let commands = json!([
            {"command": "new", "description": texts.menu_new},
            {"command": "stop", "description": texts.menu_stop},
        ]);
        self.call("setMyCommands", json!({"commands": commands}))
            .await
            .map(drop)
    }
}

/// The address is left out of the message: it holds the token.
fn offline(e: reqwest::Error) -> TelegramError {
    TelegramError::Offline(e.without_url().to_string())
}

/// `text` in pieces Telegram takes, cut at the end of a line where there is one.
pub fn pieces(text: &str) -> Vec<&str> {
    let mut rest = text.trim();
    let mut all = Vec::new();
    while !rest.is_empty() {
        let mut units = 0;
        let end = rest
            .char_indices()
            .find(|(_, c)| {
                units += c.len_utf16();
                units > LONGEST
            })
            .map(|(at, _)| at);
        let Some(end) = end else {
            all.push(rest);
            break;
        };
        let cut = rest[..end].rfind('\n').filter(|at| *at > end / 2);
        let (piece, after) = rest.split_at(cut.unwrap_or(end));
        all.push(piece.trim_end());
        rest = after.trim_start();
    }
    all
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    const TOKEN: &str = "123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

    /// A Telegram that answers one call with `code` and `body`.
    async fn once(code: u16, body: &'static str) -> Telegram {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        tokio::spawn(async move {
            let (mut s, _) = l.accept().await.unwrap();
            let _ = s.read(&mut [0; 4096]).await;
            let head = format!(
                "HTTP/1.1 {code} X\r\ncontent-length: {}\r\n\r\n",
                body.len()
            );
            let _ = s.write_all((head + body).as_bytes()).await;
        });
        Telegram::new(&base, TOKEN).unwrap()
    }

    #[tokio::test]
    async fn each_refusal_is_told_apart() {
        let no = |code, body| async move { once(code, body).await.updates(0).await.unwrap_err() };
        assert!(matches!(no(401, "{}").await, TelegramError::Token));
        assert!(matches!(no(409, "{}").await, TelegramError::Elsewhere));
        let wait = no(429, r#"{"ok":false,"parameters":{"retry_after":9}}"#).await;
        assert!(matches!(wait, TelegramError::Wait(9)));
        let said = no(400, r#"{"ok":false,"description":"Bad Request"}"#).await;
        assert_eq!(said.to_string(), "Bad Request");
        assert!(matches!(no(502, "<html>").await, TelegramError::Offline(_)));
    }

    #[tokio::test]
    async fn the_token_is_in_no_error_and_nothing_else_is_taken_for_one() {
        let nobody = Telegram::new("http://127.0.0.1:1", TOKEN).unwrap();
        let e = nobody.updates(0).await.unwrap_err();
        assert!(!format!("{e} {e:?}").contains("AAAA"), "{e:?}");
        for bad in [
            "",
            "123456",
            "123456:short",
            "1:../../AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        ] {
            assert!(Telegram::new(API, bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn long_answers_are_cut_as_telegram_counts() {
        assert_eq!(pieces(" short \n"), ["short"]);
        assert!(pieces(" \n").is_empty());
        // Each of these counts double.
        let faces = "😀".repeat(LONGEST);
        let cut = pieces(&faces);
        assert_eq!(cut.len(), 2);
        assert!(cut.iter().all(|p| p.encode_utf16().count() <= LONGEST));
        let lines = format!("{}\n{}", "a".repeat(4000), "b".repeat(4000));
        assert_eq!(pieces(&lines)[1], "b".repeat(4000));
    }
}
