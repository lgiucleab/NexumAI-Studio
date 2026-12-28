<div align="center">

<img src="src-tauri/icons/128x128@2x.png" width="96" alt="NexumAI Studio logo">

# NexumAI Studio

**All your AI coding agents and all your accounts, in one desktop app.**

Claude Code, Codex, Gemini CLI, OpenCode and 16 more. Free for non-commercial use.

[![Latest release](https://img.shields.io/github/v/release/lgiucleab/NexumAI-Studio?label=release)](https://github.com/lgiucleab/NexumAI-Studio/releases/latest)
[![CI](https://github.com/lgiucleab/NexumAI-Studio/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/lgiucleab/NexumAI-Studio/actions/workflows/ci.yml)
[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/license-PolyForm_Noncommercial_1.0.0-blue)](LICENSE)
![macOS · Windows · Linux](https://img.shields.io/badge/platform-macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-lightgrey)

[Download](https://github.com/lgiucleab/NexumAI-Studio/releases/latest) · [Website](https://nexumai.dev) · [Privacy](docs/PRIVACY.md) · [Contributing](CONTRIBUTING.md) · [Español](README.es.md)

<img src="docs/images/chat.png" alt="A chat with Claude Code in NexumAI Studio, with the edit it made and the changed files beside it" width="900">

</div>

## What it is

NexumAI Studio runs the official AI coding CLIs you already have and shows each one as a chat or a terminal. Every account gets its own config folder, so you can work with several at once, in different projects or in the same one.

It never calls a model API and never asks for an API key. Your CLI sign-ins stay where the CLIs keep them.

[Install](#install) · [Features](#features) · [Privacy and principles](#privacy-and-principles) · [Build from source](#build-from-source) · [License](#license)

## Features

### Every agent, every account

Claude Code, Codex CLI, Gemini CLI and OpenCode work today, and 16 more are in beta: GitHub Copilot, Cursor, Grok, Factory Droid, Kiro, Antigravity, Kimi Code, Qwen Code, Kilo Code, Goose, Auggie, Hermes, MiMo Code, DeepSeek Harness, Pi and OMP.

Add as many accounts as you have. Signing in to Claude takes one click and your browser. The status bar shows how much of each limit is left, and when an account runs out, the chat can move to the one with the most left. For Claude that switch is off until you turn it on.

<div align="center">
<img src="docs/images/usage.png" alt="The usage menu: when the limits of Claude, Codex and Gemini reset, and how much is used" width="452">
</div>

### Chats and terminals

- The same session is a readable chat, with diffs, Markdown and diagrams, or the CLI's own terminal. What you say to Claude Code or Codex in the terminal shows in the chat when you go back.
- Close the app and your agents and terminals keep running. An agent that needs your permission waits for you. (Off by default on Windows, where it is new. **Quit Completely** stops everything.)
- Terminals have quick commands, a shell history per project, file paths you can click, and a floating window over any screen. Colors can come from Ghostty or Warp.
- Chats, terminals, files and the browser go side by side, stacked, or in a window of their own.
- You can dictate. Speech becomes text on your computer, with a model you choose to download, and you can teach it the words it hears wrong. Answers can be read aloud with your computer's own voices.
- Attach files with `@` and other chats with `#`, move a chat to another agent, and bring in the chats you already have in Claude Code and Codex.
- ⌘K / Ctrl+K finds any chat, file or action.

### Code and review

- See what changed, stage, commit and push. **Create pull request** does it all in one click, with the texts written for you.
- Compare with any branch or commit, comment on the lines you want changed and send the comments to an agent. You can also see which lines agents wrote, and follow a pull request's checks and threads in a tab.
- Edit files with autosave and a warning when an agent changes the same one. Go to definitions, edit Markdown formatted and CSV as tables, run Jupyter notebooks with your own Python, and open PDFs, images, sound and video.
- The built-in browser has tabs, profiles and phone, tablet and laptop sizes. Pick or draw on part of a page and hand it to a chat with a note.

### Several agents at once

<div align="center">
<img src="docs/images/crew.png" alt="A coordinator chat with three workers: one done, one working and one asking a question" width="760">
</div>

- Each chat can work in its own git worktree, so agents don't step on each other.
- A coordinator splits a goal and starts its own workers, and you see what each one is doing or asking.
- **Compare** asks two to six agents the same thing and lets you keep the better answer.
- Messages wait in a queue until a limit resets, and automations run prompts on a schedule.
- Issues and pull requests from GitHub, GitLab, Linear and Jira are in one place, and any issue can start a worktree.

### Away from your desk

<div align="center">
<img src="docs/images/phone.png" alt="The phone page: the list of chats, and a chat where Claude asks to run the tests" width="560">
</div>

- Answer your agents from your phone. There is no app to install: scan a code and it opens in the browser. The computer has to be on with the app open, and each side shows when someone is writing on the other. From the phone you can also start chats, queue messages, send photos, look at changes, commit, push and merge, and get an alert when a chat needs you. The app can keep running beside the clock when you close its window.
- Sync your chats and settings between computers, end-to-end encrypted and free.
- Run agents on a Linux or macOS computer you reach by SSH, or in WSL. They keep working when the connection drops. The app installs a small helper there, only after you say yes.
- Set up your own Telegram bot and write to it from anywhere. The agent works on your computer and asks before it edits.

### Make it yours

- One list of MCP servers for all your agents, and skills you can share with a link.
- The `nexum` command starts worktrees and chats from a terminal, and agents can use it too.
- A `nexumai:new?prompt=…&repo=owner/name` link opens the app with a message already written. Nothing is sent until you send it.
- Themes from a git repository or a folder, in Orca's format, and shortcuts you can change in the settings or in `keybindings.json`.
- Notifications only when an agent needs you or something failed, with a sound for each kind and mute per chat.
- A list of the processor and memory each chat and terminal uses, with a button to end one.
- 11 languages. English and Spanish are reviewed by hand; the rest are machine-translated.

## Install

Download the installer for your system from the [latest release](https://github.com/lgiucleab/NexumAI-Studio/releases/latest):

| System  | File        |
| ------- | ----------- |
| macOS   | `.dmg`      |
| Windows | `.exe`      |
| Linux   | `.AppImage` |

The app updates itself: when a new version is out, a banner offers **Restart to update**. In **Settings → General** you can have it only tell you, never look by itself, or wait some days after a version comes out.

Builds are not code-signed yet, so the first launch needs one extra step:

- **macOS:** open it once and close the warning. Then go to **System Settings → Privacy & Security** and click **Open Anyway**. On macOS 14 or older, right-click the app and choose **Open** instead.
- **Windows:** if SmartScreen appears, click **More info**, then **Run anyway**.

You also need at least one of the CLIs. NexumAI Studio can install them for you from **Settings → Accounts and agents**.

## Advanced

### Cloud machines

<details>
<summary>Machines your own scripts make and end (experimental)</summary>

Experimental. In the project's `nexum.yaml`, give each machine a script that makes it and one that ends it:

```yaml
machines:
  sandbox:
    create: ./scripts/vm-up.sh
    destroy: ./scripts/vm-down.sh
```

They run on your computer, after the app has shown them to you and you have said yes. `create` prints how to reach the machine by SSH, such as `root@203.0.113.7`, as its last line, once SSH answers. If it fails or you stop it, `destroy` runs too. Both get `NEXUM_ROOT_PATH`, `NEXUM_MACHINE_ID` and `NEXUM_MACHINE_NAME`; `destroy` also gets `NEXUM_MACHINE_ADDRESS`. Removing the host from the list does not end the machine: use **Destroy machine**. Your cloud provider may charge you while it exists.

</details>

### Company policy

<details>
<summary>What an administrator can decide for a computer</summary>

An administrator can decide these things for a computer. Each one is optional:

```json
{
  "organization": "Acme",
  "telemetry": false,
  "updates": "check",
  "allowedClis": ["claude", "codex"],
  "maxPermissionMode": "ask",
  "phone": false,
  "sync": false,
  "bots": false,
  "cookieImport": false,
  "autoAccountSwitch": false
}
```

- `telemetry`: `false` keeps anonymous usage data off.
- `updates`: `off`, `check` or `install`. With `off` the app never looks by itself; the button in the settings still works.
- `allowedClis`: the only CLIs the app may start.
- `maxPermissionMode`: how little a chat may ask. `plan` only plans, `ask` asks before edits, `acceptEdits` edits files without asking. It covers Claude Code, Codex and OpenCode; every other CLI keeps its own default. Codex and OpenCode have no mode that asks before each edit, so `ask` leaves them read-only.
- `phone`, `sync`, `bots`, `cookieImport`, `autoAccountSwitch`: `false` turns that off: phone control, sync between computers, chat bots, importing cookies, and moving to another account when a limit is reached.
- `organization`: the name the settings show, as in "Set by Acme".

| System  | Where                                                                                                           |
| ------- | --------------------------------------------------------------------------------------------------------------- |
| macOS   | Managed preferences for `io.github.lgiucleab.nexum`                                                             |
| Windows | `HKLM\SOFTWARE\Policies\NexumAI\Studio` (`true` and `false` as 1 and 0, `allowedClis` with commas or as a list) |
| Linux   | `/etc/nexum/policy.json`, owned by root                                                                         |

It is read when the app starts. If it can't be read, the strictest applies: no usage data, no automatic update, no CLI starts and everything above is off, and the app says why. It does not stop someone from typing a CLI's name in a terminal, or changing the CLI's own settings there.

</details>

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

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md); contributions need the [CLA](CLA.md) signed. Found a security problem? Report it in private: see [SECURITY.md](SECURITY.md).

## Acknowledgements

Much of the interface follows [Orca](https://github.com/stablyai/orca) (MIT), and some of its code is ported here; see [LICENSES/orca.txt](LICENSES/orca.txt).

Dictation runs on [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache-2.0). Its models are downloaded from Hugging Face on request: [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) by NVIDIA (CC-BY-4.0, converted to ONNX) and [Whisper](https://github.com/openai/whisper) by OpenAI (MIT, converted to ONNX).

## License

**Free for non-commercial use**, under the [PolyForm Noncommercial License 1.0.0](LICENSE). You may use, change and share the code for any non-commercial purpose. For commercial use, contact us by opening an [issue](https://github.com/lgiucleab/NexumAI-Studio/issues). Versions already released keep the license they came with: AGPL-3.0 up to 0.2.0, FSL-1.1-ALv2 for 0.3.0.
