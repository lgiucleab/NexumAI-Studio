# Contributing to Nexum

Thanks for your interest. Please read this before opening a pull request.

## Contributor License Agreement

Every contributor must sign the [Contributor License Agreement](CLA.md) once. When you open your first pull request, a bot comments with instructions: you sign by replying with the sentence it gives you. Signatures are stored in this repository on the `cla-signatures` branch.

Why: Nexum is under the PolyForm Noncommercial License 1.0.0, and the CLA lets the project owner also offer the code under other terms (for example, a license for commercial use) without asking every contributor again. You keep the copyright of your work.

## Rules that are never broken

1. No AI provider APIs and no AI provider API keys. Only the official CLIs the user has installed. (Tokens for work-tracking integrations such as Linear or Jira are allowed; they live in the OS keychain.) Exception: each provider's own usage endpoint, called as rule 2 allows, to show usage and limits.
2. Never read, copy, move or send credentials or tokens. Sign-in is always done by the official CLI, in the built-in terminal, or with no window when it only opens the browser (Claude Code). Two exceptions: (a) Usage and limits: Nexum may read a CLI's own sign-in token in memory and send it only to that provider's own usage endpoint. The token is never stored, logged, copied or sent anywhere else. (b) The built-in browser (Chromium) may import cookies from the user's Chrome and keep saved passwords. All browser data is encrypted on disk and, when synced, end-to-end encrypted with post-quantum keys (hybrid ML-KEM-768); it never leaves the device unencrypted.
3. Switching accounts can be automatic when a limit is reached.
4. macOS, Windows and Linux: paths through `std::path`, nothing that assumes bash.
5. English and Spanish are complete and reviewed; other languages may be machine-translated; no hard-coded strings anywhere. Add new strings to `src/i18n/en.json` and `src/i18n/es.json`; `bun run lint:keys` catches a key missing from English.
6. Code, comments, commits and docs are in English (only `src/i18n/*.json` (non-English), `README.es.md` and `docs/PRIVACY.es.md` are in other languages).

## Workflow

- Branch from `main`, keep pull requests small. Nobody pushes to `main`: every change goes through a pull request that passes CI, and the owner approves it.
- [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `docs:`, `ci:`, `chore:`, `test:`, `refactor:`.
- Every file starts with a header comment; every function, struct, component and hook has a doc comment.
- Tests: `cargo test` for Rust, `bun run test` (Vitest) for the frontend. Adapters are tested against recorded CLI output in `src-tauri/tests/fixtures/`; recordings must not contain personal data.
- Before pushing: `bun run lint && bun run test` and, in `src-tauri/`, `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`.

## Reporting security issues

Do not open a public issue. See [SECURITY.md](SECURITY.md).
