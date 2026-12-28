//! The command's own side: hands the words to the open app and prints what it answers.

use super::{ADDRESS, Address, CHAT_VAR, Reply, Request, args, data_dir};
use std::io::{BufRead, BufReader, ErrorKind, Write};
use std::net::{Ipv4Addr, TcpStream};
use std::path::Path;

/// Runs the command; returns its exit code.
pub fn main(words: Vec<String>) -> i32 {
    match words.first().map(String::as_str) {
        None | Some("help" | "--help" | "-h") => return print(0, args::HELP),
        Some("--version") => return print(0, env!("CARGO_PKG_VERSION")),
        _ => {}
    }
    match ask(&data_dir(), words) {
        Ok(reply) => print(reply.code, &reply.text),
        Err(why) => print(1, &why),
    }
}

/// Prints `text` where it belongs; a reader that left (`| head`) is no failure.
fn print(code: i32, text: &str) -> i32 {
    let _ = if code == 0 {
        writeln!(std::io::stdout(), "{text}")
    } else {
        writeln!(std::io::stderr(), "nexum: {text}")
    };
    code
}

/// Sends the words to the app that keeps its data in `data` and waits for its answer.
pub(super) fn ask(data: &Path, args: Vec<String>) -> Result<Reply, String> {
    // The lock, not the file, tells: a crashed app leaves its file behind, and by now another
    // program may listen there.
    if !crate::automations::closed::app_is_open(data) {
        return Err("NexumAI Studio is not open. Open it and try again.".into());
    }
    let address: Address = std::fs::read_to_string(data.join(ADDRESS))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .ok_or("NexumAI Studio is still starting. Try again in a moment.")?;
    let request = Request {
        key: address.key,
        args,
        chat: std::env::var(CHAT_VAR).ok().and_then(|c| c.parse().ok()),
        cwd: std::env::current_dir().unwrap_or_default(),
    };
    let talk = || -> std::io::Result<Reply> {
        let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, address.port))?;
        let mut line = serde_json::to_string(&request)?;
        line.push('\n');
        stream.write_all(line.as_bytes())?;
        let mut answer = String::new();
        BufReader::new(stream).read_line(&mut answer)?;
        Ok(serde_json::from_str(&answer)?)
    };
    talk().map_err(|e| match e.kind() {
        ErrorKind::PermissionDenied => {
            "this sandbox may not reach NexumAI Studio. Run the command outside the sandbox.".into()
        }
        _ => format!("NexumAI Studio did not answer: {e}"),
    })
}

/// Whether the app is open already; then it shows its window, unless this start is a quiet one, and
/// takes the link this start came with.
/// Two apps at once would work on the same chats.
pub fn open_already(quiet: bool, link: Option<&str>) -> bool {
    let words = match link {
        Some(url) => vec!["link".into(), url.into()],
        None => vec![if quiet { "status" } else { "show" }.to_string()],
    };
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || tx.send(ask(&data_dir(), words)));
    // One that hangs must not keep the user from a new one.
    let answer = rx.recv_timeout(std::time::Duration::from_secs(5));
    matches!(answer, Ok(Ok(reply)) if reply.code == 0)
}
