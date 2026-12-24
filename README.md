<div align="center">

<img src="src-tauri/icons/128x128@2x.png" width="96" alt="NexumAI Studio logo">

# NexumAI Studio

**Claude Code, Codex, Gemini CLI and OpenCode, with all your accounts, in one desktop app.**

[![Latest release](https://img.shields.io/github/v/release/lgiucleab/NexumAI-Studio?label=release)](https://github.com/lgiucleab/NexumAI-Studio/releases/latest)
[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/license-PolyForm_Noncommercial_1.0.0-blue)](LICENSE)
![macOS · Windows · Linux](https://img.shields.io/badge/platform-macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-lightgrey)

[Download](https://github.com/lgiucleab/NexumAI-Studio/releases/latest) · [Privacy](docs/PRIVACY.md) · [Contributing](CONTRIBUTING.md) · [Español](README.es.md)

<img src="docs/images/chat.png" alt="NexumAI Studio: a chat with Claude Code, its diff, and Source Control" width="860">

</div>

## What it is

NexumAI Studio runs the official AI coding CLIs you already have installed and shows each one as a chat or a terminal. Every account gets its own config folder, so you can run several accounts side by side, on different projects or on the same one, each session in its own git worktree.

It never calls a model API and never asks for an API key. Your CLI sign-ins stay where the CLIs keep them.

## Features

- **Every CLI, every account.** Claude Code, Codex CLI, Gemini CLI and OpenCode, plus 16 more agents in beta (Copilot, Cursor, Grok, Qwen Code…), with as many accounts as you have. When one hits its limit, the chat can move to the account with the most left.
- **Chat or terminal.** A readable chat with diffs, Markdown and diagrams, or the CLI's own terminal, for the same session. What you say to Claude Code or Codex in the terminal shows in the chat when you go back.
- **A terminal of your own.** Quick commands for one project or all, a floating terminal over any screen, a shell history per project, file paths that open with ⌘-click (Ctrl elsewhere), and colors imported from Ghostty or Warp.
- **Work goes on after you quit.** Close the app and your agents and terminals keep running, here and on your SSH hosts; open it again and they are where you left them. After your computer restarts, terminals come back with their last text and a new shell. An agent that needs your permission waits for you. **Quit Completely** stops everything, and Settings → Terminal turns this off. (Off by default on Windows, where it is new.)
- **Tabs and splits.** Drag chats, terminals, files and the browser into side-by-side or stacked groups.
- **Source Control.** Stage, commit and push without leaving the app. **Create PR** does it all in one click, with the texts written for you.
- **Review.** Compare with any branch or commit, comment on one line or several and send the comments to an agent, see which lines agents wrote, and follow a pull request's checks and threads in a tab. A Git graph shows the history.
- **Code and files.** Edit with autosave and a warning when an agent changes the same file, go to definitions, find any file with ⌘P / Ctrl+P, and manage files from the tree. Markdown is edited formatted, CSV files as tables, and Jupyter notebooks run with your own Python. PDF, image, sound and video viewers.
- **A built-in browser.** Pages in tabs, each with its history, find on page, zoom, downloads, and phone, tablet and laptop sizes. Annotate lets you pick or draw on part of a page and hand it to a chat with a note. Profiles keep separate sign-ins, cookies can be imported from Chrome site by site, and saved logins fill only when you pick one.
- **Activity and usage.** See which agents need you, and how much of each limit is left, from the sidebar and the status bar. Turn on live usage to ask each provider directly.
- **Notifications.** Only when an agent needs you or something failed; a finished reply just marks the chat as unread. While you use the app, other chats tell you in its corner. A sound for each kind, or your own file, and mute for one chat or a whole worktree.
- **Resources.** The processor and memory each chat and terminal uses, with a button to end one.
- **Dictation.** Talk instead of typing. Speech is turned into text on your computer, with a model you choose to download.
- **Teams and queues.** Hand work between agents, let a coordinator start its own workers in separate worktrees, and queue prompts for when a limit resets.
- **Automations.** Prompts that run on a schedule, each as a normal chat, also with the app closed if you tick it.
- **Tasks.** Issues and pull requests from GitHub, GitLab, Linear and Jira, and a worktree started from any issue.
- **MCP servers and skills.** One list of MCP servers for all your agents, and skills you can share with a link.
- **The `nexum` command.** Start worktrees and chats from a terminal, or let an agent do it.
- **A Telegram bot of your own.** Write to it from your phone; the agent works on your computer and asks you before it edits.
- **Themes.** Colors from a git repository or a folder, in Orca's format, and three app icons.
- **Your own shortcuts.** Change any of them in the settings or in `keybindings.json`.
- **Agents on other computers.** Run a chat or a terminal on a Linux or macOS computer you reach by SSH, or in a Linux distribution of WSL. Its files, changes, commits and ports show up here, and agents keep working when the connection drops. Settings → Agents and Accounts shows each computer's own. It installs a small helper there, only after you say yes.
- **Cloud machines (experimental).** Your own scripts make and destroy them: see [Cloud machines](#cloud-machines).
- **Windows.** Move a chat, terminal or file to a window of its own.
- **Sync and phone.** End-to-end encrypted sync between your devices, and control from your phone.
- **Jump anywhere.** ⌘K / Ctrl+K finds any chat, file or action; settings are searchable too.
- **11 languages.** English and Spanish reviewed by hand; the rest machine-translated.

## Install

Download the installer for your system from the [latest release](https://github.com/lgiucleab/NexumAI-Studio/releases/latest):

| System  | File                  |
| ------- | --------------------- |
| macOS   | `.dmg`                |
| Windows | `.msi` or `.exe`      |
| Linux   | `.AppImage` or `.deb` |

The app updates itself: when a new version is out, a banner offers **Restart to update**. In **Settings → Updates** you can have it only tell you, never look by itself, or wait some days after a version comes out.

Builds are not code-signed yet, so the first launch needs one extra step:

- **macOS:** right-click NexumAI Studio in Applications, choose **Open**, then **Open** again.
- **Windows:** if SmartScreen appears, click **More info**, then **Run anyway**.

You also need at least one of the CLIs. NexumAI Studio can install them for you from **Settings → Accounts → This device**.

## Cloud machines

Experimental. In the project's `nexum.yaml`, give each machine a script that makes it and one that ends it:

```yaml
machines:
  sandbox:
    create: ./scripts/vm-up.sh
    destroy: ./scripts/vm-down.sh
```

They run on your computer, after the app has shown them to you and you have said yes. `create` prints how to reach the machine by SSH, such as `root@203.0.113.7`, as its last line, once SSH answers. If it fails or you stop it, `destroy` runs too. Both get `NEXUM_ROOT_PATH`, `NEXUM_MACHINE_ID` and `NEXUM_MACHINE_NAME`; `destroy` also gets `NEXUM_MACHINE_ADDRESS`. Removing the host from the list does not end the machine: use **Destroy machine**. Your cloud provider may charge you while it exists.

## Company policy

An administrator can decide three things for a computer:

```json
{ "telemetry": false, "updates": "check", "allowedClis": ["claude", "codex"] }
```

- `telemetry`: `false` keeps anonymous usage data off.
- `updates`: `off`, `check` or `install`. With `off` the app never looks by itself; the button in the settings still works.
- `allowedClis`: the only CLIs the app may start.

| System  | Where                                                                                              |
| ------- | -------------------------------------------------------------------------------------------------- |
| macOS   | Managed preferences for `io.github.lgiucleab.nexum`                                                |
| Windows | `HKLM\SOFTWARE\Policies\NexumAI\Studio` (`telemetry` as 0, `allowedClis` with commas or as a list) |
| Linux   | `/etc/nexum/policy.json`, owned by root                                                            |

It is read when the app starts. If it can't be read, the strictest applies: no usage data, no automatic update and no CLI starts, and the app says why. It does not stop someone from typing a CLI's name in a terminal.

## Privacy and principles

1. **No AI provider APIs or API keys.** Only the official CLIs. The one exception is each provider's own usage endpoint, to show your limits.
2. **Your credentials stay put.** Sign-in always happens in the official CLI, in the built-in terminal or in your browser. If you turn on live usage, the app reads a CLI's token in memory and sends it only to that provider's usage endpoint. The built-in browser keeps its cookies and saved logins in the app's encrypted database. Saved logins sync only if you turn that on, end-to-end encrypted with post-quantum keys. Keys you paste for Linear, Jira or Telegram stay in your system's secret store and go only to that service.
3. **Account switching only changes folders.** It points the CLI at another account's config folder, with a copy of that one conversation so it can go on, and never copies credentials.
4. **Anonymous usage data is off** until you turn it on.

Read the full [privacy policy](docs/PRIVACY.md).

## Build from source

You need [Rust](https://rustup.rs) (stable), [bun](https://bun.sh) and the [Tauri 2 prerequisites](https://tauri.app/start/prerequisites/) for your system.

```bash
bun install
bun run tauri dev
```

Run the checks:

```bash
bun run lint && bun run test && bun run e2e
cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md); contributions need the [CLA](CLA.md) signed.

## Acknowledgements

Much of the interface follows [Orca](https://github.com/stablyai/orca) (MIT), and some of its code is ported here; see [LICENSES/orca.txt](LICENSES/orca.txt).

Dictation runs on [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache-2.0). Its models are downloaded from Hugging Face on request: [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) by NVIDIA (CC-BY-4.0, converted to ONNX) and [Whisper](https://github.com/openai/whisper) by OpenAI (MIT, converted to ONNX).

## License

**Free for non-commercial use**, under the [PolyForm Noncommercial License 1.0.0](LICENSE). You may use, change and share the code for any non-commercial purpose. For commercial use, contact us by opening an [issue](https://github.com/lgiucleab/NexumAI-Studio/issues). Versions already released keep the license they came with: AGPL-3.0 up to 0.2.0, FSL-1.1-ALv2 for 0.3.0.
