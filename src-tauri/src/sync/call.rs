//! One request to the sync server outside the sync loop, such as sharing a skill.

use super::SyncError;
use super::auth::AppAuth;
use super::transport::TokenSource;
use serde_json::Value;

/// `POST /v1/<f>` with the account's token; the JSON reply. 401/403 is
/// `Unauthorized`, 409 `Conflict`.
pub(crate) async fn call(auth: &AppAuth, f: &str, args: Value) -> Result<Value, SyncError> {
    let token = auth.token().await?;
    let resp = auth
        .http()
        .post(format!("{}/v1/{f}", auth.config().base()))
        .bearer_auth(token)
        .json(&args)
        .send()
        .await
        .map_err(|e| SyncError::Network(e.to_string()))?;
    match resp.status().as_u16() {
        200..=299 => resp
            .json()
            .await
            .map_err(|e| SyncError::Server(format!("{f}: bad reply: {e}"))),
        401 | 403 => Err(SyncError::Unauthorized),
        409 => Err(SyncError::Conflict(f.into())),
        s => Err(SyncError::Server(format!("{f}: {s}"))),
    }
}
