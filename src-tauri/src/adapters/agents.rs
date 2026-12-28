//! What Nexum knows about each agent CLI: its program, how to start a chat
//! with it, which variables give an account its own folder, how it signs in,
//! how it is installed and the oldest version whose chat works. Everything is
//! compiled in: nothing from sync, the server or the webview changes a row.
//!
//! Launch facts ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
//! Install commands come from each vendor's own docs (checked 2026-12-22); a
//! platform without a confirmed command has none, and the UI links the docs.

use super::ClientKind;
use super::install::MethodSpec::{self, Npm, Script};

/// How Nexum talks to a CLI in a chat.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Chat {
    /// `claude -p` stream-json.
    Claude,
    /// `codex app-server`.
    Codex,
    /// `pi --mode rpc`.
    Pi,
    /// The Agent Client Protocol: the arguments that start the CLI's server.
    Acp(&'static [&'static str]),
}

/// How the CLI's own terminal screen reopens a conversation by id.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Resume {
    /// `<flag> <id>`; also a subcommand, such as `codex resume <id>`.
    Arg(&'static str),
    /// `<flag>=<id>`.
    Joined(&'static str),
}

/// One agent CLI.
#[derive(Debug)]
pub struct AgentSpec {
    pub client: ClientKind,
    /// The program's name, without extension.
    pub binary: &'static str,
    /// The program of its terminal screen, when that is another one.
    pub tui: Option<&'static str>,
    pub chat: Chat,
    /// Extra variables for a chat (no updates mid-chat, no questions ACP can't show).
    pub env: &'static [(&'static str, &'static str)],
    /// (variable, folder under the account's own) pairs. Empty: the CLI keeps
    /// one sign-in per computer, so it has a single account.
    pub home: &'static [(&'static str, &'static str)],
    /// The arguments that sign in; empty = the CLI asks when it starts.
    pub login: &'static [&'static str],
    /// What to type in the CLI to sign in, when `login` only opens it.
    pub login_slash: Option<&'static str>,
    /// `None`: its terminal can't reopen a chat by id.
    pub resume: Option<Resume>,
    /// Oldest working version of each release line, ascending.
    pub minimum: &'static [&'static str],
    /// The arguments that print the version.
    pub version: &'static [&'static str],
    /// The arguments that update it, for one Nexum keeps current; empty = its own business.
    pub update: &'static [&'static str],
    /// Install folders under the home folder that PATH may lack.
    pub dirs: &'static [&'static [&'static str]],
    pub unix: &'static [MethodSpec],
    pub windows: &'static [MethodSpec],
    /// The vendor's install page.
    pub docs: &'static str,
}

/// The XDG folders of the OpenCode family: the login lives in the data folder.
const XDG: &[(&str, &str)] = &[
    ("XDG_CONFIG_HOME", "config"),
    ("XDG_DATA_HOME", "data"),
    ("XDG_STATE_HOME", "state"),
    ("XDG_CACHE_HOME", "cache"),
];
const VERSION: &[&str] = &["--version"];
const LOCAL_BIN: &[&[&str]] = &[&[".local", "bin"]];

/// What most agents share; each row states only what differs.
const BASE: AgentSpec = AgentSpec {
    client: ClientKind::Claude,
    binary: "",
    tui: None,
    chat: Chat::Acp(&["acp"]),
    env: &[],
    home: &[],
    login: &[],
    login_slash: None,
    resume: None,
    minimum: &[],
    version: VERSION,
    update: &[],
    dirs: LOCAL_BIN,
    unix: &[],
    windows: &[],
    docs: "",
};

/// Every agent, in the order the UI lists them.
pub static AGENTS: &[AgentSpec] = &[
    AgentSpec {
        client: ClientKind::Claude,
        binary: "claude",
        chat: Chat::Claude,
        home: &[("CLAUDE_CONFIG_DIR", "")],
        login: &["auth", "login"],
        resume: Some(Resume::Arg("--resume")),
        update: &["update"],
        unix: &[Script("curl -fsSL https://claude.ai/install.sh | bash")],
        windows: &[Script("irm https://claude.ai/install.ps1 | iex")],
        docs: "https://code.claude.com/docs",
        ..BASE
    },
    AgentSpec {
        client: ClientKind::Codex,
        binary: "codex",
        chat: Chat::Codex,
        home: &[("CODEX_HOME", "")],
        login: &["login"],
        resume: Some(Resume::Arg("resume")),
        minimum: &["0.136.0"],
        update: &["update"],
        unix: &[
            Script("curl -fsSL https://chatgpt.com/codex/install.sh | sh"),
            Npm("@openai/codex"),
        ],
        windows: &[
            Script("irm https://chatgpt.com/codex/install.ps1 | iex"),
            Npm("@openai/codex"),
        ],
        docs: "https://github.com/openai/codex",
        ..BASE
    },
    AgentSpec {
        client: ClientKind::Gemini,
        binary: "gemini",
        chat: Chat::Acp(&["--acp", "--approval-mode", "default"]),
        env: &[("NO_BROWSER", "true")],
        // Gemini treats this as its home: config lives in `<dir>/.gemini`.
        home: &[("GEMINI_CLI_HOME", "")],
        login_slash: Some("/auth"),
        resume: Some(Resume::Arg("--resume")),
        minimum: &["0.68.0"],
        unix: &[Npm("@google/gemini-cli")],
        windows: &[Npm("@google/gemini-cli")],
        docs: "https://github.com/google-gemini/gemini-cli",
        ..BASE
    },
    AgentSpec {
        client: ClientKind::OpenCode,
        binary: "opencode",
        // 1.x cannot answer ACP questions, so its question tool stays off.
        env: &[("OPENCODE_ENABLE_QUESTION_TOOL", "false")],
        update: &["upgrade"],
        home: XDG,
        login: &["auth", "login"],
        resume: Some(Resume::Arg("--session")),
        minimum: &["1.18.31", "2.0.14"],
        dirs: &[&[".opencode", "bin"]],
        unix: &[Script("curl -fsSL https://opencode.ai/v2/install | bash")],
        windows: &[Npm("@opencode/cli")],
        docs: "https://opencode.ai/docs/cli/",
        ..BASE
    },
    AgentSpec {
        client: ClientKind::Copilot,
        binary: "copilot",
        chat: Chat::Acp(&["--acp"]),
        home: &[("COPILOT_HOME", "")],
        login: &["login"],
        resume: Some(Resume::Joined("--resume")),
        minimum: &["1.0.88"],
        unix: &[
            Script("curl -fsSL https://gh.io/copilot-install | bash"),
            Npm("@github/copilot"),
        ],
        windows: &[Npm("@github/copilot")],
        docs: "https://github.com/github/copilot-cli",
        ..BASE
    },
    AgentSpec {
        client: ClientKind::Cursor,
        binary: "cursor-agent",
        chat: Chat::Acp(&["--disable-auto-update", "acp"]),
        login: &["login"],
        resume: Some(Resume::Arg("--resume")),
        // Older builds are dated (2026.10.21), newer ones count from 2.0.
        minimum: &["2.0.13", "2026.10.21"],
        unix: &[Script("curl https://cursor.com/install -fsS | bash")],
        docs: "https://cursor.com/cli",
        ..BASE
    },
    AgentSpec {
        client: ClientKind::Grok,
        binary: "grok",
        chat: Chat::Acp(&["agent", "stdio"]),
        home: &[("GROK_HOME", "")],
        login: &["login"],
        resume: Some(Resume::Arg("--resume")),
        dirs: &[&[".grok", "bin"], &[".local", "bin"]],
        unix: &[Script(
            "curl -fsSL https://x.ai/cli/unified/install.sh | bash",
        )],
        windows: &[Script("irm https://x.ai/cli/unified/install.ps1 | iex")],
        docs: "https://docs.grok.com/build/overview",
        ..BASE
    },
    AgentSpec {
        client: ClientKind::Droid,
        binary: "droid",
        chat: Chat::Acp(&["exec", "--output-format", "acp"]),
        env: &[
            ("DROID_DISABLE_AUTO_UPDATE", "true"),
            ("FACTORY_DROID_AUTO_UPDATE_ENABLED", "false"),
        ],
        home: &[("FACTORY_HOME_OVERRIDE", "")],
        login_slash: Some("/login"),
        resume: Some(Resume::Arg("--resume")),
        minimum: &["0.236.0"],
        unix: &[Script("curl -fsSL https://app.factory.ai/cli | sh")],
        docs: "https://docs.factory.com/cli/getting-started/quickstart",
        ..BASE
    },
    AgentSpec {
        client: ClientKind::Kiro,
        binary: "kiro-cli",
        // The v2 engine speaks another protocol; `cli` keeps using `kiro-cli login`'s sign-in.
        chat: Chat::Acp(&["acp", "--agent-engine", "v3", "--auth-method", "cli"]),
        login: &["login"],
        resume: Some(Resume::Arg("--resume-id")),
        minimum: &["3.1.0"],
        unix: &[Script("curl -fsSL https://cli.kiro.dev/install | bash")],
        docs: "https://kiro.dev/docs/cli/",
        ..BASE
    },
    AgentSpec {
        client: ClientKind::Antigravity,
        binary: "agy",
        env: &[("AGY_CLI_DISABLE_AUTO_UPDATE", "true")],
        resume: Some(Resume::Arg("--conversation")),
        minimum: &["1.5.5"],
        dirs: &[&[".gemini", "bin"], &[".local", "bin"]],
        unix: &[Script(
            "curl -fsSL https://antigravity.google/cli/install.sh | bash",
        )],
        windows: &[Script(
            "irm https://antigravity.google/cli/install.ps1 | iex",
        )],
        docs: "https://antigravity.google/docs/getting-started",
        ..BASE
    },
    AgentSpec {
        client: ClientKind::Kimi,
        binary: "kimi",
        env: &[("KIMI_CODE_NO_AUTO_UPDATE", "1")],
        home: &[("KIMI_CODE_HOME", "")],
        login: &["login"],
        resume: Some(Resume::Arg("--session")),
        minimum: &["2.5.0"],
        dirs: &[&[".kimi-code", "bin"]],
        unix: &[Script(
            "curl -fsSL https://code.kimi.com/kimi-code/install.sh | bash",
        )],
        docs: "https://www.kimi.com/code/docs/en/kimi-code-cli/getting-started.html",
        ..BASE
    },
    AgentSpec {
        client: ClientKind::Qwen,
        binary: "qwen",
        chat: Chat::Acp(&["--acp"]),
        home: &[("QWEN_HOME", "")],
        login_slash: Some("/auth"),
        resume: Some(Resume::Arg("--resume")),
        minimum: &["0.16.0"],
        unix: &[Script(
            "curl -fsSL https://qwen-code-assets.oss-cn-hangzhou.aliyuncs.com/installation/install-qwen-standalone.sh | bash",
        )],
        windows: &[Script(
            "irm https://qwen-code-assets.oss-cn-hangzhou.aliyuncs.com/installation/install-qwen-standalone.ps1 | iex",
        )],
        docs: "https://github.com/QwenLM/qwen-code",
        ..BASE
    },
    AgentSpec {
        client: ClientKind::Kilo,
        binary: "kilo",
        env: &[("KILO_ENABLE_QUESTION_TOOL", "false")],
        home: XDG,
        login: &["auth", "login"],
        resume: Some(Resume::Arg("--session")),
        dirs: &[&[".kilo", "bin"]],
        unix: &[
            Script("curl -fsSL https://kilo.ai/cli/install | bash"),
            Npm("@kilocode/cli"),
        ],
        windows: &[Npm("@kilocode/cli")],
        docs: "https://kilo.ai/docs/cli",
        ..BASE
    },
    AgentSpec {
        client: ClientKind::Goose,
        binary: "goose",
        login: &["configure"],
        minimum: &["1.42.0"],
        unix: &[Script(
            "curl -fsSL https://github.com/aaif-goose/goose/releases/download/stable/download_cli.sh | bash",
        )],
        windows: &[Script(
            "irm https://raw.githubusercontent.com/aaif-goose/goose/main/download_cli.ps1 | iex",
        )],
        docs: "https://goose-docs.ai/docs/quickstart/",
        ..BASE
    },
    AgentSpec {
        client: ClientKind::Auggie,
        binary: "auggie",
        chat: Chat::Acp(&["--acp"]),
        home: &[("AUGMENT_CACHE_DIR", "")],
        login: &["auth", "login", "--headless"],
        minimum: &["1.2.0"],
        unix: &[Npm("@augmentcode/auggie")],
        windows: &[Npm("@augmentcode/auggie")],
        docs: "https://docs.augmentcode.com/cli/overview",
        ..BASE
    },
    AgentSpec {
        client: ClientKind::Hermes,
        binary: "hermes",
        home: &[("HERMES_HOME", "")],
        // `hermes model` picks a provider and signs in to it; there is no other login.
        login: &["model"],
        resume: Some(Resume::Arg("--resume")),
        minimum: &["0.23.0"],
        // Bare `--version` asks the network for updates first.
        version: &["acp", "--version"],
        unix: &[Script(
            "curl -fsSL https://hermesagent.com/install.sh | bash",
        )],
        windows: &[Script("iex (irm https://hermesagent.com/install.ps1)")],
        docs: "https://hermesagent.com/docs",
        ..BASE
    },
    AgentSpec {
        client: ClientKind::Mimo,
        binary: "mimo",
        env: &[("MIMOCODE_ENABLE_QUESTION_TOOL", "false")],
        home: XDG,
        login: &["auth", "login"],
        resume: Some(Resume::Arg("--session")),
        dirs: &[&[".mimocode", "bin"]],
        unix: &[Script("curl -fsSL https://mimo.xiaomi.com/install | bash")],
        windows: &[Script("irm https://mimo.xiaomi.com/install.ps1 | iex")],
        docs: "https://mimo.xiaomi.com/coder",
        ..BASE
    },
    AgentSpec {
        client: ClientKind::Dsh,
        binary: "dsh",
        tui: Some("dsh-tui"),
        chat: Chat::Acp(&["--profile", "acp"]),
        home: &[("DSH_HOME", "")],
        login: &["web"],
        resume: Some(Resume::Arg("--resume")),
        minimum: &["0.2.0"],
        unix: &[Npm("@deepseek-ai/dsh")],
        windows: &[Npm("@deepseek-ai/dsh")],
        docs: "https://deepseek-harness.github.io/deepseek-harness/",
        ..BASE
    },
    AgentSpec {
        client: ClientKind::Pi,
        binary: "pi",
        chat: Chat::Pi,
        home: &[("PI_CODING_AGENT_DIR", "")],
        login_slash: Some("/login"),
        resume: Some(Resume::Arg("--session")),
        minimum: &["0.84.0"],
        unix: &[Script("curl -fsSL https://pi.dev/install.sh | sh")],
        windows: &[Script("irm https://pi.dev/install.ps1 | iex")],
        docs: "https://pi.dev",
        ..BASE
    },
    AgentSpec {
        client: ClientKind::Omp,
        binary: "omp",
        // Without it, a `pty` command opens a screen ACP cannot draw.
        env: &[("PI_NO_PTY", "1")],
        home: &[("PI_CODING_AGENT_DIR", "")],
        login_slash: Some("/login"),
        resume: Some(Resume::Arg("--resume")),
        minimum: &["17.0.5"],
        unix: &[Script("curl -fsSL https://omp.sh/install | sh")],
        windows: &[Script("irm https://omp.sh/install.ps1 | iex")],
        docs: "https://omp.sh",
        ..BASE
    },
];

/// The row of `client`.
pub fn spec(client: ClientKind) -> &'static AgentSpec {
    AGENTS
        .iter()
        .find(|a| a.client == client)
        .expect("every client has a row (tested)")
}

/// The first dotted number in a CLI's version output ("codex-cli 0.174.0").
pub fn parse_version(output: &str) -> Option<String> {
    output
        .split(|c: char| !(c.is_ascii_digit() || c == '.'))
        .map(|w| w.trim_matches('.'))
        .find(|w| w.contains('.'))
        .map(String::from)
}

/// A version's numbers, for comparing.
fn numbers(version: &str) -> Vec<u64> {
    version.split('.').map(|n| n.parse().unwrap_or(0)).collect()
}

/// The version `client` needs when `found` is too old for its chat.
pub fn needs(client: ClientKind, found: &str) -> Option<&'static str> {
    let minimum = spec(client).minimum;
    let found = numbers(found);
    // Dated builds (Cursor's 2025.x, 2026.x) are one release line.
    let major = |v: &[u64]| v[0].min(2000);
    let line = minimum
        .iter()
        .rfind(|m| major(&numbers(m)) <= major(&found))
        .or(minimum.first())?;
    (found < numbers(line)).then_some(*line)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Every client, from the one list serde knows: a new kind without a row fails here.
    #[test]
    fn every_client_has_one_row() {
        use ClientKind::*;
        for c in [
            Claude,
            Codex,
            Gemini,
            OpenCode,
            Copilot,
            Cursor,
            Grok,
            Droid,
            Kiro,
            Antigravity,
            Kimi,
            Qwen,
            Kilo,
            Goose,
            Auggie,
            Hermes,
            Mimo,
            Dsh,
            Pi,
            Omp,
        ] {
            assert_eq!(AGENTS.iter().filter(|a| a.client == c).count(), 1, "{c:?}");
        }
        assert_eq!(AGENTS.len(), 20);
    }

    #[test]
    fn rows_are_complete() {
        for a in AGENTS {
            assert!(!a.binary.is_empty(), "{:?}", a.client);
            assert!(!a.unix.is_empty(), "{:?} has no install command", a.client);
            assert!(a.docs.starts_with("https://"), "{:?}", a.client);
            assert!(
                !a.login.is_empty()
                    || a.login_slash.is_some()
                    || a.client == ClientKind::Antigravity,
                "{:?} has no way to sign in",
                a.client
            );
        }
    }

    #[test]
    fn versions_are_read_from_each_style() {
        assert_eq!(
            parse_version("codex-cli 0.174.0").as_deref(),
            Some("0.174.0")
        );
        assert_eq!(
            parse_version("2.1.330 (Claude Code)").as_deref(),
            Some("2.1.330")
        );
        assert_eq!(parse_version("v1.19.6\n").as_deref(), Some("1.19.6"));
        assert_eq!(
            parse_version("2026.10.21-ab12").as_deref(),
            Some("2026.10.21")
        );
        assert_eq!(parse_version("no number"), None);
    }

    #[test]
    fn too_old_is_judged_per_release_line() {
        assert_eq!(needs(ClientKind::OpenCode, "1.18.30"), Some("1.18.31"));
        assert_eq!(needs(ClientKind::OpenCode, "1.19.6"), None);
        assert_eq!(needs(ClientKind::OpenCode, "2.0.13"), Some("2.0.14"));
        assert_eq!(needs(ClientKind::Cursor, "2025.9.1"), Some("2026.10.21"));
        assert_eq!(needs(ClientKind::Cursor, "2026.9.1"), Some("2026.10.21"));
        assert_eq!(needs(ClientKind::Codex, "0.99.0"), Some("0.136.0"));
        assert_eq!(needs(ClientKind::Claude, "1.0.0"), None);
    }
}
