//! Ports of a host that are open on this computer (Phase 4 §6.8.7). Each connection to one is a
//! `nexum-helper reach` over there, over the line the helper has already: nothing more is asked
//! of the host's SSH server, and nobody but this computer can use it.

use super::place;
use crate::files::FileError;
use crate::process::output_within;
use crate::storage::{Db, StorageError};
use nexum_helper::ports::Raw;
use rusqlite::params;
use serde::Serialize;
use std::io::{Error, ErrorKind, Result};
use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr};
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::net::{TcpListener, TcpStream};
use uuid::Uuid;

/// How long the host may take to list its ports.
const LIMIT: Duration = Duration::from_secs(15);

/// A port of a host, as the window shows it.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HostPort {
    pub there: u16,
    /// What listens on it; None when nothing does, or the user can't see it.
    pub program: Option<String>,
    /// Where it is open on this computer.
    pub here: Option<u16>,
}

/// A port the user wants open, whenever the host is connected.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Saved {
    pub there: u16,
    /// The number the user chose for this computer.
    pub here: Option<u16>,
}

/// The saved ports of `host`.
pub fn saved(db: &Db, host: Uuid) -> std::result::Result<Vec<Saved>, StorageError> {
    db.with(|c| {
        c.prepare("SELECT there, here FROM ssh_forwards WHERE host_id = ?1 ORDER BY there")?
            .query_map([host.to_string()], |r| {
                Ok(Saved {
                    there: r.get(0)?,
                    here: r.get(1)?,
                })
            })?
            .collect()
    })
}

/// Saves a port of `host`, in place of what was saved for it.
pub fn save(db: &Db, host: Uuid, port: Saved) -> std::result::Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "INSERT OR REPLACE INTO ssh_forwards (host_id, there, here) VALUES (?1, ?2, ?3)",
            params![host.to_string(), port.there, port.here],
        )
    })?;
    Ok(())
}

/// Forgets a port of `host`.
pub fn unsave(db: &Db, host: Uuid, there: u16) -> std::result::Result<(), StorageError> {
    db.with(|c| {
        c.execute(
            "DELETE FROM ssh_forwards WHERE host_id = ?1 AND there = ?2",
            params![host.to_string(), there],
        )
    })?;
    Ok(())
}

/// The helper on `host`, told to do `args`.
fn helper(host: Uuid, args: &[&str]) -> Result<tokio::process::Command> {
    let home = place::helper(host)?.home();
    let mut cmd = tokio::process::Command::new(format!("{home}/.nexum-helper/nexum-helper"));
    cmd.args(args).current_dir(place::at(host, &home));
    Ok(cmd)
}

/// What listens on `host`. Other users' programs are left out: on a shared host they are no
/// business of this one.
pub async fn there(host: Uuid) -> std::result::Result<Vec<Raw>, FileError> {
    let out = output_within(helper(host, &["ports"])?, None, LIMIT)
        .await
        .map_err(|e| Error::other(e.to_string()))?;
    if !out.status.success() {
        place::helper(host)?;
        return Err(Error::other(String::from_utf8_lossy(&out.stderr).trim().to_owned()).into());
    }
    let all: Vec<Raw> = serde_json::from_slice(&out.stdout).map_err(Error::other)?;
    Ok(all.into_iter().filter(|p| p.pid.is_some()).collect())
}

/// A port of a host that is open here, until this is dropped.
pub struct Open {
    pub here: u16,
    pub addresses: Vec<SocketAddr>,
    tasks: Vec<tokio::task::JoinHandle<()>>,
}

impl Drop for Open {
    fn drop(&mut self) {
        for task in &self.tasks {
            task.abort();
        }
    }
}

/// Opens `there` of `host` on this computer: as `here`, or else under the same number (80 as
/// 10080: low ones need admin rights) or, when that is taken, any other.
pub async fn open(host: Uuid, there: u16, here: Option<u16>) -> Result<Open> {
    let listeners = match here {
        Some(port) => listen(port).await?,
        None => {
            let same = if there < 1024 { there + 10_000 } else { there };
            match listen(same).await {
                Ok(l) => l,
                Err(_) => listen(0).await?,
            }
        }
    };
    let addresses: Vec<_> = listeners.iter().flat_map(TcpListener::local_addr).collect();
    let here = addresses.first().map_or(0, SocketAddr::port);
    let take = |listener: TcpListener| {
        tokio::spawn(async move {
            // Its connections end with it.
            let mut open = tokio::task::JoinSet::new();
            loop {
                tokio::select! {
                    next = listener.accept() => match next {
                        Ok((stream, _)) => drop(open.spawn(carry(host, there, stream))),
                        Err(_) => tokio::time::sleep(Duration::from_millis(100)).await,
                    },
                    Some(_) = open.join_next() => {}
                }
            }
        })
    };
    Ok(Open {
        here,
        addresses,
        tasks: listeners.into_iter().map(take).collect(),
    })
}

/// Listens on `port` (0: any) of this computer only, on both of localhost's addresses where the
/// system has both. One that something answers on is taken, even when the system would allow it.
async fn listen(port: u16) -> Result<Vec<TcpListener>> {
    let (v4, v6) = (Ipv4Addr::LOCALHOST, Ipv6Addr::LOCALHOST);
    if port != 0
        && (TcpStream::connect((v4, port)).await.is_ok()
            || TcpStream::connect((v6, port)).await.is_ok())
    {
        return Err(ErrorKind::AddrInUse.into());
    }
    let first = TcpListener::bind((v4, port)).await?;
    let port = first.local_addr()?.port();
    let second = TcpListener::bind((v6, port)).await.ok();
    Ok(std::iter::once(first).chain(second).collect())
}

/// Carries one connection to `there` of `host`, until either side is done with it.
async fn carry(host: Uuid, there: u16, stream: TcpStream) -> Result<()> {
    let cmd = helper(host, &["reach", &there.to_string()])?;
    let mut program = crate::process::spawn(cmd).await?;
    let (mut to, mut from) = (
        program.stdin().take().expect("piped"),
        program.stdout().take().expect("piped"),
    );
    let (mut read, mut write) = stream.into_split();
    let up = async {
        tokio::io::copy(&mut read, &mut to).await?;
        drop(to);
        // The answer may still be on its way.
        std::future::pending::<Result<()>>().await
    };
    let down = async {
        tokio::io::copy(&mut from, &mut write).await?;
        write.shutdown().await
    };
    // Dropping the program ends it over there.
    tokio::select! { done = up => done, done = down => done }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ssh::hosts;
    use crate::storage::test_db;

    #[test]
    fn a_saved_port_stays_until_it_or_its_host_goes() {
        let (_dir, db) = test_db();
        let host = hosts::add(&db, "web", "Web").unwrap().unwrap();
        let port = |there, here| Saved { there, here };
        save(&db, host, port(5432, None)).unwrap();
        save(&db, host, port(80, None)).unwrap();
        save(&db, host, port(80, Some(8080))).unwrap();
        assert_eq!(
            saved(&db, host).unwrap(),
            [port(80, Some(8080)), port(5432, None)]
        );
        unsave(&db, host, 80).unwrap();
        assert_eq!(saved(&db, host).unwrap(), [port(5432, None)]);
        hosts::remove(&db, host).unwrap();
        assert_eq!(saved(&db, host).unwrap(), []);
    }
}
