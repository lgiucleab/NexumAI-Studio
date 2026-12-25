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
import { automationReplies } from './automations'
import { botReplies } from './bots'
import { hostReplies } from './hosts'
import { browserReplies } from './browser'
import { cliReplies } from './cli'
import { crewChats, crewReplies } from './crew'
import { skillReplies } from './skills'
import { themeReplies } from './themes'
import { windowReplies } from './windows'
import { issueReplies } from './issues'
import { mcpServerReplies } from './mcpServers'
import { fileReplies } from './files'
import { followUpReplies } from './followUps'
import { accountReplies, turn } from './limits'
import { notebookReplies } from './notebooks'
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
    /** The window's label, for an extra one (set by a test before loading). */
    __window?: string
    /** Extra projects the sidebar lists after the fixture one (set by a test before the app loads). */
    __moreProjects?: string[]
    /** The first Telegram bot's owner sent the code (`bots.ts`). */
    __pairBot?: () => void
    /** The worktrees cleanup finds, and what its rules removed (set by a test before loading). */
    __worktrees?: Worktree[]
    __cleanupLog?: Removal[]
    /** Several repositories in the project folder, then its other worktrees. */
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
    /** What is picked in the browser page (set by a test). */
    __picked?: { seq: number; elements: unknown[] }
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
  format: { on: false, command: '', files: '' },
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
  ...automationReplies,
  ...botReplies,
  ...hostReplies,
  ...issueReplies,
  ...cliReplies,
  ...crewReplies,
  ...skillReplies,
  ...themeReplies,
  ...mcpServerReplies,
  ...browserReplies,
  system_fonts: () => ['Arial', 'Georgia', 'Menlo'],
  keep_awake_set: ({ mode, screen }) => ({ mode, screen, active: mode === 'on' }),
  ports_scan: () => ({ ports: window.__ports ?? [], unavailable: null }),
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
  agents_update: () => [],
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
  ...windowReplies,
  sessions_list: () => [
    session,
    ...(window.__sessions ?? []),
    ...created,
    ...forks,
    ...crewChats()
  ],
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
  ...fileReplies,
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
  ...notebookReplies,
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
