//! Fetches a speech model: file after file into a `.part` folder, each checked against the
//! catalog's size and SHA-256, and only then moved into place. Files already fetched and checked
//! are kept, so trying again goes on from the last whole file.

use super::SpeechError;
use super::catalog::{Model, ModelFile};
use aws_lc_rs::digest;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::io::AsyncWriteExt;

/// Where the models come from.
pub const HOST: &str = "https://huggingface.co";

/// The folder a model is fetched into.
pub fn partial(root: &Path, model: &Model) -> PathBuf {
    root.join(format!("{}.part", model.id))
}

/// An HTTPS-only client that gives up on a connection gone silent, not on a slow one.
pub fn client() -> Result<reqwest::Client, SpeechError> {
    reqwest::Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| SpeechError::Download(e.to_string()))
}

/// Fetches `model` from `host` into `root`, telling `progress` how many bytes are here so far.
pub async fn fetch(
    client: &reqwest::Client,
    host: &str,
    root: &Path,
    model: &Model,
    progress: impl Fn(u64),
) -> Result<(), SpeechError> {
    let part = partial(root, model);
    tokio::fs::create_dir_all(&part).await?;
    let mut done = 0;
    for file in model.files {
        let to = part.join(file.name);
        // Only a checked file has its final name.
        if !to.exists() {
            let url = format!(
                "{host}/{}/resolve/{}/{}",
                model.repo, model.revision, file.name
            );
            fetch_file(client, &url, &to, file, |n| progress(done + n)).await?;
        }
        done += file.bytes;
        progress(done);
    }
    let dir = root.join(model.id);
    if dir.exists() {
        tokio::fs::remove_dir_all(&dir).await?;
    }
    tokio::fs::rename(part, dir).await?;
    Ok(())
}

/// Fetches one file next to `to`, checks it, and gives it its name.
async fn fetch_file(
    client: &reqwest::Client,
    url: &str,
    to: &Path,
    file: &ModelFile,
    progress: impl Fn(u64),
) -> Result<(), SpeechError> {
    let failed = |e: reqwest::Error| SpeechError::Download(e.without_url().to_string());
    let mut reply = client
        .get(url)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(failed)?;
    let tmp = to.with_file_name(format!("{}.tmp", file.name));
    let mut out = tokio::fs::File::create(&tmp).await?;
    let mut hash = digest::Context::new(&digest::SHA256);
    let mut got = 0;
    while let Some(chunk) = reply.chunk().await.map_err(failed)? {
        got += chunk.len() as u64;
        // Never more than was promised, whatever the server sends.
        if got > file.bytes {
            break;
        }
        hash.update(&chunk);
        out.write_all(&chunk).await?;
        progress(got);
    }
    out.sync_all().await?;
    drop(out);
    if got != file.bytes || hex::encode(hash.finish()) != file.sha256 {
        tokio::fs::remove_file(&tmp).await?;
        return Err(SpeechError::Corrupt(file.name));
    }
    tokio::fs::rename(tmp, to).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::speech::{catalog::Family, delete, is_downloaded};
    use std::sync::Mutex;
    use tokio::io::AsyncReadExt;

    /// "hello" and "world!".
    const SMALL: Model = Model {
        id: "small",
        family: Family::Whisper,
        repo: "someone/model",
        revision: "abc",
        files: &[
            ModelFile {
                name: "a.onnx",
                bytes: 5,
                sha256: "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
            },
            ModelFile {
                name: "tokens.txt",
                bytes: 6,
                sha256: "711e9609339e92b03ddc0a211827dba421f38f9ed8b9d806e1ffdd8c15ffa03d",
            },
        ],
    };

    /// A server that answers each request with the next body; returns its address and what was asked.
    async fn serve(bodies: Vec<&'static str>) -> (String, std::sync::Arc<Mutex<Vec<String>>>) {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let host = format!("http://{}", l.local_addr().unwrap());
        let asked = std::sync::Arc::new(Mutex::new(Vec::new()));
        let log = asked.clone();
        tokio::spawn(async move {
            for body in bodies {
                let (mut s, _) = l.accept().await.unwrap();
                let mut buf = [0; 2048];
                let n = s.read(&mut buf).await.unwrap();
                let line = String::from_utf8_lossy(&buf[..n]);
                log.lock()
                    .unwrap()
                    .push(line.split(' ').nth(1).unwrap().to_string());
                let head = format!(
                    "HTTP/1.1 200 OK\r\nconnection: close\r\ncontent-length: {}\r\n\r\n{body}",
                    body.len()
                );
                s.write_all(head.as_bytes()).await.unwrap();
            }
        });
        (host, asked)
    }

    /// A whole model lands in its folder, with the progress told, and can be deleted.
    #[tokio::test]
    async fn fetches_checks_and_deletes() {
        let root = tempfile::tempdir().unwrap();
        let (host, asked) = serve(vec!["hello", "world!"]).await;
        let seen = Mutex::new(Vec::new());
        let c = reqwest::Client::new();
        fetch(&c, &host, root.path(), &SMALL, |n| {
            seen.lock().unwrap().push(n)
        })
        .await
        .unwrap();
        assert_eq!(seen.lock().unwrap().last(), Some(&11));
        assert_eq!(
            asked.lock().unwrap()[0],
            "/someone/model/resolve/abc/a.onnx"
        );
        assert!(is_downloaded(root.path(), &SMALL));
        assert!(!partial(root.path(), &SMALL).exists());
        delete(root.path(), &SMALL).unwrap();
        assert!(!is_downloaded(root.path(), &SMALL));
    }

    /// A changed file is refused and not kept; trying again fetches only what is missing.
    #[tokio::test]
    async fn refuses_a_changed_file_and_goes_on_from_the_last_good_one() {
        let root = tempfile::tempdir().unwrap();
        let c = reqwest::Client::new();
        for bodies in [
            vec!["hello", "wor1d!"],
            vec!["world! and more"],
            vec!["wor"],
        ] {
            let (host, _) = serve(bodies).await;
            let e = fetch(&c, &host, root.path(), &SMALL, |_| {})
                .await
                .unwrap_err();
            assert!(matches!(e, SpeechError::Corrupt("tokens.txt")), "{e}");
            assert!(!is_downloaded(root.path(), &SMALL));
        }
        let (host, asked) = serve(vec!["world!"]).await;
        fetch(&c, &host, root.path(), &SMALL, |_| {}).await.unwrap();
        assert_eq!(asked.lock().unwrap().len(), 1);
        assert!(is_downloaded(root.path(), &SMALL));
    }
}
