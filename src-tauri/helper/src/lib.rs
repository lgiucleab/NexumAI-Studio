//! Nexum's helper: a small program that runs agents, terminals and git, and keeps what they print
//! until the app has it. On an SSH host (Phase 4 §6.8.3) the app starts it over SSH, and a dropped
//! connection loses nothing; on this computer (Phase 5 row 1) agents and terminals go on in it
//! while the app is closed. It opens no port: it is reached through a socket in a folder only the
//! user can open, or on Windows a named pipe of the user's (`way.rs`).

pub mod files;
pub mod ports;
mod program;
pub mod proto;
mod screen;
pub mod server;
pub mod tree;
pub mod undo;
mod way;
pub mod work;
