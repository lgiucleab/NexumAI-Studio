<!-- Draft: checked by the owner before publishing; not legal advice. -->

# NexumAI Studio Privacy Policy

Version 2026-12-22

This policy covers the sign-in and sync service that the NexumAI Studio desktop app uses. NexumAI Studio itself runs on your computer; the service only exists so you can sign in and sync between your devices.

## Who runs the service

The NexumAI runs it. To contact us, open an issue in the repository: [https://github.com/lgiucleab/NexumAI-Studio](https://github.com/lgiucleab/NexumAI-Studio)

## What the server stores

- Your name, email address and profile picture URL, as given by GitHub or Google when you sign in, or the email address you type to sign in with a code.
- Sign-in records and tokens.
- Encrypted sync data. It is encrypted on your computer and the server cannot read it.
- Your devices' public keys and pairing requests.
- Relay connections for phone control. They pass messages between your computer and your phone without keeping them.
- If you subscribe to Studio Pro: your subscription's status, price and renewal or end dates. Card and billing details stay with Stripe.

## What never leaves your computer

- Your CLI logins and credentials (Claude Code, Codex, Gemini, OpenCode and the others in Settings › Agents). Signing in to them is always done by the official CLI on your computer.
- The private halves of your keys.
- What you say when you dictate. Speech is turned into text on your computer and the audio is not kept. Dictation needs a speech model, which the app downloads from Hugging Face only when you press Download; Hugging Face then sees your IP address, as with any download.
- What you type in terminals. Each project's shell history is kept in the app's data folder, unless you turn that off in Settings → Terminal. Importing terminal colors reads Ghostty's or Warp's files only when you press the button.
- The project files you open and edit. Text you haven't saved yet is kept in the app's encrypted database until you save or discard it. Notebooks run with the Python on your computer, only after you allow it for that notebook; what a notebook's own code does is up to that code. If your Python lacks `ipykernel`, the app downloads it from PyPI only when you press the button; PyPI then sees your IP address.

## Where it runs

On Cloudflare: Workers, D1 and Durable Objects. Sign-in codes are emailed through Resend, which receives your email address and the code. Studio Pro is sold through Stripe, the merchant of record (Stripe Managed Payments): it handles the checkout, your payment details, tax and the invoices under its own privacy policy, and receives your email address and your account's random id to link the subscription to your account.

## How long data is kept

Your data is kept until you delete your account. Signing out does not delete your account. After you delete it, only a marker stays: the account's random id and the time of deletion. It is kept so that your other computers cannot write to the deleted account again. Two other things can stay for a short time: sign-in verification records, which expire within minutes, and the phone-control relay channels of your other computers, until phone control is turned off on each of them.

## How to delete everything

In the app, go to Settings → Profile → Delete account. This cancels a running Studio Pro subscription and erases your sign-in, your subscription status, your encrypted synced data, and your paired devices and phones from the server. Stripe keeps its own records of past payments, as the law requires. Everything on your computers, and your CLI logins, stays where it is.

## Anonymous usage data (off unless you turn it on)

The app sends nothing about how you use it unless you turn on Settings → Privacy → "Share anonymous usage data". It is off by default, and it stays off on a computer where `DO_NOT_TRACK` or `NEXUM_TELEMETRY_DISABLED` is set, or in automated (CI) runs.

When it is on, the app sends these events, and nothing else, to PostHog's EU Cloud, with location lookup from your IP address turned off and no person profiles:

- With every event: the app version, the operating system and its version, the processor type, a random install id, and a random id for this launch.
- App opened.
- Session started or created: which CLI (Claude Code, Codex, Gemini, OpenCode and the others in Settings › Agents), and chat or terminal.
- Message sent: which CLI.
- Agent error: which CLI and a category (sign-in, limit, network, crash, other).
- Project added: how (a folder), and whether it is a Git repository.
- Pane split: how many panes are open.
- Setting changed: which setting (theme, language, Use system SSH) and its new value.
- Usage data turned on.

It never includes your code, prompts, replies, terminal output, file or project names, paths, branch names, account ids or emails. The install id is random and only on your computer; Settings → Privacy → Reset replaces it, so later events can't be linked to earlier ones. Turning usage data off stops it at once; nothing is sent to say so.

## What NexumAI Studio never does

- No ads.
- No selling of data.
- No analytics unless you turn on anonymous usage data (see above).

## Changes

Changes to this policy are published as dated versions in the repository.
