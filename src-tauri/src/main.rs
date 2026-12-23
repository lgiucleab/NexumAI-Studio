//! Nexum binary entry point. Delegates to the library so the same code can
//! be reused by tests and (later) by the `nexum mcp-permission` subcommand.

// Prevents an extra console window on Windows in release builds. Do not remove.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

/// Starts the desktop app, or runs due automations without a window for the system's timer.
fn main() {
    use nexum_lib::automations::closed;
    let mut args = std::env::args_os().skip(1);
    if args.next().is_some_and(|a| a == closed::ARGUMENT) {
        if let Some(data_dir) = args.next() {
            closed::main(data_dir.into());
        }
        return;
    }
    nexum_lib::run()
}
