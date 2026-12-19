//! The helper CEF starts for its renderer, GPU and other child processes on
//! macOS (spec step 2.22, the `cef` feature). It loads the framework from the
//! app bundle and hands the process to CEF.

/// Runs one CEF child process.
fn main() {
    let Ok(exe) = std::env::current_exe() else {
        std::process::exit(1);
    };
    let loader = cef::library_loader::LibraryLoader::new(&exe, true);
    if !loader.load() {
        std::process::exit(1);
    }
    let _ = cef::api_hash(cef::sys::CEF_API_VERSION_LAST, 0);
    let args = cef::args::Args::new();
    let code = cef::execute_process(
        Some(args.as_main_args()),
        None::<&mut cef::App>,
        std::ptr::null_mut(),
    );
    std::process::exit(code);
}
