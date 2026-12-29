//! "Open when I sign in to the computer" (P11): one entry of the user's own account, which needs
//! no administrator. A launchd agent on macOS, an autostart file on Linux, a value of the Run key
//! on Windows (the installer takes that one away). The entry itself is the setting.

use crate::automations::timer::{program, write, xml};
use crate::commands::{ApiError, home_dir};
use std::io::Result;
use std::path::{Path, PathBuf};

/// The argument that starts the app with no window, only the icon (`tray.rs`).
pub const QUIET: &str = "--quiet";

/// The entry's file; none on Windows.
fn file(home: &Path) -> PathBuf {
    if cfg!(target_os = "macos") {
        home.join("Library/LaunchAgents/io.github.lgiucleab.nexum.login.plist")
    } else {
        home.join(".config/autostart/io.github.lgiucleab.nexum.desktop")
    }
}

/// The launchd agent. macOS reads it at the next sign-in; loading it now would start a second app.
fn plist(program: &Path) -> String {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>io.github.lgiucleab.nexum.login</string>
<key>ProgramArguments</key><array>
<string>{}</string><string>{QUIET}</string>
</array>
<key>RunAtLoad</key><true/>
<key>ProcessType</key><string>Interactive</string>
</dict></plist>
"#,
        xml(&program.to_string_lossy())
    )
}

/// The autostart file.
fn desktop(program: &Path) -> String {
    let mut path = String::new();
    for c in program.to_string_lossy().chars() {
        match c {
            // Escaped for the quotes, and that once more for the file.
            '"' | '`' | '$' => path.extend(['\\', '\\', c]),
            '\\' => path.push_str(r"\\\\"),
            '%' => path.push_str("%%"),
            _ => path.push(c),
        }
    }
    format!(
        "[Desktop Entry]\nType=Application\nName=NexumAI Studio\nExec=\"{path}\" {QUIET}\nTerminal=false\n"
    )
}

/// Puts the entry in place under `home`, or takes away that one file.
fn set_file(on: bool, home: &Path, program: &Path) -> Result<()> {
    let file = file(home);
    if on {
        let text = if cfg!(target_os = "macos") {
            plist(program)
        } else {
            desktop(program)
        };
        return write(&file, &text);
    }
    match std::fs::remove_file(&file) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// The key Windows starts programs from, and this one's name there (the installer's too).
#[cfg(windows)]
const RUN: (&str, &str) = (
    r"Software\Microsoft\Windows\CurrentVersion\Run",
    "NexumAI Studio",
);

/// Whether the entry is there.
#[tauri::command]
pub fn login_start() -> bool {
    #[cfg(windows)]
    return windows_registry::CURRENT_USER
        .open(RUN.0)
        .is_ok_and(|key| key.get_string(RUN.1).is_ok());
    #[cfg(not(windows))]
    file(&home_dir()).exists()
}

/// Puts the entry in place, or takes it away.
#[tauri::command]
pub fn login_start_set(on: bool) -> std::result::Result<(), ApiError> {
    let set = || -> Result<()> {
        let program = program()?;
        #[cfg(windows)]
        {
            let key = windows_registry::CURRENT_USER.create(RUN.0)?;
            if on {
                key.set_string(RUN.1, format!("\"{}\" {QUIET}", program.display()))?;
            } else if key.get_string(RUN.1).is_ok() {
                key.remove_value(RUN.1)?;
            }
            Ok(())
        }
        #[cfg(not(windows))]
        set_file(on, &home_dir(), &program)
    };
    set().map_err(|e| ApiError::new("login.failed", e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_entry_starts_the_app_with_no_window() {
        let app = Path::new("/A & B/100%/$x/nexum");
        assert!(
            plist(app)
                .contains("<string>/A &amp; B/100%/$x/nexum</string><string>--quiet</string>")
        );
        assert!(desktop(app).contains("Exec=\"/A & B/100%%/\\\\$x/nexum\" --quiet\n"));
    }

    #[test]
    fn off_takes_away_only_our_own_entry() {
        let d = tempfile::tempdir().unwrap();
        let ours = file(d.path());
        let other = ours.with_file_name("other");
        set_file(false, d.path(), Path::new("/n")).unwrap();
        set_file(true, d.path(), Path::new("/n")).unwrap();
        std::fs::write(&other, "x").unwrap();
        assert!(ours.exists());
        set_file(false, d.path(), Path::new("/n")).unwrap();
        assert!(!ours.exists() && other.exists());
    }
}
