//! Phone control commands for the Phone page: the phones and the code of the
//! one being added, adding a phone (a fresh pairing key, which needs the Nexum
//! account), allowing one that waits, and removing one (its key is deleted and
//! the relay forgets its channel, so that phone must pair again). A forget that
//! can't reach the server is remembered and retried at the next start or
//! removal, so the phone ends on "pair again" rather than "offline" forever.

use serde::Serialize;
use tauri::{AppHandle, Manager, State};
use uuid::Uuid;

use super::client::PhoneControl;
use super::crypto::RelayKey;
use super::phones;
use crate::commands::{ApiError, AppState, Ready};
use crate::sync::transport::TokenSource;

/// What the Phone page shows.
#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PhoneStatus {
    /// Whether the Nexum account is signed in (needed to add a phone).
    pub signed_in: bool,
    /// The code on screen, until a phone uses it.
    pub code: Option<PhoneCode>,
    pub phones: Vec<PhoneInfo>,
}

/// The code that pairs the next phone.
#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PhoneCode {
    pub id: i64,
    /// The pairing link. Holds the key.
    pub link: String,
    /// The link as an SVG QR code.
    pub qr_svg: String,
}

/// A phone that used its code.
#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PhoneInfo {
    pub id: i64,
    pub name: String,
    /// The number to compare, while it waits for the user's word; the phone shows it too.
    pub number: Option<String>,
    /// Several phones paired before each one had its own key.
    pub shared: bool,
    pub connected: bool,
    /// When it was last heard (Unix ms); 0 = not known.
    pub seen: i64,
    /// Whether it gets alerts.
    pub alerts: bool,
}

/// `POST /v1/relay/<what>?channel=` with the account's token; whether it succeeded.
async fn relay_post(r: &Ready, what: &str, channel: &str) -> bool {
    let Some(sync) = &r.sync else { return false };
    let Ok(token) = sync.auth.token().await else {
        return false;
    };
    let url = format!(
        "{}/v1/relay/{what}?channel={channel}",
        sync.auth.config().base()
    );
    reqwest::Client::new()
        .post(url)
        .bearer_auth(token)
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
        .is_ok_and(|res| res.status().is_success())
}

/// Asks the server to forget the channels of removed phones; those it couldn't stay for next time.
async fn forget_gone(r: &Ready) {
    for (id, channel) in phones::gone(&r.db).unwrap_or_default() {
        if relay_post(r, "forget", &channel).await {
            let _ = phones::forgotten(&r.db, id);
        }
    }
}

/// `forget_gone` without waiting for the server.
pub fn forget_soon(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        if let Ok(r) = &app.state::<AppState>().0 {
            forget_gone(r).await;
        }
    });
}

/// The pairing link for `key`: the key rides in the fragment, which browsers never send.
fn link(r: &Ready, key: &RelayKey) -> Option<String> {
    let sync = r.sync.as_ref()?;
    Some(format!("{}/m/#{}", sync.auth.config().base(), key.to_b64()))
}

/// `text` as an SVG QR code.
fn qr(text: &str) -> Option<String> {
    let code = qrcode::QrCode::new(text.as_bytes()).ok()?;
    Some(
        code.render::<qrcode::render::svg::Color>()
            .min_dimensions(200, 200)
            .quiet_zone(true)
            .build(),
    )
}

/// The current status.
async fn status(r: &Ready, control: &PhoneControl) -> Result<PhoneStatus, ApiError> {
    let signed_in = match &r.sync {
        Some(s) => s.auth.status().await.is_ok_and(|a| a.signed_in),
        None => false,
    };
    let (open, paired): (Vec<_>, Vec<_>) = phones::list(&r.db)?
        .into_iter()
        .partition(|p| p.state == "open");
    let code = open.first().and_then(|p| {
        let link = link(r, &p.relay_key()?)?;
        let qr_svg = qr(&link)?;
        Some(PhoneCode {
            id: p.id,
            link,
            qr_svg,
        })
    });
    let now = crate::storage::now_ms();
    let phones = paired
        .into_iter()
        .map(|p| PhoneInfo {
            id: p.id,
            number: (!p.trusted())
                .then(|| p.relay_key().map(|k| k.number()))
                .flatten(),
            shared: p.state == "shared",
            connected: control.phones.connected(p.id, now),
            seen: p.newest,
            alerts: p.push.is_some(),
            name: p.name,
        })
        .collect();
    Ok(PhoneStatus {
        signed_in,
        code,
        phones,
    })
}

/// Phone control's status.
#[tauri::command]
pub async fn phone_status(
    state: State<'_, AppState>,
    control: State<'_, PhoneControl>,
) -> Result<PhoneStatus, ApiError> {
    status(state.ready()?, &control).await
}

/// Shows a code for the next phone (the one on screen, if there is one). Needs the Nexum account.
#[tauri::command]
pub async fn phone_add(
    app: AppHandle,
    state: State<'_, AppState>,
    control: State<'_, PhoneControl>,
) -> Result<PhoneStatus, ApiError> {
    crate::policy::permit(crate::policy::Feature::Phone)?;
    let r = state.ready()?;
    let now = status(r, &control).await?;
    if now.code.is_some() {
        return Ok(now);
    }
    if !now.signed_in {
        return Err(ApiError::new(
            "phone.sign_in",
            "phone control needs the Nexum account",
        ));
    }
    if now.phones.len() >= phones::MAX {
        return Err(ApiError::new(
            "phone.too_many",
            "no more phones can be added",
        ));
    }
    let key = RelayKey::generate();
    // Claimed before the QR is shown, so a phone that scans at once finds it.
    if !relay_post(r, "register", &key.channel()).await {
        return Err(ApiError::new(
            "phone.unreachable",
            "couldn't reach the sync server",
        ));
    }
    let id = phones::add(&r.db, &key)?;
    if let Some(phone) = phones::get(&r.db, id)? {
        control.start(app, &phone);
    }
    status(r, &control).await
}

/// Lets the phone that waits on `id` read and drive the chats.
#[tauri::command]
pub async fn phone_allow(
    app: AppHandle,
    state: State<'_, AppState>,
    control: State<'_, PhoneControl>,
    id: i64,
) -> Result<PhoneStatus, ApiError> {
    crate::policy::permit(crate::policy::Feature::Phone)?;
    let r = state.ready()?;
    phones::allow(&r.db, id)?;
    if let Some(phone) = phones::get(&r.db, id)? {
        // A new link: the relay tells the phone, which asks for the chats again.
        control.start(app, &phone);
    }
    status(r, &control).await
}

/// Removes phone `id` (or voids the code on screen): it must pair again.
#[tauri::command]
pub async fn phone_remove(
    app: AppHandle,
    state: State<'_, AppState>,
    control: State<'_, PhoneControl>,
    id: i64,
) -> Result<PhoneStatus, ApiError> {
    let r = state.ready()?;
    control.stop(id);
    phones::remove(&r.db, id)?;
    forget_soon(app);
    status(r, &control).await
}

/// Removes every phone, and waits for the server to forget them.
pub async fn remove_all(r: &Ready, control: &PhoneControl) -> Result<(), ApiError> {
    for phone in phones::list(&r.db)? {
        control.stop(phone.id);
        phones::remove(&r.db, phone.id)?;
    }
    forget_gone(r).await;
    Ok(())
}

/// Tells the phones that have session `id` open whether it is being written
/// in here. Does nothing while phone control is off.
#[tauri::command]
pub fn phone_typing(control: State<'_, PhoneControl>, id: Uuid, on: bool) {
    control.typing.send_replace(Some((id, on)));
}
