//! Alerts on the phone (Web Push). When a chat needs the user or ends its turn, the computer
//! encrypts a short note for each phone that asked for alerts (RFC 8291), signs the request with
//! its own key (VAPID, RFC 8292) and posts it to the push service of that phone's browser. The
//! service sees only sealed bytes. The note holds the chat's name and what happened, never what
//! the agent wrote. A phone whose page is on screen gets none.

use std::sync::LazyLock;
use std::time::Duration;

use aws_lc_rs::agreement::{ECDH_P256, PrivateKey, UnparsedPublicKey, agree};
use aws_lc_rs::rand::SystemRandom;
use aws_lc_rs::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair};
use aws_lc_rs::{aead, hmac};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::broadcast::error::RecvError;
use uuid::Uuid;

use super::client::PhoneControl;
use super::phones;
use crate::commands::{AppState, Ready};
use crate::events::AgentEvent;
use crate::sessions;
use crate::storage::Db;

/// The `sync_secrets` name of the key that signs alerts (PKCS#8).
const SIGNING_SECRET: &str = "push_vapid";
/// How long a push service keeps an alert for a phone that is off, in seconds.
const TTL: &str = "86400";
/// Longest chat name in an alert, in characters.
const TITLE_MAX: usize = 100;

/// Where a phone's alerts go, and its words for them, as the phone sent it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Target {
    pub endpoint: String,
    /// The browser's public key and its secret, base64url.
    pub p256dh: String,
    pub auth: String,
    pub texts: Texts,
}

/// The second line of an alert, in the phone's language.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Texts {
    pub ask: String,
    pub done: String,
    pub failed: String,
}

/// Whether `target` is one this computer may post to: a browser's own push service, over HTTPS,
/// with a key that can be used.
pub fn accepted(target: &Target) -> bool {
    let Ok(url) = reqwest::Url::parse(&target.endpoint) else {
        return false;
    };
    let host = url.host_str().unwrap_or_default();
    let known = matches!(
        host,
        "fcm.googleapis.com" | "updates.push.services.mozilla.com"
    ) || host.ends_with(".push.apple.com")
        || host.ends_with(".notify.windows.com");
    known
        && url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && seal(target, b"").is_some()
}

/// HMAC-SHA-256, the only step HKDF needs for keys this short.
fn mac(key: &[u8], data: &[&[u8]]) -> hmac::Tag {
    let mut ctx = hmac::Context::with_key(&hmac::Key::new(hmac::HMAC_SHA256, key));
    data.iter().for_each(|d| ctx.update(d));
    ctx.sign()
}

/// `plain` encrypted for `target` with a fresh key; `None` when its keys are unusable.
fn seal(target: &Target, plain: &[u8]) -> Option<Vec<u8>> {
    let mut salt = [0; 16];
    aws_lc_rs::rand::fill(&mut salt).ok()?;
    seal_with(target, plain, &PrivateKey::generate(&ECDH_P256).ok()?, salt)
}

/// RFC 8291: one `aes128gcm` record, with our public key in its header.
fn seal_with(target: &Target, plain: &[u8], ours: &PrivateKey, salt: [u8; 16]) -> Option<Vec<u8>> {
    let theirs = B64.decode(&target.p256dh).ok()?;
    let auth = B64.decode(&target.auth).ok()?;
    let public = ours.compute_public_key().ok()?;
    let ikm = agree(
        ours,
        UnparsedPublicKey::new(&ECDH_P256, &theirs),
        (),
        |shared| {
            let key = mac(&auth, &[shared]);
            Ok(mac(
                key.as_ref(),
                &[b"WebPush: info\0", &theirs, public.as_ref(), &[1]],
            ))
        },
    )
    .ok()?;
    let prk = mac(&salt, &[ikm.as_ref()]);
    let key = mac(prk.as_ref(), &[b"Content-Encoding: aes128gcm\0\x01"]);
    let nonce = mac(prk.as_ref(), &[b"Content-Encoding: nonce\0\x01"]);
    let key = aead::UnboundKey::new(&aead::AES_128_GCM, &key.as_ref()[..16]).ok()?;
    let nonce = aead::Nonce::try_assume_unique_for_key(&nonce.as_ref()[..12]).ok()?;
    // 2 marks the last record.
    let mut body = [plain, &[2]].concat();
    aead::LessSafeKey::new(key)
        .seal_in_place_append_tag(nonce, aead::Aad::empty(), &mut body)
        .ok()?;
    let mut out = salt.to_vec();
    out.extend(4096u32.to_be_bytes());
    out.push(public.as_ref().len() as u8);
    out.extend(public.as_ref());
    out.extend(body);
    Some(out)
}

/// The key that signs alerts, made the first time.
fn signing_key(db: &Db) -> Option<EcdsaKeyPair> {
    let alg = &ECDSA_P256_SHA256_FIXED_SIGNING;
    if let Some(kept) = crate::sync::secret_get(db, SIGNING_SECRET).ok()? {
        return EcdsaKeyPair::from_pkcs8(alg, &kept).ok();
    }
    let key = EcdsaKeyPair::generate(alg).ok()?;
    crate::sync::secret_put(db, SIGNING_SECRET, key.to_pkcs8v1().ok()?.as_ref()).ok()?;
    Some(key)
}

/// The public half, which a phone needs to ask its browser for alerts.
pub fn public_key(db: &Db) -> Option<String> {
    Some(B64.encode(signing_key(db)?.public_key().as_ref()))
}

/// The `Authorization` header for a post to `endpoint`, good for 12 hours from `now` (in seconds).
/// `subject` says who sends: the app's site, never the user.
fn authorization(db: &Db, endpoint: &str, subject: &str, now: i64) -> Option<String> {
    let key = signing_key(db)?;
    let aud = reqwest::Url::parse(endpoint)
        .ok()?
        .origin()
        .ascii_serialization();
    let claims = json!({"aud": aud, "exp": now + 12 * 3600, "sub": subject});
    let signed = format!(
        "{}.{}",
        B64.encode(r#"{"typ":"JWT","alg":"ES256"}"#),
        B64.encode(claims.to_string())
    );
    let sig = key.sign(&SystemRandom::new(), signed.as_bytes()).ok()?;
    Some(format!(
        "vapid t={signed}.{}, k={}",
        B64.encode(sig.as_ref()),
        B64.encode(key.public_key().as_ref())
    ))
}

/// What an alert about `event` says; `None` when there is nothing to tell. `asks` says whether a
/// permission request still waits: one a rule answered never did.
fn line<'a>(texts: &'a Texts, event: &AgentEvent, asks: impl Fn(&str) -> bool) -> Option<&'a str> {
    match event {
        AgentEvent::PermissionRequest { id, .. } if asks(id) => Some(&texts.ask),
        AgentEvent::TurnEnd { is_error: true, .. } => Some(&texts.failed),
        AgentEvent::TurnEnd { .. } => Some(&texts.done),
        _ => None,
    }
}

/// Deletes the alert address of phone `id` when the service answered that it is gone.
fn settle(db: &Db, id: i64, status: u16) {
    if matches!(status, 404 | 410) {
        let _ = phones::set_push(db, id, None);
    }
}

/// Posts to a push service: no redirects, so an accepted address can't lead anywhere else.
static HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(15))
        .build()
        .expect("a plain HTTP client")
});

/// Sends `note` about chat `chat` to `target`; the service's answer, or `None` without one.
async fn post(r: &Ready, target: &Target, chat: Uuid, note: &serde_json::Value) -> Option<u16> {
    let subject = r.sync.as_ref()?.auth.config().base().to_string();
    let now = chrono::Utc::now().timestamp();
    let sent = HTTP
        .post(&target.endpoint)
        .header(
            "authorization",
            authorization(&r.db, &target.endpoint, &subject, now)?,
        )
        .header("content-encoding", "aes128gcm")
        .header("ttl", TTL)
        .header("urgency", "high")
        // A newer alert of the same chat replaces one that was not delivered yet.
        .header("topic", chat.simple().to_string())
        .body(seal(target, note.to_string().as_bytes())?)
        .send()
        .await;
    Some(sent.ok()?.status().as_u16())
}

/// Tells the phones about `event` in chat `chat`.
async fn tell(app: &AppHandle, r: &Ready, chat: Uuid, event: &AgentEvent) {
    let now = crate::storage::now_ms();
    let heard = app.state::<PhoneControl>().phones.clone();
    for phone in phones::list(&r.db).unwrap_or_default() {
        let target = phone.push.as_deref().map(serde_json::from_str::<Target>);
        let Some(Ok(target)) = target else { continue };
        if !phone.trusted() || heard.on_screen(phone.id, now) {
            continue;
        }
        // A step towards a goal is no answer yet.
        if matches!(
            event,
            AgentEvent::TurnEnd {
                is_error: false,
                ..
            }
        ) && r.sessions.pursues(chat)
        {
            continue;
        }
        let Some(body) = line(&target.texts, event, |id| r.sessions.asks(chat, id)) else {
            continue;
        };
        let Ok(Some(s)) = sessions::get(&r.db, chat) else {
            continue;
        };
        if s.handed_to.is_some() || s.origin_device.is_some() || s.archived_at.is_some() {
            continue;
        }
        let title: String = s.title.chars().take(TITLE_MAX).collect();
        let note = json!({"id": chat, "title": title, "body": body});
        if let Some(status) = post(r, &target, chat, &note).await {
            settle(&r.db, phone.id, status);
            if matches!(status, 404 | 410) {
                let _ = app.emit("phone://changed", ());
            }
        }
    }
}

/// Sends alerts for as long as the app runs.
pub fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        let Ok(r) = &state.0 else { return };
        let mut feed = r.sessions.subscribe();
        loop {
            match feed.recv().await {
                Ok((chat, event))
                    if matches!(
                        event,
                        AgentEvent::PermissionRequest { .. } | AgentEvent::TurnEnd { .. }
                    ) =>
                {
                    // Aside: a slow service must not make this miss events.
                    let app = app.clone();
                    tauri::async_runtime::spawn(async move {
                        if let Ok(r) = &app.state::<AppState>().0 {
                            tell(&app, r, chat, &event).await;
                        }
                    });
                }
                Ok(_) | Err(RecvError::Lagged(_)) => {}
                Err(RecvError::Closed) => return,
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::test_db;

    fn target(endpoint: &str) -> Target {
        // The receiver of RFC 8291, appendix A.
        Target {
            endpoint: endpoint.into(),
            p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4".into(),
            auth: "BTBZMqHH6r4Tts7J_aSIgg".into(),
            texts: Texts { ask: "Needs you".into(), done: "Done".into(), failed: "Failed".into() },
        }
    }

    /// The example of RFC 8291, section 5 and appendix A, byte for byte.
    #[test]
    fn an_alert_is_sealed_as_the_standard_says() {
        let key = PrivateKey::from_private_key(
            &ECDH_P256,
            &B64.decode("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw")
                .unwrap(),
        )
        .unwrap();
        let salt = B64
            .decode("DGv6ra1nlYgDCS1FRnbzlw")
            .unwrap()
            .try_into()
            .unwrap();
        let body = seal_with(
            &target("https://fcm.googleapis.com/x"),
            b"When I grow up, I want to be a watermelon",
            &key,
            salt,
        )
        .unwrap();
        assert_eq!(
            B64.encode(body),
            "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
        );
    }

    /// A phone must not make this computer call any address it likes.
    #[test]
    fn only_the_push_services_of_the_browsers_are_called() {
        for ok in [
            "https://fcm.googleapis.com/fcm/send/abc",
            "https://updates.push.services.mozilla.com/wpush/v2/abc",
            "https://web.push.apple.com/abc",
            "https://wns2-par02p.notify.windows.com/w/?token=abc",
        ] {
            assert!(accepted(&target(ok)), "{ok}");
        }
        for bad in [
            "http://fcm.googleapis.com/x",
            "https://fcm.googleapis.com:8443/x",
            "https://user@fcm.googleapis.com/x",
            "https://fcm.googleapis.com.evil.example/x",
            "https://evilnotify.windows.com/x",
            "https://localhost/x",
            "https://192.168.1.1/x",
            "not an address",
        ] {
            assert!(!accepted(&target(bad)), "{bad}");
        }
        let mut broken = target("https://web.push.apple.com/abc");
        broken.p256dh = "AAAA".into();
        assert!(!accepted(&broken));
    }

    #[test]
    fn the_signing_key_is_made_once() {
        let (_d, db) = test_db();
        let first = public_key(&db).unwrap();
        assert_eq!(first, public_key(&db).unwrap());
        // An uncompressed P-256 point, as `applicationServerKey` wants it.
        assert_eq!(B64.decode(first).unwrap().len(), 65);
    }

    /// The signature is checked with the public key the phone subscribed with.
    #[test]
    fn the_request_is_signed_for_that_push_service_only() {
        let (_d, db) = test_db();
        let header =
            authorization(&db, "https://web.push.apple.com/abc", "https://x", 1000).unwrap();
        let (token, key) = header
            .strip_prefix("vapid t=")
            .unwrap()
            .split_once(", k=")
            .unwrap();
        let (signed, sig) = token.rsplit_once('.').unwrap();
        aws_lc_rs::signature::UnparsedPublicKey::new(
            &aws_lc_rs::signature::ECDSA_P256_SHA256_FIXED,
            B64.decode(key).unwrap(),
        )
        .verify(signed.as_bytes(), &B64.decode(sig).unwrap())
        .unwrap();
        let claims: serde_json::Value =
            serde_json::from_slice(&B64.decode(signed.split_once('.').unwrap().1).unwrap())
                .unwrap();
        assert_eq!(
            claims,
            json!({"aud": "https://web.push.apple.com", "exp": 1000 + 12 * 3600, "sub": "https://x"})
        );
    }

    #[test]
    fn an_alert_says_what_happened_and_nothing_the_agent_wrote() {
        let texts = target("").texts;
        let ask = AgentEvent::PermissionRequest {
            id: "r".into(),
            tool: "Bash".into(),
            input: json!({"command": "secret"}),
        };
        let end = |is_error| AgentEvent::TurnEnd {
            cost_usd: None,
            is_error,
            duration_ms: None,
            context_tokens: None,
            context_window: None,
        };
        assert_eq!(line(&texts, &ask, |_| true), Some("Needs you"));
        // A rule answered it: nobody has to do anything.
        assert_eq!(line(&texts, &ask, |_| false), None);
        assert_eq!(line(&texts, &end(false), |_| true), Some("Done"));
        assert_eq!(line(&texts, &end(true), |_| true), Some("Failed"));
        assert_eq!(line(&texts, &AgentEvent::Idle, |_| true), None);
    }

    /// The service says the phone took its permission back: its address is deleted.
    #[tokio::test]
    async fn an_address_the_service_no_longer_knows_is_deleted() {
        let (_d, db) = test_db();
        let id = phones::add(&db, &super::super::crypto::RelayKey::generate()).unwrap();
        for (status, kept) in [(201, true), (500, true), (410, false)] {
            phones::set_push(&db, id, Some("{}")).unwrap();
            settle(&db, id, status);
            assert_eq!(
                phones::get(&db, id).unwrap().unwrap().push.is_some(),
                kept,
                "{status}"
            );
        }
    }
}
