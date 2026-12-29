//! The system's own timer for automations with the app closed (Phase 4 §6.7.1): a launchd agent
//! on macOS, a systemd user timer on Linux, a scheduled task on Windows. Each starts this program
//! every minute (`closed::main`), only while some automation asked for it. All of it belongs to
//! the user's own account: nothing here needs an administrator.

use super::closed::ARGUMENT;
use std::path::{Path, PathBuf};
use std::process::Command;

/// The launchd label, the systemd unit and the task's name.
const NAME: &str = "io.github.lgiucleab.nexum.automations";

/// The program the timer starts: an AppImage's own file, not the folder it is mounted in.
pub(crate) fn program() -> std::io::Result<PathBuf> {
    match std::env::var_os("APPIMAGE") {
        Some(image) => Ok(image.into()),
        None => std::env::current_exe(),
    }
}

/// Text inside a property list.
pub(crate) fn xml(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// The launchd agent: every minute, and never a second one beside a run still going.
fn plist(program: &Path, data_dir: &Path) -> String {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>{NAME}</string>
<key>ProgramArguments</key><array>
<string>{}</string><string>{ARGUMENT}</string><string>{}</string>
</array>
<key>StartInterval</key><integer>60</integer>
</dict></plist>
"#,
        xml(&program.to_string_lossy()),
        xml(&data_dir.to_string_lossy()),
    )
}

/// A word of a systemd command line.
fn unit_word(path: &Path) -> String {
    let text = path
        .to_string_lossy()
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('%', "%%")
        .replace('$', "$$");
    format!("\"{text}\"")
}

/// The systemd service and the timer that starts it.
fn units(program: &Path, data_dir: &Path) -> (String, String) {
    (
        format!(
            "[Unit]\nDescription=NexumAI Studio automations\n\n[Service]\nType=oneshot\n\
             TimeoutStartSec=infinity\nExecStart={} {ARGUMENT} {}\n",
            unit_word(program),
            unit_word(data_dir)
        ),
        "[Unit]\nDescription=NexumAI Studio automations\n\n[Timer]\nOnCalendar=minutely\n\n\
         [Install]\nWantedBy=timers.target\n"
            .into(),
    )
}

/// The scheduled task's command line.
fn task(program: &Path, data_dir: &Path) -> String {
    format!(
        "\"{}\" {ARGUMENT} \"{}\"",
        program.display(),
        data_dir.display()
    )
}

/// Runs a system command; its own words are the error.
fn run(program: &str, args: &[&str]) -> std::io::Result<()> {
    let mut cmd = Command::new(program);
    cmd.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let out = cmd.output()?;
    if out.status.success() {
        return Ok(());
    }
    let said = String::from_utf8_lossy(&out.stderr);
    Err(std::io::Error::other(format!("{program}: {}", said.trim())))
}

/// Puts the timer in place, or takes it away. Does nothing when it is already so.
pub fn set(wanted: bool, data_dir: &Path) -> std::io::Result<()> {
    let program = program()?;
    let home = crate::commands::home_dir();
    if cfg!(target_os = "macos") {
        set_launchd(wanted, &home, &plist(&program, data_dir))
    } else if cfg!(windows) {
        set_task(wanted, data_dir, &task(&program, data_dir))
    } else {
        set_systemd(wanted, &home, units(&program, data_dir))
    }
}

/// Whether `file` holds `text`.
fn holds(file: &Path, text: &str) -> bool {
    std::fs::read_to_string(file).is_ok_and(|t| t == text)
}

/// Writes `text` to `file`, whose folder may be missing.
pub(crate) fn write(file: &Path, text: &str) -> std::io::Result<()> {
    if let Some(folder) = file.parent() {
        std::fs::create_dir_all(folder)?;
    }
    std::fs::write(file, text)
}

/// The launchd agent of this user's session.
fn set_launchd(wanted: bool, home: &Path, text: &str) -> std::io::Result<()> {
    let file = home.join(format!("Library/LaunchAgents/{NAME}.plist"));
    if wanted == file.exists() && (!wanted || holds(&file, text)) {
        return Ok(());
    }
    #[cfg(unix)]
    let user = std::os::unix::fs::MetadataExt::uid(&std::fs::metadata(home)?);
    #[cfg(not(unix))]
    let user = 0;
    if file.exists() {
        // Not loaded (yet) is fine.
        let _ = run("launchctl", &["bootout", &format!("gui/{user}/{NAME}")]);
        std::fs::remove_file(&file)?;
    }
    if wanted {
        write(&file, text)?;
        let path = file.to_string_lossy();
        run("launchctl", &["bootstrap", &format!("gui/{user}"), &path]).inspect_err(|_| {
            // Left behind, it would count as in place.
            let _ = std::fs::remove_file(&file);
        })?;
    }
    Ok(())
}

/// The systemd timer of this user.
fn set_systemd(
    wanted: bool,
    home: &Path,
    (service, timer): (String, String),
) -> std::io::Result<()> {
    let folder = home.join(".config/systemd/user");
    let files = [
        (folder.join(format!("{NAME}.service")), service),
        (folder.join(format!("{NAME}.timer")), timer),
    ];
    let unit = format!("{NAME}.timer");
    let there = files.iter().any(|(f, _)| f.exists());
    if wanted == there && (!wanted || files.iter().all(|(f, t)| holds(f, t))) {
        return Ok(());
    }
    if wanted {
        for (file, text) in &files {
            write(file, text)?;
        }
        let on = run("systemctl", &["--user", "daemon-reload"])
            .and_then(|()| run("systemctl", &["--user", "enable", "--now", &unit]));
        return on.inspect_err(|_| {
            for (file, _) in &files {
                let _ = std::fs::remove_file(file);
            }
        });
    }
    let _ = run("systemctl", &["--user", "disable", "--now", &unit]);
    for (file, _) in &files {
        let _ = std::fs::remove_file(file);
    }
    let _ = run("systemctl", &["--user", "daemon-reload"]);
    Ok(())
}

/// The scheduled task. Its command is kept in the data folder, to know whether it is in place.
fn set_task(wanted: bool, data_dir: &Path, command: &str) -> std::io::Result<()> {
    let file = data_dir.join("automations.task");
    if wanted == file.exists() && (!wanted || holds(&file, command)) {
        return Ok(());
    }
    if wanted {
        #[rustfmt::skip]
        run("schtasks", &["/Create", "/F", "/SC", "MINUTE", "/MO", "1", "/TN", NAME, "/TR", command])?;
        return write(&file, command);
    }
    run("schtasks", &["/Delete", "/F", "/TN", NAME])?;
    std::fs::remove_file(&file)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_system_starts_the_program_with_its_folder() {
        let (app, data) = (Path::new("/A & B/nexum"), Path::new("/d 100%/n"));
        let text = plist(app, data);
        assert!(text.contains("<string>/A &amp; B/nexum</string><string>--automations</string><string>/d 100%/n</string>"));
        let (service, timer) = units(app, data);
        assert!(service.contains("ExecStart=\"/A & B/nexum\" --automations \"/d 100%%/n\"\n"));
        assert!(timer.contains("OnCalendar=minutely"));
        assert_eq!(
            task(app, data),
            "\"/A & B/nexum\" --automations \"/d 100%/n\""
        );
    }

    #[test]
    fn a_timer_already_as_wanted_is_left_alone() {
        // Were anything to do, these would call the system's own tools.
        let d = tempfile::tempdir().unwrap();
        set_launchd(false, d.path(), "x").unwrap();
        set_systemd(false, d.path(), ("s".into(), "t".into())).unwrap();
        set_task(false, d.path(), "c").unwrap();
        write(
            &d.path().join(format!("Library/LaunchAgents/{NAME}.plist")),
            "x",
        )
        .unwrap();
        set_launchd(true, d.path(), "x").unwrap();
    }
}
