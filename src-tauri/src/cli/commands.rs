//! What Settings → Terminal calls for the `nexum` command.

use super::install::{self, CommandStatus};
use crate::commands::ApiError;

/// Whether the user's own terminals have the command.
#[tauri::command]
pub fn cli_status() -> CommandStatus {
    install::status()
}

/// Puts the command in the user's own terminals, or takes it away.
#[tauri::command]
pub fn cli_set(on: bool) -> Result<CommandStatus, ApiError> {
    install::set(on).map_err(|e| ApiError::new("cli.install", e))
}
