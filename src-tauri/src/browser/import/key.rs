//! The key Chrome locks its cookies with, read once per import and never kept. This is the only
//! place that asks the system for a secret that isn't Nexum's (rule 2, exception b): macOS
//! asks the user first, and only they answer (`tests/guard_credentials.rs`).

use crate::commands::ApiError;
use zeroize::Zeroizing;

/// What Chrome's cookies are locked with here: its secret, and how often it is stretched.
pub struct Secret {
    /// Per version mark (`v10`, `v11`): the password.
    pub passwords: Vec<(&'static [u8; 3], Zeroizing<Vec<u8>>)>,
    pub rounds: u32,
}

/// Asks the macOS Keychain, which asks the user.
#[cfg(target_os = "macos")]
pub fn key() -> Result<Secret, ApiError> {
    let entry = keyring::Entry::new("Chrome Safe Storage", "Chrome").map_err(refused)?;
    let password = entry.get_password().map_err(refused)?;
    Ok(Secret {
        passwords: vec![(b"v10", Zeroizing::new(password.into_bytes()))],
        rounds: 1003,
    })
}

/// The user said no, or there is no key.
#[cfg(target_os = "macos")]
fn refused(e: keyring::Error) -> ApiError {
    let code = match e {
        keyring::Error::NoEntry => "browser.import_no_key",
        _ => "browser.import_denied",
    };
    ApiError::new(code, e)
}

/// Asks the desktop's secret service. Without one Chrome uses a fixed word, still worth trying.
// shortcut: not KDE's wallet nor the desktop portal's key (v12); those cookies count as unread.
#[cfg(target_os = "linux")]
pub fn key() -> Result<Secret, ApiError> {
    use dbus_secret_service::{EncryptionType, SecretService};
    let mut passwords = vec![(b"v10", Zeroizing::new(b"peanuts".to_vec()))];
    let found = SecretService::connect_with_max_prompt_timeout(EncryptionType::Dh, 60).and_then(
        |service| {
            let found = service.search_items([("application", "chrome")].into())?;
            let item = found.unlocked.first().or(found.locked.first());
            item.map(|i| i.ensure_unlocked().and_then(|()| i.get_secret()))
                .transpose()
        },
    );
    if let Ok(Some(password)) = found {
        passwords.push((b"v11", Zeroizing::new(password)));
    }
    Ok(Secret {
        passwords,
        rounds: 1,
    })
}

/// Chrome on Windows locks its cookies to itself: `chrome::root` never finds it there.
#[cfg(windows)]
pub fn key() -> Result<Secret, ApiError> {
    Err(ApiError::new("browser.import_locked", "Windows"))
}
