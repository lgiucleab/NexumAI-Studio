//! Phone control: the desktop side of the encrypted relay between Nexum and a
//! paired phone. `crypto` seals and opens the frames both ends exchange;
//! `protocol` answers phone messages, and `asks` what a phone asks the computer to do; `phones` keeps the paired phones;
//! `push` sends their alerts; `client` keeps a link to the relay for each; `commands` serves the Phone page.

pub mod asks;
pub mod client;
pub mod commands;
pub mod crypto;
pub mod phones;
pub mod protocol;
pub mod push;
