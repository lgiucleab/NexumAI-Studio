//! The `nexum` command as a small program of its own: it needs no window system, and on Windows
//! it has the console the app's program lacks. See `src/cli/`.

/// Runs the command.
fn main() {
    std::process::exit(nexum_lib::cli::client::main(
        std::env::args_os()
            .skip(1)
            .map(|a| a.to_string_lossy().into_owned())
            .collect(),
    ))
}
