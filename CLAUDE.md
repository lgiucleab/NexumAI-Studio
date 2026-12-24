# Nexum: instructions for Claude

Nexum is a Tauri 2 desktop app, free for non-commercial use (PolyForm Noncommercial 1.0.0), that launches the official AI coding CLIs (Claude Code, Codex CLI, Gemini CLI, OpenCode and 16 more, listed in `src-tauri/src/adapters/agents.rs`) as child processes and shows them as a chat or a terminal, with several accounts at once. Full design: `docs/DESIGN.md`. Spike results: `docs/SPIKES.md`. Current plan: `docs/superpowers/plans/`.

## Rules that are never broken

1. No AI provider APIs and no AI provider API keys. Only the official CLIs the user has installed. (Tokens for work-tracking integrations such as Linear or Jira are allowed; they live in the OS keychain.) Exception: each provider's own usage endpoint, called as rule 2 allows, to show usage and limits.
2. Never read, copy, move or send credentials or tokens. Sign-in is always done by the official CLI, in the built-in terminal, or with no window when it only opens the browser (Claude Code); what it prints then is not read. Two exceptions: (a) Usage and limits: Nexum may read a CLI's own sign-in token in memory and send it only to that provider's own usage endpoint. The token is never stored, logged, copied or sent anywhere else. (b) The built-in browser (Chromium) may import cookies from the user's Chrome and keep saved passwords. All browser data is encrypted on disk and, when synced, end-to-end encrypted with post-quantum keys (hybrid ML-KEM-768); it never leaves the device unencrypted. Outside those exceptions, no code may open, stat or parse a CLI credential file or keychain entry (`src-tauri/tests/guard_credentials.rs` enforces this).
3. Switching accounts can be automatic when a limit is reached. It only changes which account's own config folder the official CLI runs with; it never reads or copies credentials (rule 2).
4. macOS, Windows and Linux from the first commit: paths through `std::path`, nothing that assumes bash, CI that builds on all three.
5. English and Spanish are complete and reviewed; other languages may be machine-translated; no hard-coded strings anywhere. Every string lives in `src/i18n/<language>.json` (an ast-grep rule enforces no hard-coded strings; `bun run lint:keys` checks every key the code uses is in `en.json`).
6. Everything in the repository is in English: code, comments, commits, README, docs, templates. Only `src/i18n/*.json` (non-English), `README.es.md` and `docs/PRIVACY.es.md` are in other languages.

## Stack

- Backend: Tauri 2, Rust (tokio, serde, portable-pty, notify, `alacritty_terminal` for what a terminal shows, rusqlite with SQLCipher from phase 1); git through the user's `git` CLI (no git2); SSH through russh, or the user's `ssh` ("Use system SSH", and always for proxies, jump hosts and security keys); ACP agents through the agent-client-protocol crate's typed messages; dictation on the device through `sherpa-onnx` (Parakeet and Whisper models, downloaded only when the user asks); opt-in anonymous usage data posted to PostHog EU with `reqwest` (project key from `NEXUM_POSTHOG_KEY` at build time).
- Frontend: React + TypeScript + Vite, Tailwind, shadcn/ui new-york-v4 on Radix (`radix-ui`; Orca's ports in `src/components/ui/`, no HeroUI), Zustand, Monaco, xterm.js, react-i18next.
- Package manager: **bun**. Tests: `cargo test`, Vitest.

## Layout

- `src-tauri/src/`: `adapters/` (AgentAdapter trait; `agents.rs` the table of every CLI; `claude.rs`, `codex.rs`, `pi.rs`, and `acp_agent.rs` for all the others; `pty.rs`), `permissions/`, `events.rs`, later `accounts/`, `projects/`, `sessions/`, `git/`, `usage/`, `storage/`.
- `src-tauri/helper/`: `nexum-helper`, the small program that runs agents, terminals, files and git on an SSH host; it holds no credentials, and the app talks to it over the SSH connection (`src-tauri/src/ssh/`). The same program runs on this computer (`src-tauri/src/background.rs`) and keeps agents and terminals going while the app is closed.
- `src-tauri/tests/`: integration tests; `spike_*.rs` are `#[ignore]` live tests; `fixtures/` holds redacted CLI recordings.
- `src/`: `features/`, `components/`, `stores/`, `i18n/`.

## Commands

```bash
bun install
bun run tauri dev            # run the app
bun run lint                 # oxlint + oxfmt check + ast-grep (rule 5: no hard-coded UI strings)
bun run format               # oxfmt --write
bun run test                 # Vitest (happy-dom)
bun run e2e                  # Playwright: the frontend on Vite with Tauri IPC mocked (e2e/fixtures)
bun run gen:schemas          # src/lib/bindings.zod.ts from bindings.ts (after `NEXUM_BLESS=1 cargo test --lib bindings`)
cd src-tauri
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
cargo test -- --ignored spike_   # live spikes: use real CLIs and real accounts (costs usage)
```

Lint is oxlint (`.oxlintrc.json`, Orca's rule set) plus ast-grep (`sgconfig.yml`, `rules/`, with fixtures in `rule-tests/`). Rule 5 is enforced by `rules/no-hardcoded-ui-strings.yml`. Formatting is oxfmt (`.oxfmtrc.json`). CI also runs a tauri-driver smoke test on Linux (`e2e/smoke/`).

## Code comments

- A header comment in every file explaining its purpose.
- Doc comments on every function, struct, component and hook (`///` in Rust, TSDoc in TypeScript).
- Inline comments on non-obvious logic. Explain why, not only what. English only.

## Commits and workflow

- Conventional Commits, small commits.
- Adapters get tests against recorded CLI output. Recordings are redacted (no emails, home paths, account ids).
- Ask the owner before design, architecture, library or interface decisions with several reasonable options (UI component libraries are the exception: Claude may choose them). Show a mockup before building each screen.
- Never commit secrets. Signing keys live in GitHub Secrets.
