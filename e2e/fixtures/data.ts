/**
 * Fixture records the mocked backend serves: one project, one Claude account
 * and one chat. Invented values only (no real emails, paths or account ids).
 */
import type { Account, AgentEvent, Profile, Project, Session, SyncStatus } from '../../src/lib/api'

// Recent, so the chat is listed rather than folded under Settled.
const now = Date.now()

export const account: Account = {
  id: 'acc-1',
  client: 'claude',
  name: 'Work',
  color: 'teal',
  configDir: null,
  createdAt: 1_765_000_000_000,
  icon: null
}

export const project: Project = {
  id: 'proj-1',
  name: 'demo-app',
  path: '/projects/demo-app',
  createdAt: 1_765_000_000_000
}

export const session: Session = {
  id: 'sess-1',
  projectId: project.id,
  accountId: account.id,
  client: 'claude',
  title: 'Fix the login bug',
  model: null,
  mode: 'chat',
  worktreePath: null,
  branch: null,
  cliSessionId: null,
  status: 'idle',
  createdAt: now,
  effort: null,
  permissionMode: null,
  originDevice: null,
  handedTo: null,
  parentSessionId: null,
  lastActivityAt: now,
  pinned: false,
  unread: false,
  archivedAt: null,
  snoozedUntil: null,
  sectionId: null,
  nestParentId: null,
  keepAwake: false,
  activityClearedAt: null,
  base: null,
  link: null,
  repos: [],
  outside: false
}

/** A build without sync identifiers: no sign-in screen. */
export const syncStatus: SyncStatus = {
  configured: false,
  signedIn: false,
  email: null,
  deviceReady: false,
  recoveryUnconfirmed: false,
  accountHasData: null,
  syncUrl: null
}

export const profile: Profile = {
  name: 'Test User',
  alias: null,
  email: null,
  photo: null,
  source: 'none',
  needsSignInAgain: false
}

/** What the mocked adapter streams back for any message: one short turn. */
export const reply: AgentEvent[] = [
  {
    type: 'session_started',
    cli_session_id: 'cli-1',
    model: 'claude-sonnet',
    commands: [],
    skills: [],
    models: [],
    modes: []
  },
  { type: 'text_delta', text: 'Fixed: the token is now refreshed before it expires.' },
  {
    type: 'turn_end',
    cost_usd: 0.01,
    is_error: false,
    duration_ms: 1200,
    context_tokens: null,
    context_window: null
  }
]

/** The one review chunk of `src/login.ts` when it is changed: `pw` renamed `password`. */
export const LOGIN_HUNK = {
  header: '@@ -4,3 +4,3 @@',
  kept: false,
  patch: 'LOGIN',
  lines: [
    {
      kind: '-',
      old: 4,
      new: null,
      text: 'export async function login(name: string, pw: string) {'
    },
    { kind: '-', old: 5, new: null, text: '  return hash(pw)' },
    {
      kind: '+',
      old: null,
      new: 4,
      text: 'export async function login(name: string, password: string) {'
    },
    { kind: '+', old: null, new: 5, text: '  return hash(password)' },
    { kind: ' ', old: 6, new: 6, text: '}' }
  ]
}
