//! What the app and the helper say to each other: frames of JSON, each with raw bytes behind it.

use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::io::{Error, ErrorKind, Result};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

/// Goes up with every change the other side can notice. The app installs the helper again when
/// the one it finds has another.
pub const VERSION: u32 = 5;
/// The oldest helper on this computer that this version of the app still talks to: one that runs
/// goes on after an update, with its programs. Raise it only when old ones no longer understand.
pub const OLDEST: u32 = 4;

/// `connect` prints this line before its first frame: whatever the host's shell files print
/// comes before it.
pub const GREETING: &[u8] = b"\nnexum-helper speaks\n";

/// The longest JSON or byte part of a frame.
pub const LONGEST: u32 = 16 * 1024 * 1024;

/// Which of a program's outputs. A terminal has only `Out`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Pipe {
    Out,
    Err,
}

/// How to start a program.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct Start {
    pub program: String,
    pub args: Vec<String>,
    /// The folder it runs in; the home folder when None.
    pub cwd: Option<String>,
    /// Variables on top of the user's own; None takes one away.
    pub env: Vec<(String, Option<String>)>,
    /// Columns and rows, to run it in a terminal.
    pub terminal: Option<(u16, u16)>,
    /// What the app wants to know about it when it comes back; the helper only keeps it.
    #[serde(default)]
    pub tag: Option<String>,
}

/// What the app asks. `id` names a program; the app makes it up.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "do", rename_all = "snake_case")]
pub enum Ask {
    /// Starts a program and shows it to this connection.
    Start {
        id: String,
        start: Start,
    },
    /// Shows a program to this connection from these places in its outputs on. The answer says
    /// how much of its input arrived.
    Attach {
        id: String,
        out: u64,
        err: u64,
    },
    /// Shows a program to this connection that knows nothing of it yet: the app was closed.
    Rejoin {
        id: String,
    },
    /// The frame's bytes are input, which starts at `at`. Bytes that arrived before are skipped.
    Input {
        id: String,
        at: u64,
    },
    /// No more input comes.
    EndInput {
        id: String,
    },
    Resize {
        id: String,
        cols: u16,
        rows: u16,
    },
    /// The app has the output up to here: the helper needs to keep only what follows.
    Seen {
        id: String,
        pipe: Pipe,
        to: u64,
    },
    /// Ends a program and all it started.
    Kill {
        id: String,
    },
    /// The app has everything of a program that ended.
    Forget {
        id: String,
    },
    /// Which programs there are.
    List,
    /// Ends every program and the helper.
    Quit,
}

/// A program, in the answer to `List`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Listed {
    pub id: String,
    pub running: bool,
    pub tag: Option<String>,
    /// Its process, while it runs.
    pub pid: Option<i32>,
    /// A terminal that went with the computer, or with the helper: only its text is left.
    pub lost: bool,
}

/// What the helper says.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "say", rename_all = "snake_case")]
pub enum Say {
    /// The first frame.
    Hello { version: u32, home: String },
    /// The ask with this number is done.
    Done { re: u64 },
    /// The program was started; its process.
    Started { re: u64, pid: Option<i32> },
    /// It is not; why, in the system's words.
    Failed { re: u64, missing: bool, why: String },
    /// The answer to `Attach`.
    Attached { re: u64, input: u64 },
    /// The answer to `Rejoin`: how much of the input arrived, and where the outputs that follow
    /// start. The frame's bytes are what its terminal shows, which has this size.
    Rejoined {
        re: u64,
        id: String,
        input: u64,
        out: u64,
        err: u64,
        terminal: Option<(u16, u16)>,
    },
    /// All input up to here arrived.
    Got { id: String, input: u64 },
    /// The answer to `List`.
    Programs { re: u64, all: Vec<Listed> },
    /// The frame's bytes are output, which starts at `at`.
    Output { id: String, pipe: Pipe, at: u64 },
    /// Nothing more comes from this output.
    End { id: String, pipe: Pipe },
    /// The program ended; no code when a signal ended it.
    Exit { id: String, code: Option<i32> },
}

/// An ask with its number, which the answer repeats.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Numbered {
    pub n: u64,
    #[serde(flatten)]
    pub ask: Ask,
}

/// Writes one frame: both lengths, the JSON, the bytes.
pub async fn write<T: Serialize>(
    to: &mut (impl AsyncWrite + Unpin),
    message: &T,
    bytes: &[u8],
) -> Result<()> {
    let json = serde_json::to_vec(message)?;
    let mut frame = Vec::with_capacity(8 + json.len() + bytes.len());
    for part in [json.len(), bytes.len()] {
        let len = u32::try_from(part).ok().filter(|l| *l <= LONGEST);
        let len = len.ok_or_else(|| Error::new(ErrorKind::InvalidInput, "frame too long"))?;
        frame.extend_from_slice(&len.to_be_bytes());
    }
    frame.extend_from_slice(&json);
    frame.extend_from_slice(bytes);
    to.write_all(&frame).await?;
    to.flush().await
}

/// Reads past [`GREETING`]; an error when it does not come.
pub async fn greeting(from: &mut (impl AsyncRead + Unpin)) -> Result<()> {
    let mut last = std::collections::VecDeque::with_capacity(GREETING.len());
    for _ in 0..LONGEST {
        if last.len() == GREETING.len() {
            last.pop_front();
        }
        last.push_back(from.read_u8().await?);
        if last.iter().eq(GREETING) {
            return Ok(());
        }
    }
    Err(Error::new(ErrorKind::InvalidData, "no greeting"))
}

/// Reads one frame; None when the other side ended between two.
pub async fn read<T: DeserializeOwned>(
    from: &mut (impl AsyncRead + Unpin),
) -> Result<Option<(T, Vec<u8>)>> {
    let json = match from.read_u32().await {
        Ok(len) => len,
        Err(e) if e.kind() == ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e),
    };
    let bytes = from.read_u32().await?;
    if json > LONGEST || bytes > LONGEST {
        return Err(Error::new(ErrorKind::InvalidData, "not a frame"));
    }
    let mut message = vec![0; json as usize];
    from.read_exact(&mut message).await?;
    let mut rest = vec![0; bytes as usize];
    from.read_exact(&mut rest).await?;
    Ok(Some((serde_json::from_slice(&message)?, rest)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn frames_come_out_as_they_went_in() {
        let mut line = vec![];
        let ask = Numbered {
            n: 7,
            ask: Ask::Input {
                id: "a".into(),
                at: 3,
            },
        };
        write(&mut line, &ask, b"\0raw").await.unwrap();
        write(
            &mut line,
            &Numbered {
                n: 8,
                ask: Ask::List,
            },
            b"",
        )
        .await
        .unwrap();
        let mut from = line.as_slice();
        assert_eq!(
            read(&mut from).await.unwrap(),
            Some((ask, b"\0raw".to_vec()))
        );
        let (second, _) = read::<Numbered>(&mut from).await.unwrap().unwrap();
        assert_eq!(second.ask, Ask::List);
        assert_eq!(read::<Numbered>(&mut from).await.unwrap(), None);
        assert!(
            read::<Numbered>(&mut b"Welcome to web!".as_slice())
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn what_a_shell_prints_first_is_passed_over() {
        let mut line = b"Welcome!\n\nnexum-helper speaks\nrest".as_slice();
        greeting(&mut line).await.unwrap();
        assert_eq!(line, b"rest");
        assert!(greeting(&mut b"bash: not found".as_slice()).await.is_err());
    }
}
