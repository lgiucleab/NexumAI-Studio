//! Nexum's helper on a host (Phase 4 §6.8.3): a small program the app starts over SSH. It runs
//! agents, terminals and git there, and keeps what they print until the app has it, so a dropped
//! connection loses nothing. It opens no port: the app reaches it through its own SSH connection
//! and a socket in the user's home folder.

pub mod files;
pub mod ports;
#[cfg(unix)]
mod program;
pub mod proto;
#[cfg(unix)]
pub mod server;
pub mod tree;
pub mod undo;
pub mod work;
