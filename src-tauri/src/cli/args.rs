//! The words of the `nexum` command, read into what they ask for.

use crate::issues::Source;
use std::collections::HashMap;

/// What `nexum help` prints.
pub const HELP: &str = r#"nexum: work with the open NexumAI Studio app

  nexum status
  nexum projects list
  nexum worktree list [--project P]
  nexum worktree create --name NAME [--agent codex] [--project P] [--base REF]
                        [--model M] [--effort E] [--link URL] ["what to do"]
  nexum worker start --name NAME [--agent A] [--model M] [--effort E] "the task"
                        a worktree whose agent reports to the chat you are in
  nexum worker list
  nexum chat list [--project P]
  nexum chat read CHAT                     its last reply
  nexum chat send CHAT "text"
  nexum chat wait CHAT [--timeout SECONDS] until it is done or asks something
  nexum tasks list --source github|gitlab|linear|jira [--mine] [--pulls]
                        [--search TEXT] [--project P]
  nexum automations list
  nexum automations run NAME

CHAT is a chat's title, branch or id. Without --project, the project of the
folder or chat you are in. --json prints JSON."#;

/// The first words that make the app's own program act as the command.
const GROUPS: [&str; 9] = [
    "status",
    "projects",
    "worktree",
    "worker",
    "chat",
    "tasks",
    "automations",
    "help",
    "--help",
];

/// Options that take a value.
const VALUES: [&str; 11] = [
    "project", "name", "agent", "base", "model", "effort", "link", "timeout", "source", "search",
    "prompt",
];
/// Options that are on or off.
const SWITCHES: [&str; 3] = ["mine", "pulls", "json"];

/// How long `chat wait` waits unless told otherwise, in seconds.
const WAIT: u64 = 600;

/// Whether the program was started as the `nexum` command.
pub fn is_command(first: &str) -> bool {
    GROUPS.contains(&first)
}

/// What the words ask for.
#[derive(Debug, PartialEq)]
pub enum Command {
    Status,
    /// The app was started again: the open one shows its window. Not in the help.
    Show,
    /// The app was started again to open one of its links. Not in the help.
    Link {
        url: String,
    },
    Projects,
    Worktrees {
        project: Option<String>,
    },
    Create(Create),
    /// A worktree whose agent works for the calling chat.
    StartWorker(Create),
    Workers,
    Chats {
        project: Option<String>,
    },
    Read {
        chat: String,
    },
    Send {
        chat: String,
        text: String,
    },
    Wait {
        chat: String,
        secs: u64,
    },
    Tasks {
        source: Source,
        mine: bool,
        pulls: bool,
        search: String,
        project: Option<String>,
    },
    Automations,
    RunAutomation {
        name: String,
    },
}

/// A worktree to make, with its chat.
#[derive(Debug, Default, PartialEq)]
pub struct Create {
    pub name: String,
    pub agent: Option<String>,
    pub project: Option<String>,
    pub base: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub link: Option<String>,
    pub prompt: Option<String>,
}

/// The words taken apart: what stands alone, options with a value, and switches.
struct Words {
    plain: Vec<String>,
    values: HashMap<String, String>,
    on: Vec<String>,
}

impl Words {
    fn read(args: &[String]) -> Result<Self, String> {
        let mut w = Self {
            plain: Vec::new(),
            values: HashMap::new(),
            on: Vec::new(),
        };
        let mut rest = args.iter();
        while let Some(arg) = rest.next() {
            if arg == "--" {
                w.plain.extend(rest.cloned());
                break;
            }
            let Some(option) = arg.strip_prefix("--") else {
                w.plain.push(arg.clone());
                continue;
            };
            let (name, joined) = match option.split_once('=') {
                Some((name, value)) => (name, Some(value.to_string())),
                None => (option, None),
            };
            if SWITCHES.contains(&name) && joined.is_none() {
                w.on.push(name.into());
            } else if VALUES.contains(&name) {
                let value = joined.or_else(|| rest.next().cloned());
                let value = value.ok_or_else(|| format!("--{name} needs a value"))?;
                w.values.insert(name.into(), value);
            } else {
                return Err(format!("unknown option --{name}; see nexum help"));
            }
        }
        Ok(w)
    }

    /// Takes the switch `name`.
    fn switch(&mut self, name: &str) -> bool {
        let had = self.on.len();
        self.on.retain(|o| o != name);
        self.on.len() < had
    }

    /// Takes the option `name`.
    fn value(&mut self, name: &str) -> Option<String> {
        self.values.remove(name)
    }

    /// Takes the next word that stands alone.
    fn word(&mut self, what: &str) -> Result<String, String> {
        if self.plain.is_empty() {
            return Err(format!("missing {what}; see nexum help"));
        }
        Ok(self.plain.remove(0))
    }
}

/// Reads the words; the second value is whether to answer in JSON.
pub fn parse(args: &[String]) -> Result<(Command, bool), String> {
    let mut w = Words::read(args)?;
    let json = w.switch("json");
    let group = w.word("command")?;
    let action = match group.as_str() {
        "status" | "show" => String::new(),
        _ => w.word("command")?,
    };
    let command = match (group.as_str(), action.as_str()) {
        ("status", _) => Command::Status,
        ("show", _) => Command::Show,
        ("link", _) => Command::Link { url: action },
        ("projects", "list") => Command::Projects,
        ("worktree", "list") => Command::Worktrees {
            project: w.value("project"),
        },
        ("worktree", "create") => Command::Create(Create {
            name: w.value("name").ok_or("worktree create needs --name")?,
            agent: w.value("agent"),
            project: w.value("project"),
            base: w.value("base"),
            model: w.value("model"),
            effort: w.value("effort"),
            link: w.value("link"),
            prompt: w.value("prompt").or_else(|| w.word("prompt").ok()),
        }),
        ("worker", "start") => Command::StartWorker(Create {
            name: w.value("name").ok_or("worker start needs --name")?,
            agent: w.value("agent"),
            model: w.value("model"),
            effort: w.value("effort"),
            prompt: Some(w.word("task")?),
            ..Create::default()
        }),
        ("worker", "list") => Command::Workers,
        ("chat", "list") => Command::Chats {
            project: w.value("project"),
        },
        ("chat", "read") => Command::Read {
            chat: w.word("chat")?,
        },
        ("chat", "send") => Command::Send {
            chat: w.word("chat")?,
            text: w.word("text")?,
        },
        ("chat", "wait") => Command::Wait {
            chat: w.word("chat")?,
            secs: match w.value("timeout") {
                Some(t) => t.parse().map_err(|_| "--timeout is a number of seconds")?,
                None => WAIT,
            },
        },
        ("tasks", "list") => Command::Tasks {
            source: source(&w.value("source").ok_or("tasks list needs --source")?)?,
            mine: w.switch("mine"),
            pulls: w.switch("pulls"),
            search: w.value("search").unwrap_or_default(),
            project: w.value("project"),
        },
        ("automations", "list") => Command::Automations,
        ("automations", "run") => Command::RunAutomation {
            name: w.word("name")?,
        },
        _ => return Err(format!("unknown command {group} {action}; see nexum help")),
    };
    // Whatever is left was not meant for this command, or a text lost its quotes.
    let left = w.plain.first().cloned();
    let left = left.or_else(|| {
        w.values
            .keys()
            .chain(&w.on)
            .next()
            .map(|o| format!("--{o}"))
    });
    match left {
        Some(word) => Err(format!(
            "{word:?} does not belong here (put quotes around a text); see nexum help"
        )),
        None if matches!(&command, Command::Send { text, .. } if text.trim().is_empty()) => {
            Err("the text is empty".into())
        }
        None => Ok((command, json)),
    }
}

/// The service called `name`.
fn source(name: &str) -> Result<Source, String> {
    serde_json::from_value(name.into())
        .map_err(|_| "--source is github, gitlab, linear or jira".to_string())
}
