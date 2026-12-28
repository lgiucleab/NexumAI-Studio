//! The app's side of the `nexum` command: listens on the loopback for the life of the app and
//! answers only who knows the key, which is new at every start and readable by this user alone.

use super::args::{self, Command};
use super::run::{Answer, Caller, Desk};
use super::{ADDRESS, Address, Reply, Request, write_private};
use crate::automations;
use crate::commands::{AppState, Ready};
use crate::issues::{self, Filter, Issue};
use crate::relay::client::remote_sink;
use serde_json::json;
use std::future::Future;
use std::net::Ipv4Addr;
use std::path::Path;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};

/// The longest a request may be, in bytes.
const MOST: u64 = 1024 * 1024;
/// How long a caller may take to say what it wants.
const PATIENCE: Duration = Duration::from_secs(10);
/// How many issues `tasks list` shows.
const ISSUES: u32 = 50;

/// For the life of the app: answers the command.
pub fn start(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        let Ok(r) = &state.0 else { return };
        let Ok((listener, key)) = listen(&r.data_dir).await else {
            return;
        };
        serve(listener, key, move |request| {
            let app = app.clone();
            async move { answer(&app, request).await }
        })
        .await;
    });
}

/// The app ends: a start from now on (a restart after an update) must not find it.
pub fn stop(data_dir: &Path) {
    let _ = std::fs::remove_file(data_dir.join(ADDRESS));
}

/// Listens on a free port and writes down where, with a new key.
pub(super) async fn listen(data_dir: &Path) -> std::io::Result<(TcpListener, String)> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
    let mut key = [0u8; 32];
    getrandom::fill(&mut key).map_err(std::io::Error::other)?;
    let key = hex::encode(key);
    let address = Address {
        port: listener.local_addr()?.port(),
        key: key.clone(),
    };
    write_private(&data_dir.join(ADDRESS), &serde_json::to_string(&address)?)?;
    Ok((listener, key))
}

/// Answers each caller with `work`, beside the others.
pub(super) async fn serve<F>(
    listener: TcpListener,
    key: String,
    work: impl Fn(Request) -> F + Clone + Send + 'static,
) where
    F: Future<Output = Reply> + Send,
{
    loop {
        let Ok((stream, _)) = listener.accept().await else {
            // Out of files, most likely: gives the app a moment to close some.
            tokio::time::sleep(Duration::from_millis(200)).await;
            continue;
        };
        let (key, work) = (key.clone(), work.clone());
        tokio::spawn(async move {
            let _ = one(stream, &key, work).await;
        });
    }
}

/// One caller: reads its request, and answers if it knows the key.
async fn one<F>(
    mut stream: TcpStream,
    key: &str,
    work: impl Fn(Request) -> F,
) -> std::io::Result<()>
where
    F: Future<Output = Reply>,
{
    let mut line = String::new();
    let (read, mut write) = stream.split();
    let mut read = BufReader::new(read.take(MOST));
    tokio::time::timeout(PATIENCE, read.read_line(&mut line)).await??;
    let request: Request = serde_json::from_str(&line)?;
    // In constant time, so how long it takes tells nothing of the key.
    if aws_lc_rs::constant_time::verify_slices_are_equal(request.key.as_bytes(), key.as_bytes())
        .is_err()
    {
        return Ok(());
    }
    let mut answer = serde_json::to_string(&work(request).await)?;
    answer.push('\n');
    write.write_all(answer.as_bytes()).await
}

/// Does what the request asks.
async fn answer(app: &AppHandle, request: Request) -> Reply {
    let done = async {
        let (command, json) = args::parse(&request.args)?;
        let state = app.state::<AppState>();
        let r = state.0.as_ref().map_err(|e| e.message.clone())?;
        let caller = Caller {
            chat: request.chat,
            cwd: request.cwd,
        };
        let answer = work(app, r, &caller, command).await?;
        Ok::<_, String>(if json {
            answer.json.to_string()
        } else {
            answer.text
        })
    };
    match done.await {
        Ok(text) => Reply { code: 0, text },
        Err(text) => Reply { code: 1, text },
    }
}

/// The commands that need the app itself; the rest are the desk's.
async fn work(
    app: &AppHandle,
    r: &Ready,
    caller: &Caller,
    command: Command,
) -> Result<Answer, String> {
    let desk = Desk {
        svc: &r.sessions,
        db: &r.db,
        data_dir: &r.data_dir,
        sink: &|chat| remote_sink(app.clone(), chat),
        changed: &|project| {
            let _ = app.emit("sessions://changed", project);
        },
    };
    match command {
        Command::Show => {
            crate::windows::window_show(app.clone(), crate::windows::MAIN.into())
                .map_err(|e| e.message)?;
            Ok(Answer {
                text: String::new(),
                json: json!({}),
            })
        }
        Command::Link { url } => {
            crate::links::open(app, url);
            Ok(Answer {
                text: String::new(),
                json: json!({}),
            })
        }
        Command::Tasks {
            source,
            mine,
            pulls,
            search,
            project,
        } => {
            let project = desk.project(caller, project.as_deref())?;
            let filter = Filter {
                pulls,
                query: search,
                mine,
                limit: ISSUES,
            };
            let (state, logins) = (app.state(), app.state());
            let found = issues::commands::issues_list(state, logins, source, project.id, filter);
            Ok(tasks(&found.await.map_err(|e| e.message)?))
        }
        Command::RunAutomation { name } => {
            let a = desk.automation(&name)?;
            automations::commands::automations_run(app.clone(), app.state(), a.id)
                .map_err(|e| e.message)?;
            Ok(Answer {
                text: format!("Started {}", a.setup.name),
                json: json!({"id": a.id, "name": a.setup.name}),
            })
        }
        other => desk.run(caller, other).await,
    }
}

/// Issues, one a line.
fn tasks(issues: &[Issue]) -> Answer {
    let line = |i: &Issue| format!("{}  {}  [{}]  {}", i.label, i.title, i.state, i.url);
    Answer::list(issues.iter().map(line), json!(issues), "No tasks")
}
