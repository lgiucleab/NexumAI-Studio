//! Putting the helper on a host (Phase 4 §6.8.3): the build for its system, from Nexum's release
//! with a signature that is checked, sent over the SSH connection into `~/.nexum-helper`.

use super::link::Link;
use super::{Output, SshError};
use base64::Engine;
use minisign_verify::{PublicKey, Signature};
use nexum_helper::proto::VERSION;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// The helper on a host, as `sh` finds it.
const HELPER: &str = "\"$HOME/.nexum-helper/nexum-helper\"";
/// Where releases are.
const RELEASES: &str = "https://github.com/lgiucleab/NexumAI-Studio/releases/download";
/// More than any helper weighs.
const LARGEST: u64 = 64 * 1024 * 1024;
/// How long sending it may take.
const SEND_LIMIT: Duration = Duration::from_secs(10 * 60);

/// `script` as a command any login shell passes on whole.
fn sh(script: &str) -> String {
    debug_assert!(!script.contains('\''));
    format!("sh -c '{script}'")
}

/// The command that joins stdin and stdout to the helper.
pub fn connect_command() -> String {
    sh(&format!("exec {HELPER} connect"))
}

/// The last line a command printed; None when it failed. What the host's shell files print
/// comes before it.
fn last_line(out: &Output) -> Option<String> {
    let text = String::from_utf8_lossy(&out.stdout);
    let line = text.lines().last()?.trim().to_owned();
    (out.code == Some(0)).then_some(line)
}

/// The version of the helper on a host; None when there is none.
pub async fn version(link: &Link) -> Result<Option<u32>, SshError> {
    let out = link.exec(&sh(&format!("{HELPER} version"))).await?;
    Ok(last_line(&out).and_then(|v| v.parse().ok()))
}

/// How many programs an older helper runs on a host: it can't be asked in this version's words,
/// so its child processes are counted. What can't be told counts as one, so nothing is ended.
pub async fn old_running(link: &Link) -> u32 {
    let out = link.exec("ps -A -o pid=,ppid=,args=").await;
    match out {
        Ok(out) if out.code == Some(0) => children(&String::from_utf8_lossy(&out.stdout)),
        _ => 1,
    }
}

/// How many processes in `ps` (`pid ppid args` a line) a helper's server started.
fn children(ps: &str) -> u32 {
    let rows = ps.lines().filter_map(|l| {
        let (pid, rest) = l.trim().split_once(' ')?;
        let (parent, args) = rest.trim_start().split_once(' ')?;
        Some((pid, parent, args))
    });
    let is_server = |args: &str| args.contains(".nexum-helper/nexum-helper serve");
    let servers: Vec<_> = rows.clone().filter(|r| is_server(r.2)).collect();
    rows.filter(|r| servers.iter().any(|s| s.0 == r.1)).count() as u32
}

/// The host's system as releases name it, like `linux-x86_64`.
pub async fn system(link: &Link) -> Result<String, SshError> {
    let out = link.exec("uname -sm").await?;
    let said = last_line(&out).unwrap_or_default();
    system_name(&said).ok_or(SshError::Unsupported(said))
}

/// The name for what `uname -sm` says; None for a system without a helper.
fn system_name(uname: &str) -> Option<String> {
    let (os, arch) = uname.split_once(' ')?;
    let os = match os {
        "Linux" => "linux",
        "Darwin" => "macos",
        _ => return None,
    };
    let arch = match arch {
        "x86_64" | "amd64" => "x86_64",
        "aarch64" | "arm64" => "aarch64",
        _ => return None,
    };
    Some(format!("{os}-{arch}"))
}

/// The helper for `system`, from `folder` when it was fetched before, else from the release of
/// the app's version `release`. Its signature is checked either way.
pub async fn build_for(
    system: &str,
    folder: &Path,
    release: &str,
    key: &str,
) -> Result<Vec<u8>, SshError> {
    if let Some(file) = built_here(system) {
        return Ok(tokio::fs::read(file).await?);
    }
    let name = format!("nexum-helper-{VERSION}-{system}");
    let (file, sig) = (folder.join(&name), folder.join(format!("{name}.sig")));
    if let (Ok(bytes), Ok(sig)) = (
        tokio::fs::read(&file).await,
        tokio::fs::read_to_string(&sig).await,
    ) && verify(&name, &bytes, &sig, key).is_ok()
    {
        return Ok(bytes);
    }
    let base = format!("{RELEASES}/v{release}/{name}");
    let bytes = fetch(&base).await?;
    let signature = fetch(&format!("{base}.sig")).await?;
    let signature = String::from_utf8_lossy(&signature).into_owned();
    verify(&name, &bytes, &signature, key)?;
    tokio::fs::create_dir_all(folder).await?;
    tokio::fs::write(&file, &bytes).await?;
    tokio::fs::write(&sig, &signature).await?;
    Ok(bytes)
}

/// A helper built on this computer, for a development build of the app: in `NEXUM_HELPER_DIR`,
/// or Cargo's own for a host with this computer's system.
fn built_here(system: &str) -> Option<PathBuf> {
    if !cfg!(debug_assertions) {
        return None;
    }
    let named = std::env::var_os("NEXUM_HELPER_DIR")
        .map(|dir| PathBuf::from(dir).join(format!("nexum-helper-{system}")));
    let own = format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH) == system;
    let cargos = Path::new(env!("CARGO_MANIFEST_DIR")).join("target/debug/nexum-helper");
    named
        .into_iter()
        .chain(own.then_some(cargos))
        .find(|f| f.is_file())
}

/// Fetches a file of a release.
async fn fetch(url: &str) -> Result<Vec<u8>, SshError> {
    let failed = |e: reqwest::Error| SshError::Download(e.without_url().to_string());
    let client = reqwest::Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(60))
        .build()
        .map_err(failed)?;
    let reply = client.get(url).send().await;
    let mut reply = reply.and_then(|r| r.error_for_status()).map_err(failed)?;
    let mut bytes = vec![];
    while let Some(part) = reply.chunk().await.map_err(failed)? {
        bytes.extend_from_slice(&part);
        if bytes.len() as u64 > LARGEST {
            return Err(SshError::Download("too large".into()));
        }
    }
    Ok(bytes)
}

/// Checks that `bytes` were signed as the file `name` with the app's update key.
fn verify(name: &str, bytes: &[u8], signature: &str, key: &str) -> Result<(), SshError> {
    let bad = |e: String| SshError::Download(format!("signature: {e}"));
    let text = |b64: &str| {
        let bytes = base64::engine::general_purpose::STANDARD.decode(b64.trim());
        let text = bytes.map_err(|e| e.to_string());
        text.and_then(|b| String::from_utf8(b).map_err(|e| e.to_string()))
    };
    let key = PublicKey::decode(&text(key).map_err(bad)?).map_err(|e| bad(e.to_string()))?;
    let signature =
        Signature::decode(&text(signature).map_err(bad)?).map_err(|e| bad(e.to_string()))?;
    key.verify(bytes, &signature, true)
        .map_err(|e| bad(e.to_string()))?;
    // The signature covers the name too: an old or another file of ours is not this one.
    let signed_as = signature.trusted_comment().split('\t');
    match signed_as.filter_map(|p| p.strip_prefix("file:")).next() {
        Some(n) if n == name => Ok(()),
        other => Err(bad(format!("made for {other:?}"))),
    }
}

/// Puts the helper `bytes` on a host in place of the one there, which ends with all it runs.
pub async fn send(link: &Link, bytes: &[u8]) -> Result<(), SshError> {
    // Counted before it gets its name: a line that breaks midway looks like the end.
    let script = format!(
        "umask 077; d=\"$HOME/.nexum-helper\"; mkdir -p \"$d\" && cat > \"$d/new\" && \
         [ $(wc -c < \"$d/new\") -eq {} ] && chmod 700 \"$d/new\" && \
         {{ [ ! -x {HELPER} ] || {HELPER} stop; }}; mv \"$d/new\" {HELPER} && {HELPER} version",
        bytes.len()
    );
    let sent = async {
        let mut line = link.line(&sh(&script)).await?;
        line.to.write_all(bytes).await?;
        line.to.shutdown().await?;
        drop(line.to);
        let mut said = String::new();
        line.from.read_to_string(&mut said).await?;
        Ok::<_, SshError>(said)
    };
    let said = tokio::time::timeout(SEND_LIMIT, sent)
        .await
        .map_err(|_| std::io::Error::from(std::io::ErrorKind::TimedOut))??;
    match said.lines().last().and_then(|v| v.trim().parse().ok()) {
        Some(VERSION) => Ok(()),
        _ => Err(SshError::Helper("it does not run there".into())),
    }
}

/// Ends the helper on a host and all it runs, and takes its folder away.
pub async fn remove(link: &Link) -> Result<(), SshError> {
    let script = format!("{HELPER} stop; rm -rf \"$HOME/.nexum-helper\"");
    match link.exec(&sh(&script)).await?.code {
        Some(0) => Ok(()),
        _ => Err(SshError::Helper("it could not be removed".into())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A key made for this test, and its signature of `the helper` as `nexum-helper-1-linux-x86_64`.
    const KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEYyM0FBQkU0NTg1RUYzOTAKUldTUTgxNVk1S3M2OGxsdU5CcXVydXhnQjdmQnYyV2lnc3ZSWW45cUZNazRKSThXNTM4dFdBQjAK";
    const SIGNATURE: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVTUTgxNVk1S3M2OGhETFdBVUlwSFBnOXVIdWRDc1kvZ0tXaGVJYi9mVDNMcG9xNmprNThEb0QwR0Y4bG90c21ldERtRHhveGRWaS9DWlVFRWFlODloSGdqWE1oUktJZHdRPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk4MDM4MDc1CWZpbGU6bmV4dW0taGVscGVyLTEtbGludXgteDg2XzY0CllIcFFSOVo0ck5xV3J0Zkt1elVEZUFOTFVPU3Jwc25PVEV3bGY1Rm1uY2FqV09lRUdLbzJjbWVUbkNReUZ5OHAwcjk3M081SnRtUWt2eXJLdHY5OUJRPT0K";

    #[test]
    fn only_the_signed_file_under_its_own_name_passes() {
        let name = "nexum-helper-1-linux-x86_64";
        verify(name, b"the helper", SIGNATURE, KEY).unwrap();
        assert!(verify(name, b"another one", SIGNATURE, KEY).is_err());
        assert!(verify("nexum-helper-2-linux-x86_64", b"the helper", SIGNATURE, KEY).is_err());
        assert!(verify(name, b"the helper", "", KEY).is_err());
    }

    #[test]
    fn systems_are_named_as_releases_name_them() {
        let name = |s: &str| system_name(s);
        assert_eq!(name("Linux x86_64").as_deref(), Some("linux-x86_64"));
        assert_eq!(name("Darwin arm64").as_deref(), Some("macos-aarch64"));
        assert_eq!(name("Linux armv7l"), None);
        assert_eq!(name("MINGW64_NT-10.0 x86_64"), None);
        assert_eq!(name(""), None);
    }

    #[test]
    fn an_old_helpers_programs_are_its_servers_children() {
        let ps = "    1     0 /sbin/init\n  90     1 /home/u/.nexum-helper/nexum-helper serve\n\
                  \x20 91    90 claude -p\n 92 90 -zsh\n 93 92 vim\n 94 1 claude\n";
        assert_eq!(children(ps), 2);
        assert_eq!(children("1 0 /sbin/init\n"), 0);
    }

    #[test]
    fn what_a_shell_prints_first_is_no_answer() {
        let out = |code, text: &str| Output {
            code: Some(code),
            stdout: text.into(),
            stderr: vec![],
        };
        assert_eq!(last_line(&out(0, "Welcome!\n1\n")).as_deref(), Some("1"));
        assert_eq!(last_line(&out(127, "1\n")), None);
        assert_eq!(last_line(&out(0, "")), None);
    }
}
