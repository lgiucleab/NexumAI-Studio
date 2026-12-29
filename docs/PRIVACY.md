<!-- Draft: checked by the owner before publishing; not legal advice. -->

# NexumAI Studio Privacy Policy

Version 2026-12-28

This policy covers the sign-in and sync service that the NexumAI Studio desktop app uses. NexumAI Studio itself runs on your computer; the service only exists so you can sign in and sync between your devices.

## Who runs the service

The NexumAI runs it. To contact us, open an issue in the repository: [https://github.com/lgiucleab/NexumAI-Studio](https://github.com/lgiucleab/NexumAI-Studio)

## What the server stores

- Your name, email address and profile picture URL, as given by GitHub or Google when you sign in, or the email address you type to sign in with a code.
- Sign-in records and tokens.
- Encrypted sync data. It is encrypted on your computer and the server cannot read it.
- Your devices' public keys and pairing requests.
- Relay connections for phone control. They pass messages between your computer and your phone without keeping them.
- Skills you share with a link: their name, description and files. They are not encrypted: anyone with the link can read them. See "Shared skills" below.
- If you subscribed to Studio Pro before sync became free: your subscription's status, price and renewal or end dates. Card and billing details stay with Stripe.

## What never leaves your computer

- Your CLI logins and credentials (Claude Code, Codex, Gemini, OpenCode and the others in Settings → Accounts and agents). Signing in to them is always done by the official CLI on your computer. The one exception is live usage, if you turn it on: see below.
- The private halves of your keys.
- What you say when you dictate. Speech is turned into text on your computer and the audio is not kept. Dictation needs a speech model, which the app downloads from Hugging Face only when you press Download; Hugging Face then sees your IP address, as with any download.
- What you type in terminals. Each project's shell history is kept in the app's data folder, unless you turn that off in Settings → Code and terminal. Importing terminal colors reads Ghostty's or Warp's files only when you press the button.
- What you say to an agent in its own terminal. When you go back from the terminal view to the chat, the app reads the conversation file that Claude Code or Codex saved, only the one of that chat, and adds what was said meanwhile to the chat, in the app's encrypted database. It never reads their sign-in files for this. From then on they are messages of the chat like any other.
- What agents and terminals do while the app is closed. A small program that comes with the app keeps them running, unless you turn that off in Settings → General. It runs only on your computer, opens no network port, holds no sign-in, and only your own user can reach it. What agents say meanwhile stays in its memory; if it ends before you open the app again, it writes what you have not seen yet to files in the app's data folder. What a terminal shows, up to its last 5,000 lines, is written there every 30 seconds while it changes, also while the app is open, so that you find it again after your computer restarts. Those files are not encrypted, but only your user can read them. A terminal's file goes when you close that terminal, the others once the app has read them, and all of them when you use Quit Completely or turn this off and open the app again; those older than 30 days go the next time the program starts. It ends by itself 30 minutes after its last agent or terminal.
- The copy of the app's database that an update makes before it changes it. It is encrypted with the same key, stays in the app's data folder, and is deleted when the app starts after 30 days. Until then it still holds chats you delete later.
- The project files you open and edit. Text you haven't saved yet is kept in the app's encrypted database until you save or discard it. Notebooks run with the Python on your computer, only after you allow it for that notebook; what a notebook's own code does is up to that code. If your Python lacks `ipykernel`, the app downloads it from PyPI only when you press the button; PyPI then sees your IP address.

## Live usage (off unless you turn it on)

The app can ask each provider how much of your limits is left. It does so only after you say yes, and you can turn it off, for all or for one provider, in Settings → Accounts and agents.

- **What it reads.** The sign-in that provider's CLI already keeps on your computer. If it is in the macOS keychain, your system asks you first, and only you can answer.
- **Where it goes.** Straight from your computer to that provider and nowhere else: Anthropic, OpenAI, Cursor, Google, xAI or Kimi. Some also need your account's id with them. For Copilot, the app asks GitHub through your own `gh`.
- **How often.** Every 15 minutes while the app is in view, or when you press refresh.
- **What is kept.** The sign-in stays in memory, is never written down or logged, and is forgotten when it expires, when you turn live usage off or when you quit. The app never renews it. The percentages and reset times it gets back are kept on your computer.

## The built-in browser

The browser opens the pages you ask for, and those sites see you as they would in any browser: your IP address, their own cookies and what you type into them. They follow their own privacy policies. What you type in the address bar that is not an address goes to the search engine chosen in Settings → Browser and passwords. The app adds no tracking and sends us nothing about the pages you visit.

What is kept on your computer:

- **Cookies.** Cookies with an expiry date are kept in the app's encrypted database, whose key is in your system's keychain, separately for each browser profile. Cookies without one end when you quit the app.
- **Everything else a site stores** (its cache, local storage and databases) stays in memory only and is gone when you quit.
- **Saved logins.** The site, username and password you save are kept in the same encrypted database. A login fills only when you pick it, and only on the exact site it was saved for.
- **Tabs.** The addresses of your open tabs, so they can open again.
- **Downloads.** Files go to your Downloads folder and are never opened by themselves.

What some of its features do:

- **Offer to save a password.** While "Offer to save" is on in Settings → Browser and passwords (it is on by default), the app looks for sign-in forms in the pages you open, on your computer only. It holds what you sent with one in memory until you answer whether to save it, or close the tab. Turn it off and pages are not looked at.
- **Import cookies.** The app reads Chrome's cookies only when you start an import, and only for the sites you choose. On macOS, your system asks you first for the key Chrome locks its cookies with; the app uses it once and does not keep it. You can also import from a file.
- **Import or export logins.** An exported file is not encrypted: anyone who opens it can read every password.
- **Annotate.** The app reads the parts of a page you pick, and takes a picture of it, only while Annotate is on. They go into your chat's message box, and to your CLI's provider only if you send that message.

Cookies never leave your computer through our sync. Saved logins are synced only if you turn on "Sync to my other devices" in Settings → Browser and passwords, on each device. They are then end-to-end encrypted on your computer, with post-quantum keys, and the server cannot read them. Turning it off leaves each device the logins it has.

To erase this data: Settings → Browser and passwords signs a profile out of its sites or removes it, and deletes saved logins.

## Automations, integrations and bots

- **Automations.** They are kept on your computer. If you tick "Also run while the app is closed", the app adds a timer to your system (launchd, Task Scheduler or systemd) that opens it without a window for that run. Turning the option off removes the timer.
- **GitHub and GitLab.** The Tasks page uses your own `gh` and `glab`, with their own sign-in.
- **Linear and Jira.** The key you paste is kept in your system's secret store and sent only to that service, directly from your computer. Disconnecting deletes it from your computer.
- **MCP servers.** The app adds and removes them with each CLI's own commands. For a server that needs a key, you give the name of an environment variable; the app reads its value from your shell, in memory, and passes it only to the CLIs you turned that server on for. The app does not store the value.
- **The `nexum` command.** It talks to the open app through a local connection that only your computer can reach, with a random key kept in a file in the app's data folder. Nothing goes over the internet.
- **Telegram bots.** The bot's token is kept in your system's secret store and sent only to Telegram. While the app is open, it reads the bot's messages directly from Telegram. What you write to the bot, the agent's answers and what it asks to do, such as commands and the text of edits, pass through Telegram, which can read them under its own privacy policy. The app keeps your Telegram id and first name, to answer only you. Messages from other people are ignored and not kept. Removing the bot deletes its token from your computer; its messages stay in Telegram until you delete them there.
- **Themes.** A theme is downloaded from the git address you give, whose site sees your IP address. Themes only change colors and stay on your computer.

## Updates, sounds, resources and company policy

- **Updates.** The app looks for a new version in this project's releases on GitHub, which sees your IP address. In Settings → General you can stop it from looking by itself. It also runs the update commands of the agents that have one, such as Claude Code and Codex, when they are not running, and those contact their makers; the switch "Update agents by themselves" in the same place turns that off.
- **Sounds.** If you pick your own file for a notification, the app keeps only where the file is.
- **Resources.** To show the processor and memory in use, the app looks at the programs it started. Nothing of it is saved or sent.
- **Company policy.** An administrator can turn anonymous usage data off, choose how updates work, limit which CLIs start and how little they may ask, and switch off phone control, sync, chat bots, cookie import and automatic account switching. The app reads that from the computer's own settings when it opens and sends nothing about it.
- **Problem reports.** The app writes problems down in a small log that stays on your computer: when, which part, and an error code or number, never your messages, code, emails or passwords. If the app closed by surprise, it asks at the next start whether you want to report it and shows the whole text. Only if you say yes does it open a public GitHub issue in your browser with that text filled in; GitHub gets the text then, and it is published when you submit it.

## Your phone

Phone control is off until you add a phone. The phone opens a web page from our server; there is no app to install.

- **What passes through our server.** Everything between your computer and your phone is encrypted on one and opened on the other: chats, photos, changes and what you ask for. Our server passes the sealed messages on without keeping them. It sees that both are connected, when, and how large the messages are.
- **Keys.** Each phone has its own key. It is in the code you scan, and the app asks you to compare a number before a new phone can see anything. Removing one phone leaves the others alone.
- **Alerts.** Only if you turn them on, on the phone. Your computer encrypts each alert for that phone and sends it through the push service of the phone's browser, such as Apple's, Google's or Mozilla's. That service sees when an alert goes to your phone, not what it says. An alert holds the chat's name and what happened, never what the agent wrote.
- **What stays on the phone.** The last 20 chats you opened, the list of chats and the messages you wrote with no connection, all encrypted, so you can read them offline. They are deleted when you remove the phone and the page hears of it, or when you clear the site's data in the browser.
- **When you close the window.** If you turn on "Keep running when I close the window", the app stays beside the clock and the phone goes on working. If you quit the app, the phone stops.

## Other computers (SSH, WSL and cloud machines)

- **SSH hosts.** The app connects straight from your computer to the hosts you add; nothing passes through our server. What you write to an agent there, and the files and commands it works with, are on that computer. The chat itself is kept in the encrypted database on your computer. Hosts and their chats are not synced.
- **The helper.** After you say yes, the app puts a small program in `~/.nexum-helper` on the host. It opens no port and needs no administrator rights. While you are disconnected, or the app is closed, it keeps agents and terminals running and holds what they say until you are back; it writes that, and what your terminals there show, to files there that only your user on the host can read, and it deletes those older than 30 days the next time it starts. The app downloads it from this project's releases on GitHub, which sees your IP address, and checks its signature. Settings → Connections removes it. Worktrees made on the host stay in `~/.nexum/worktrees` until you delete them.
- **Sign-ins there.** You sign in on the host with the official CLI, in a terminal. No credential is copied to it or from it.
- **Host keys.** When you trust a new host, its key is added to your `known_hosts` file, as `ssh` does.
- **WSL.** The same helper, inside the Linux distribution on your own computer.
- **Cloud machines (experimental).** Your project's own scripts make and destroy them, on your computer, after you have seen and approved them. The app talks to no cloud provider and asks for no key to one. What your scripts send is up to them.

## Shared skills

Sharing a skill sends its files to our server only after you have seen the list and pressed "Create link". You need to be signed in. The files are not end-to-end encrypted, and anyone with the link can read them, so don't share anything secret. Hidden files are left out. Taking the link back deletes the files from the server, and so does deleting your account. Someone who already added the skill keeps their copy.

## Where it runs

On Cloudflare: Workers, D1 and Durable Objects. Sign-in codes are emailed through Resend, which receives your email address and the code. The app sells nothing any more. Subscriptions to Studio Pro from before are with Stripe, the merchant of record (Stripe Managed Payments), which has the payment details, invoices, email address and random account id of those subscribers under its own privacy policy.

## How long data is kept

Your data is kept until you delete your account. Signing out does not delete your account. After you delete it, only a marker stays: the account's random id and the time of deletion. It is kept so that your other computers cannot write to the deleted account again. Two other things can stay for a short time: sign-in verification records, which expire within minutes, and the phone-control relay channels of your other computers, until phone control is turned off on each of them.

## How to delete everything

In the app, go to Settings → Sync and privacy → Delete account. This cancels a Studio Pro subscription that is still running and erases your sign-in, your subscription status, your encrypted synced data, the skills you shared, and your paired devices and phones from the server. Stripe keeps its own records of past payments, as the law requires. Everything on your computers, and your CLI logins, stays where it is.

## Anonymous usage data (off unless you turn it on)

The app sends nothing about how you use it unless you turn on Settings → Sync and privacy → "Share anonymous usage data". It is off by default, and it stays off on a computer where `DO_NOT_TRACK` or `NEXUM_TELEMETRY_DISABLED` is set, where your organization turned it off, or in automated (CI) runs.

When it is on, the app sends these events, and nothing else, to PostHog's EU Cloud, with location lookup from your IP address turned off and no person profiles:

- With every event: the app version, the operating system and its version, the processor type, a random install id, and a random id for this launch.
- App opened.
- Session started or created: which CLI (Claude Code, Codex, Gemini, OpenCode and the others in Settings → Accounts and agents), and chat or terminal.
- Message sent: which CLI.
- Agent error: which CLI and a category (sign-in, limit, network, crash, other).
- Project added: how (a folder), and whether it is a Git repository.
- Pane split: how many panes are open.
- Setting changed: which setting (theme, language, Use system SSH) and its new value.
- Usage data turned on.

It never includes your code, prompts, replies, terminal output, file or project names, paths, branch names, account ids or emails. The install id is random and only on your computer; Settings → Sync and privacy → Reset replaces it, so later events can't be linked to earlier ones. Turning usage data off stops it at once; nothing is sent to say so.

## What NexumAI Studio never does

- No ads.
- No selling of data.
- No analytics unless you turn on anonymous usage data (see above).

## Changes

Changes to this policy are published as dated versions in the repository.
