//! The user's own `ssh` program (Phase 4 §6.8.2) against an SSH server inside the test, with a
//! config file made up here. One test: it sets a variable the whole process sees.

#[path = "common/ssh_server.rs"]
mod ssh_server;

use nexum_lib::ssh::{SshError, config, host_keys, system};
use ssh_server::{Fixture, key};

#[tokio::test]
async fn the_systems_ssh_asks_about_a_new_host_and_refuses_a_changed_one() {
    if std::process::Command::new("ssh")
        .arg("-V")
        .output()
        .is_err()
    {
        eprintln!("no ssh here");
        return;
    }
    let f = Fixture::start(30).await;
    let dir = f.dir.path().to_string_lossy().replace('\\', "/");
    let file = f.dir.path().join("config");
    let text = format!(
        "Host web\n  HostName 127.0.0.1\n  Port {}\n  User tester\n  IdentityFile \"{dir}/id_ed25519\"\n  \
         IdentitiesOnly yes\n  IdentityAgent none\n  UserKnownHostsFile \"{dir}/known_hosts\"\n  \
         GlobalKnownHostsFile none\n",
        f.port
    );
    std::fs::write(&file, text).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let key = f.dir.path().join("id_ed25519");
        std::fs::set_permissions(key, std::fs::Permissions::from_mode(0o600)).unwrap();
    }
    // SAFETY: the only test of this process, before anything reads the environment.
    unsafe { std::env::set_var("NEXUM_SSH_CONFIG", &file) };

    let host = config::resolve("web").await.unwrap();
    assert_eq!((host.user.as_str(), host.port), ("tester", f.port));
    assert_eq!(config::names(f.dir.path()), ["web"]);

    let err = system::check(&host, None).await.unwrap_err();
    assert!(
        matches!(&err, SshError::UnknownHost { fingerprint } if *fingerprint == f.fingerprint()),
        "{err:?}"
    );
    assert!(!f.known_hosts().exists(), "nothing was learned");
    let err = system::check(&host, Some("SHA256:another"))
        .await
        .unwrap_err();
    assert!(matches!(err, SshError::UnknownHost { .. }), "{err:?}");

    system::check(&host, Some(&f.fingerprint())).await.unwrap();
    // The built-in client finds what `ssh` wrote.
    let (name, port) = host.known_as();
    let known = host_keys::check(&[f.known_hosts()], name, port, &f.host_key).unwrap();
    assert_eq!(known, host_keys::HostKey::Known);
    system::check(&host, None).await.unwrap();

    std::fs::remove_file(f.known_hosts()).unwrap();
    host_keys::learn(&f.known_hosts(), name, port, key(99).public_key()).unwrap();
    let err = system::check(&host, Some(&f.fingerprint()))
        .await
        .unwrap_err();
    assert!(matches!(err, SshError::HostKeyChanged { .. }), "{err:?}");
}
