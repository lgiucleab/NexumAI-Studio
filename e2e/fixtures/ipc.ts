/**
 * The mocked Tauri backend: answers each command from the fixture records and
 * plays the adapter for `sessions_send`. Unknown commands resolve to null, so
 * a screen that needs one shows its empty state instead of crashing.
 */
import type { InvokeArgs } from '@tauri-apps/api/core'
import { account, profile, project, reply, session, syncStatus } from './data'

/** A Channel as the app passes it to invoke(): only its callback id matters here. */
type ChannelArg = { id: number }

declare global {
  // Merges into the DOM's Window, which only an interface can do.
  // oxlint-disable-next-line typescript/consistent-type-definitions
  interface Window {
    /** Every command the app called, in order (read by the tests). */
    __ipc: { cmd: string; args?: InvokeArgs }[]
    /** Commands whose next call fails with this backend error (set by the tests). */
    __fail: Record<string, { code: string; message: string }>
    /** How many stored messages the fixture chat has (set by a test before the app loads). */
    __historyLength?: number
    /** Extra projects the sidebar lists after the fixture one (set by a test before the app loads). */
    __moreProjects?: string[]
    __TAURI_INTERNALS__: { runCallback: (id: number, data: unknown) => void }
  }
}

window.__ipc = []
window.__fail = {}

/** Sends `events` to a Channel in order, the way the backend's Channel::send does. */
function stream(channel: ChannelArg, events: unknown[]) {
  events.forEach((message, index) => {
    // A tick apart, as a CLI's output arrives.
    setTimeout(
      () => window.__TAURI_INTERNALS__.runCallback(channel.id, { index, message }),
      index * 20
    )
  })
}

/** The fixture project's files. */
const LOGIN_TS =
  "import { hash } from './hash'\n\n/** Signs a user in. */\nexport async function login(name: string, pw: string) {\n  return hash(pw)\n}\n"
const README = `# demo-app

See [the notes](https://example.com/notes) and run \`bun install\`.

- [x] Password hashing
- [ ] Rate limits

| Command | What it does |
| --- | --- |
| bun dev | Runs the app |

$$
E = mc^2
$$

\`\`\`ts
export const a = 1
\`\`\`

![logo](docs/logo.png) ![remote](https://example.com/x.png)
`
const PIXEL =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

const replies: Record<string, (args: Record<string, unknown>) => unknown> = {
  app_status: () => null,
  accounts_list: () => [account],
  projects_list: () => [
    project,
    ...(window.__moreProjects ?? []).map((name, i) => ({
      ...project,
      id: `proj-${i + 2}`,
      name,
      path: `/projects/${name}`
    }))
  ],
  sessions_list: () => [session],
  // One project file, for the Files tab and the code editor.
  git_files: () => ['README.md', 'src/login.ts', 'docs/logo.png'],
  files_read: (args) => (args.path === 'README.md' ? README : LOGIN_TS),
  // A 1×1 PNG, for the Markdown view's project image.
  files_read_image: () => Uint8Array.from(atob(PIXEL), (c) => c.charCodeAt(0)).buffer,
  sync_status: () => syncStatus,
  profile_get: () => profile,
  // Alternating questions and answers, for tests of a long chat.
  sessions_messages: () =>
    Array.from({ length: window.__historyLength ?? 0 }, (_, seq) => ({
      seq,
      role: seq % 2 === 0 ? 'user' : 'assistant',
      event:
        seq % 2 === 0
          ? { type: 'user_message', text: `Question ${seq}` }
          : { type: 'text_delta', text: `Answer ${seq}` },
      createdAt: seq
    })),
  sessions_send: (args) => {
    stream(args.onEvent as ChannelArg, reply)
    return null
  }
}

/** The mockIPC handler. */
export function handle(cmd: string, args?: InvokeArgs): unknown {
  window.__ipc.push({ cmd, args })
  const failure = window.__fail[cmd]
  if (failure) {
    delete window.__fail[cmd]
    throw failure
  }
  const reply = replies[cmd]
  if (reply) {
    return reply((args ?? {}) as Record<string, unknown>)
  }
  return cmd.endsWith('_list') ? [] : null
}
