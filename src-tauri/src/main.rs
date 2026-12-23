//! Nexum binary entry point. Delegates to the library so the same code can be reused by tests.

// Prevents an extra console window on Windows in release builds. Do not remove.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

/// Starts the desktop app, runs due automations without a window for the system's timer, or is
/// the `nexum` command (on Linux, where a package puts this very program on the PATH).
fn main() {
    use nexum_lib::automations::closed;
    let mut args = std::env::args_os().skip(1);
    if args.next().is_some_and(|a| a == closed::ARGUMENT) {
        if let Some(data_dir) = args.next() {
            closed::main(data_dir.into());
        }
        return;
    }
    let words: Vec<String> = std::env::args_os()
        .skip(1)
        .map(|a| a.to_string_lossy().into_owned())
        .collect();
    if words
        .first()
        .is_some_and(|w| nexum_lib::cli::args::is_command(w))
    {
        std::process::exit(nexum_lib::cli::client::main(words));
    }
    nexum_lib::run()
}
