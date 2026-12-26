# Releasing Nexum

How to cut a release, the update key, and the secrets that turn on code signing. Design: `docs/superpowers/specs/2026-12-10-release-builds-design.md`.

## Cut a release

1. Set `version` in `src-tauri/tauri.conf.json` (for example `0.2.0`) in a pull request and merge it: `main` takes no direct pushes.
2. Tag the merge commit (only the owner can make or move `v*` tags) and push the tag:
   ```bash
   git tag v0.2.0
   git push origin v0.2.0
   ```
3. The **Release** workflow checks that the tag matches the version (`scripts/check-version.ts`). It then builds every installer and the update files into a **draft** GitHub release.
4. Open the draft on GitHub and check the files. `latest.json` must be there and list `darwin-aarch64`, `darwin-x86_64`, `windows-x86_64`, `linux-x86_64` and `linux-aarch64`; without it, installed copies won't see the release. It must also have `background` (the `feed` job adds it): it tells installed copies whether this version restarts the program that keeps terminals running. Without it, they wait for a click whenever something runs. The four `nexum-helper-…` files and their `.sig` files must be there too: without them, nobody can install the helper on an SSH host. Then write the notes and click **Publish**.
   - If `worker/` changed since the last release, deploy the server first (`cd worker && bun run deploy`). After 0.3.0 this is a must: the old server refuses sync to accounts without a subscription.
   - Publishing is what makes the release the "latest", and installed copies find it from there (`releases/latest/download/latest.json`). Nothing reaches users before you publish.
   - Publishing also copies the update file to the release `beta` (`.github/workflows/beta-feed.yml`), where copies with **Get test versions** on look. Leave that release alone.

**Test versions:** the same steps with a version such as `1.1.0-beta.1`. The workflow marks the release "prerelease", so only copies with **Get test versions** on find it. It opens the same data as the finished app, and an older version can't open data that a newer one changed: say so in its notes.

**First release:** do a dry run first. Push a tag for the current version, check that the draft has every installer, the `.sig` files and a complete `latest.json`, then delete the draft and the tag. The matrix jobs write `latest.json` in parallel, and only a real run on GitHub shows that none of them drop a platform.

## The update key (required for updates)

Installed copies only install an update signed with this key. It's free and made once.

1. On your own machine:
   ```bash
   bun tauri signer generate -w ~/.tauri/nexum-updater.key
   ```
2. In GitHub, go to **Settings → Secrets and variables → Actions** and add:
   - `TAURI_SIGNING_PRIVATE_KEY`: the contents of `~/.tauri/nexum-updater.key`.
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: the password you chose. Leave it out if you didn't set one.
3. The public key (`~/.tauri/nexum-updater.key.pub`) is in `src-tauri/tauri.conf.json` under `plugins.updater.pubkey` (added 2026-12-10). It is not secret. Replace it only if you make a new key.
4. **Back up the private key.** If it's lost, copies already installed can't verify new updates, and everyone has to download one release by hand.

Without the secret, the release build stops with "A public key has been found, but no private key". Normal CI and local builds don't make update files, so they don't need the key.

The release workflow refuses to build while `plugins.updater.pubkey` is empty, because a copy built without the key could never verify a later update.

## macOS signing and notarization (optional, Apple Developer account)

Without these, macOS warns on first open: people right-click the app, choose **Open**, then confirm. When the secrets below exist, the workflow signs with your Developer ID and notarizes, with no workflow change needed:

| Secret                       | What it is                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------ |
| `APPLE_CERTIFICATE`          | Your "Developer ID Application" certificate exported as `.p12`, base64-encoded |
| `APPLE_CERTIFICATE_PASSWORD` | The `.p12` export password                                                     |
| `APPLE_SIGNING_IDENTITY`     | For example `Developer ID Application: Your Name (TEAMID)`                     |
| `APPLE_ID`                   | The Apple ID email used for notarization                                       |
| `APPLE_PASSWORD`             | An app-specific password for that Apple ID                                     |
| `APPLE_TEAM_ID`              | Your 10-character team ID                                                      |

Setting `APPLE_CERTIFICATE` is what switches signing on. Set all six together.

## The background program

Agents and terminals go on after the app quits in `nexum-helper`, which ships inside the app. The workflow builds it first (`scripts/sidecar.ts`, for both Apple chips on macOS), and `tauri.release.conf.json` names it in `bundle.externalBin`.

- **Signing.** Tauri signs and notarizes it with the app when the secrets above exist. The app runs a copy of it from its data folder, which keeps the signature. Once Windows signing is wired, check that `nexum-helper.exe` is signed as well.
- **To check in a draft:** on macOS, `codesign --verify --deep --strict` on the app and `codesign -dv` on `Contents/MacOS/nexum-helper`. Then start a terminal, quit, and open the app again: the terminal must be there.
- **Without the release config** (a plain `bun run tauri build`) the helper is not in the app. Terminals and agents then run in the app itself and end with it.
- **A changed protocol** (`VERSION` in `src-tauri/helper/src/proto.rs`): the app still talks to the versions from `OLDEST` on. Raise `OLDEST` only when it can't: an update then ends what runs in the background.

## The Chromium Browser engine (beta, development builds only)

Settings → Browser offers a Chromium engine only in builds made with the `cef` cargo feature. Release builds don't have it yet: bundling, signing, the sandbox, Linux and Windows are later steps.

| What        | Value                                                                                         |
| ----------- | --------------------------------------------------------------------------------------------- |
| CEF         | 158.0.7 (Chromium 158.0.8127.108), through the `cef` crate `=158.1.1`. Upgrade both together. |
| Size        | The framework is about 340 MB unpacked on macOS arm64 (the minimal distribution).             |
| Build tools | CMake and Ninja (`brew install cmake ninja`).                                                 |

To run it on macOS:

1. Export CEF once, outside the repository: `cargo install export-cef-dir --version 158.1.1+158.0.7`, then `export-cef-dir --force <folder>`.
2. `CEF_PATH=<folder> bun run dev:cef`. It builds the `cef` feature, puts the app in a dev bundle (`src-tauri/target/debug/cef-dev/nexum.app`, with the framework and the five `nexum Helper` apps CEF starts for its child processes), and runs it against the Vite dev server.
3. The dev bundle is a new unsigned app, so macOS asks once per build to let it read NexumAI Studio's database key from the keychain. The app waits until you answer.

Notes for the release step: every helper app must be signed and notarized with the main app, with the hardened-runtime entitlements CEF documents (JIT for the renderer). The spike runs with CEF's sandbox off.

## Windows signing (not wired yet)

Without signing, Windows SmartScreen shows "Windows protected your PC": people click **More info**, then **Run anyway**. Pick a provider, then add the matching setting to `src-tauri/tauri.conf.json` under `bundle.windows`, plus its secrets in the workflow:

- **Azure Trusted Signing** (about $10/month): a `signCommand` that runs `trusted-signing-cli` with your account, profile and endpoint. Credentials go through `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` and `AZURE_TENANT_ID` secrets.
- **A classic code-signing certificate** (OV/EV, from $200/year): import the `.pfx` on the runner, then set `certificateThumbprint`, `digestAlgorithm: "sha256"` and `timestampUrl`.

See https://v2.tauri.app/distribute/sign/windows/ for both.

## Linux

The AppImage updates itself. A `.deb` install updates itself only if `latest.json` has a `linux-x86_64-deb` entry (check this in the dry run); otherwise it gets the error and Download path described below. A `.deb` update asks for the admin password, because it installs with `dpkg`. If an update can't install, the app shows the error and a **Download** button that opens the releases page.
