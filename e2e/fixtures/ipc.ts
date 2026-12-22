/**
 * The mocked Tauri backend: answers each command from the fixture records and plays the adapter
 * for `sessions_send`. Unknown commands resolve to null, so a screen shows its empty state.
 */
import type {
  AgentInfo,
  GitStatus,
  KeptBranch,
  OtherWorktree,
  PrInfo,
  ProjectRepo,
  Removal,
  Session,
  Worktree
} from '../../src/lib/api'
import type { InvokeArgs } from '@tauri-apps/api/core'
import { followUpReplies } from './followUps'
import { accountReplies, turn } from './limits'
import { forks, rewindReplies } from './rewind'
import { LOGIN_HUNK, profile, project, session, syncStatus } from './data'

/** A Channel as the app passes it to invoke(): only its callback id matters here. */
type ChannelArg = { id: number }

declare global {
  // Merges into the DOM's Window, which only an interface can do.
  // oxlint-disable-next-line typescript/consistent-type-definitions
  interface Window {
    /** Every command the app called, in order (read by the tests). */
    __ipc: { cmd: string; args?: InvokeArgs }[]
    /** Project files' text, where it isn't the fixture's; a test may change it as an agent would. */
    __files: Record<string, string>
    /** Commands whose next call fails with this backend error (set by the tests). */
    __fail: Record<string, { code: string; message: string }>
    /** How many stored messages the fixture chat has (set by a test before the app loads). */
    __historyLength?: number
    /** Stored chat events, in place of the generated questions and answers (set by a test). */
    __history?: unknown[]
    /** Whether git sees `src/login.ts` changed, for the diff views (set by a test). */
    __loginChanged?: boolean
    /** Extra projects the sidebar lists after the fixture one (set by a test before the app loads). */
    __moreProjects?: string[]
    /** The worktrees cleanup finds, and what its rules removed (set by a test before loading). */
    __worktrees?: Worktree[]
    __cleanupLog?: Removal[]
    /** A project folder of several repositories: them, and each one's status and pull request. */
    __repos?: ProjectRepo[]
    __repoStatus?: Record<string, GitStatus>
    __repoPrs?: Record<string, PrInfo>
    __others?: OtherWorktree[]
    /** Chats listed after the fixture one (set by a test before the app loads). */
    __sessions?: Session[]
    /** The Privacy settings' state, as the backend reports it. */
    __telemetry: {
      enabled: boolean
      available: boolean
      blockedBy: string | null
      installId: string
    }
    /** The Browser engines this build has (set by a test before the app loads). */
    __engines?: string[]
    /** The worktree chat being created, for a test to report on and answer. */
    __creation?: {
      report: (progress: unknown) => void
      done: (session: unknown) => void
      fail: (error: unknown) => void
    }
    /** The folder the Add project picker returns (set by a test; none = cancelled). */
    __pickFolder?: string
    /** The agent CLIs `agents_list` reports (set by a test; none = an empty list). */
    __agents?: AgentInfo[]
    /** What `clients_check` reports for every CLI (set by a test; none = no reply). */
    __clientCheck?: unknown
    __TAURI_INTERNALS__: { runCallback: (id: number, data: unknown) => void }
  }
}

window.__ipc = []
window.__files = {}
/** The chats made by `sessions_create_worktree`. */
const created: unknown[] = []
window.__fail = {}
window.__telemetry = {
  enabled: false,
  available: true,
  blockedBy: null,
  installId: '00000000-0000-4000-8000-000000000001'
}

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

/** A one-page PDF whose text says "cache" twice (step 2.14's viewer). */
const SPEC_PDF =
  'JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCA2MTIgNzkyXSAvUmVzb3VyY2VzIDw8IC9Gb250IDw8IC9GMSA1IDAgUiA+PiA+PiAvQ29udGVudHMgNCAwIFIgPj4KZW5kb2JqCjQgMCBvYmoKPDwgL0xlbmd0aCAxMjUgPj4Kc3RyZWFtCkJUIC9GMSAxOCBUZiA3MiA3MjAgVGQgKDEuIENhY2hpbmcpIFRqIDAgLTI4IFRkIC9GMSAxMiBUZiAoRXZlcnkgcmVxdWVzdCBmaXJzdCBhc2tzIHRoZSBjYWNoZS4gQSBtaXNzIGZpbGxzIHRoZSBjYWNoZS4pIFRqIEVUCmVuZHN0cmVhbQplbmRvYmoKNSAwIG9iago8PCAvVHlwZSAvRm9udCAvU3VidHlwZSAvVHlwZTEgL0Jhc2VGb250IC9IZWx2ZXRpY2EgPj4KZW5kb2JqCnhyZWYKMCA2CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAwOSAwMDAwMCBuIAowMDAwMDAwMDU4IDAwMDAwIG4gCjAwMDAwMDAxMTUgMDAwMDAgbiAKMDAwMDAwMDI0MSAwMDAwMCBuIAowMDAwMDAwNDE3IDAwMDAwIG4gCnRyYWlsZXIKPDwgL1NpemUgNiAvUm9vdCAxIDAgUiA+PgpzdGFydHhyZWYKNDg3CiUlRU9GCg=='

/** The projects' hook settings, as saved. */
let hookSettings: unknown = {
  setupPolicy: 'run',
  waitForSetup: null,
  source: null,
  localSetup: null,
  localArchive: null,
  alwaysTrust: false,
  approved: [],
  sharedPaths: ['node_modules'],
  baseRef: null,
  repos: [],
  cleanup: 'follow',
  cleanupRules: {
    merged: false,
    unchanged: false,
    unchangedDays: 1,
    inactive: false,
    inactiveDays: 30,
    keepIgnored: false
  }
}

/** The branch that stays when the fixture chat `old` loses its worktree. */
const KEPT: KeptBranch = {
  repo: '/tmp/demo-app',
  name: 'nexum/old-spike',
  commit: 'c1',
  commits: 4,
  base: 'main',
  committedAt: 0
}

/** The app's cleanup rules, as saved. */
let cleanupRules: unknown = {
  merged: false,
  unchanged: false,
  unchangedDays: 1,
  inactive: false,
  inactiveDays: 30,
  keepIgnored: false
}

const replies: Record<string, (args: Record<string, unknown>) => unknown> = {
  app_status: () => null,
  browser_engines: () => window.__engines ?? ['system'],
  system_fonts: () => ['Arial', 'Georgia', 'Menlo'],
  keep_awake_set: ({ mode, screen }) => ({ mode, screen, active: mode === 'on' }),
  ports_scan: () => ({ ports: [], unavailable: null }),
  telemetry_status: () => window.__telemetry,
  telemetry_set: ({ enabled }) =>
    (window.__telemetry = { ...window.__telemetry, enabled: !!enabled }),
  telemetry_reset_id: () =>
    (window.__telemetry = {
      ...window.__telemetry,
      installId: '00000000-0000-4000-8000-000000000002'
    }),
  telemetry_track: () => null,
  projects_pick_folder: () => window.__pickFolder ?? null,
  projects_add: ({ path }) => ({
    ...project,
    id: 'proj-new',
    name: String(path).split('/').pop(),
    path
  }),
  agents_list: () => window.__agents ?? [],
  clients_check: () => window.__clientCheck ?? null,
  projects_list: () => [
    project,
    ...(window.__moreProjects ?? []).map((name, i) => ({
      ...project,
      id: `proj-${i + 2}`,
      name,
      path: `/projects/${name}`
    }))
  ],
  sessions_list: () => [session, ...(window.__sessions ?? []), ...created, ...forks],
  git_branches: () => [
    { full: 'refs/heads/main', name: 'main', remote: false },
    { full: 'refs/heads/nexum/fix-login-bug', name: 'nexum/fix-login-bug', remote: false },
    { full: 'refs/remotes/origin/new-auth', name: 'origin/new-auth', remote: true }
  ],
  projects_other_worktrees: () => window.__others ?? [],
  projects_repos: () => window.__repos ?? [],
  link_title: () => 'Login fails after token refresh',
  hooks_get: () => ({
    settings: hookSettings,
    fileName: null,
    file: null,
    fileError: null,
    setupTrusted: true,
    archiveTrusted: true,
    setupHash: null,
    archiveHash: null,
    entries: [
      { name: '.cache', isFolder: true },
      { name: 'node_modules', isFolder: true },
      { name: '.env', isFolder: false }
    ]
  }),
  cleanup_get: () => ({ rules: cleanupRules, log: window.__cleanupLog ?? [] }),
  cleanup_save: ({ rules }) => {
    cleanupRules = rules
    return null
  },
  // Only the rules asked about count, as in the backend.
  cleanup_scan: ({ rules }) =>
    (window.__worktrees ?? []).map((w) => ({
      ...w,
      rules: w.rules.filter((r) => (rules as Record<string, unknown>)[r])
    })),
  cleanup_size: ({ sessionId }) => (sessionId === 'old' ? 1_440_000_000 : 212_000_000),
  cleanup_remove: ({ sessionId }) => (sessionId === 'old' ? [KEPT] : []),
  cleanup_run: () => [],
  sessions_delete: ({ id }) => (id === 'old' ? [KEPT] : []),
  sessions_delete_worktree: () => [],
  hooks_save: ({ settings }) => {
    hookSettings = settings
    return null
  },
  // One project file, for the Files tab and the code editor.
  git_files: () => ['README.md', 'src/login.ts', 'docs/logo.png', 'docs/spec.pdf'],
  files_read: (args) =>
    window.__files[String(args.path)] ?? (args.path === 'README.md' ? README : LOGIN_TS),
  files_save: (args) => {
    const path = String(args.path)
    const now = window.__files[path] ?? (path === 'README.md' ? README : LOGIN_TS)
    if (args.expected !== null && args.expected !== now) {
      throw { code: 'file.changed', message: '' }
    }
    window.__files[path] = String(args.text)
  },
  files_draft: () => null,
  files_keep_draft: () => null,
  // A 1×1 PNG, for the Markdown view's project image.
  files_read_image: () => Uint8Array.from(atob(PIXEL), (c) => c.charCodeAt(0)).buffer,
  files_read_pdf: () => Uint8Array.from(atob(SPEC_PDF), (c) => c.charCodeAt(0)).buffer,
  sync_status: () => syncStatus,
  profile_get: () => profile,
  // Alternating questions and answers, for tests of a long chat.
  sessions_messages: () =>
    window.__history?.map((event, seq) => ({ seq, role: 'assistant', event, createdAt: seq })) ??
    Array.from({ length: window.__historyLength ?? 0 }, (_, seq) => ({
      seq,
      role: seq % 2 === 0 ? 'user' : 'assistant',
      event:
        seq % 2 === 0
          ? { type: 'user_message', text: `Question ${seq}`, attachments: [] }
          : { type: 'text_delta', text: `Answer ${seq}` },
      createdAt: seq
    })),
  git_status: ({ repo }) =>
    window.__repoStatus?.[String(repo)] ??
    (window.__loginChanged
      ? {
          branch: 'main',
          upstream: null,
          ahead: 0,
          behind: 0,
          hasCommits: true,
          merging: null,
          files: [
            {
              path: 'src/login.ts',
              code: 'M',
              staged: false,
              unstaged: true,
              work: 'M',
              linesWork: { added: 2, removed: 1 }
            }
          ]
        }
      : null),
  scm_pr_info: ({ repo }) => window.__repoPrs?.[String(repo)] ?? null,
  scm_pr_base: () => 'main',
  review_diff: (args) => ({
    path: args.path,
    binary: false,
    untracked: false,
    hunks: [LOGIN_HUNK]
  }),
  // The terminal's id, and a staged attachment's path: never null in Rust.
  pty_open_shell: () => 'pty-1',
  attachments_stage: () => 'attachments/staged.jpg',
  sessions_create_worktree: (args) =>
    new Promise((done, fail) => {
      let index = 0
      window.__creation = {
        report: (message) =>
          window.__TAURI_INTERNALS__.runCallback((args.onProgress as ChannelArg).id, {
            index: index++,
            message
          }),
        done: (made) => {
          created.push(made)
          done(made)
        },
        fail
      }
    }),
  ...followUpReplies,
  ...rewindReplies,
  ...accountReplies,
  sessions_send: (args) => {
    stream(args.onEvent as ChannelArg, turn())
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
