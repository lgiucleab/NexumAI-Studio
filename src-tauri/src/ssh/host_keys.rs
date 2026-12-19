//! Host keys against the user's `known_hosts` files (OpenSSH's format, hashed names included).
//! Stricter than russh's own check: a host recorded with any other key, even of another type,
//! counts as changed, and a changed key is never accepted.

use russh::keys::PublicKey;
use russh::keys::known_hosts::{known_host_keys_path, learn_known_hosts_path};
use std::path::{Path, PathBuf};

/// What the `known_hosts` files say about a host's key.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HostKey {
    /// This exact key is recorded for the host.
    Known,
    /// Nothing is recorded for the host.
    Unknown,
    /// Other keys are recorded for the host, not this one.
    Changed,
}

/// Checks `key` for `host:port` in every file of `files` that exists.
pub fn check(
    files: &[PathBuf],
    host: &str,
    port: u16,
    key: &PublicKey,
) -> Result<HostKey, russh::keys::Error> {
    let mut recorded = false;
    for file in files.iter().filter(|f| f.is_file()) {
        for (_, k) in known_host_keys_path(host, port, file)? {
            if k == *key {
                return Ok(HostKey::Known);
            }
            recorded = true;
        }
    }
    Ok(if recorded {
        HostKey::Changed
    } else {
        HostKey::Unknown
    })
}

/// Records `key` for `host:port` in `file`, as `ssh` does for a host the user trusted.
pub fn learn(
    file: &Path,
    host: &str,
    port: u16,
    key: &PublicKey,
) -> Result<(), russh::keys::Error> {
    learn_known_hosts_path(host, port, key, file)
}

#[cfg(test)]
mod tests {
    use super::*;
    use russh::keys::PrivateKey;
    use russh::keys::ssh_key::private::Ed25519Keypair;

    fn ed(seed: u8) -> PublicKey {
        PrivateKey::from(Ed25519Keypair::from_seed(&[seed; 32]))
            .public_key()
            .clone()
    }

    #[test]
    fn known_unknown_and_changed() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("known_hosts");
        let files = [file.clone(), dir.path().join("missing")];
        assert_eq!(check(&files, "box", 22, &ed(1)).unwrap(), HostKey::Unknown);
        learn(&file, "box", 22, &ed(1)).unwrap();
        assert_eq!(check(&files, "box", 22, &ed(1)).unwrap(), HostKey::Known);
        assert_eq!(check(&files, "box", 22, &ed(2)).unwrap(), HostKey::Changed);
        // Another port is another host.
        assert_eq!(
            check(&files, "box", 2222, &ed(2)).unwrap(),
            HostKey::Unknown
        );
    }

    #[test]
    fn a_key_of_another_type_is_still_a_change() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("known_hosts");
        // An ECDSA key recorded for the host, written as `ssh` would.
        std::fs::write(
            &file,
            "box ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBDDDMqfPEkTv5npRrl9bfhap5DzNSyR6ljTw5bPSizbpTGFQ8acgfIvvZLz0A4c1pcFtYm7DeCHn9gBvypuJ+fA=\n",
        )
        .unwrap();
        assert_eq!(check(&[file], "box", 22, &ed(1)).unwrap(), HostKey::Changed);
    }
}
