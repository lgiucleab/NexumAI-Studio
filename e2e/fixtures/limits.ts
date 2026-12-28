/** What the usage-limit tests change (Phase 4 §6.2.4–5): the accounts, and what a message gets. */
import type { AgentEvent, BackChat, KeptTerminal, Policy, TerminalTheme } from '../../src/lib/api'
import { account, reply } from './data'
import { mcpReplies } from './mcp'
import { commandReplies } from './commands'
import { githubReplies } from './github'
import { reviewReplies } from './review'
import { speechReplies } from './speech'
import { usageReplies } from './usage'

declare global {
  // Merges into the DOM's Window, which only an interface can do.
  // oxlint-disable-next-line typescript/consistent-type-definitions
  interface Window {
    /** How many Claude accounts there are (set by a test; none = one). */
    __accounts?: number
    /** How each browser sign-in to Claude ends (set by a test; the last one signs in). */
    __signIns?: boolean[]
    /** What the first message gets, in place of the short reply (set by a test). */
    __reply?: AgentEvent[]
    /** What the organization decided (set by a test; none = nothing). */
    __policy?: Partial<Policy>
    /** The terminals that went on while the app was closed (set by a test). */
    __kept?: KeptTerminal[]
    /** The chats whose agent went on while the app was closed (set by a test). */
    __back?: BackChat[]
    /** The chats the last run of the app cut off (set by a test). */
    __cutOff?: string[]
  }
}

/** What an import of terminal colors finds. */
const mocha: TerminalTheme = {
  name: 'Catppuccin Mocha',
  source: 'ghostty',
  colors: {
    background: '#1e1e2e',
    foreground: '#cdd6f4',
    red: '#f38ba8',
    green: '#a6e3a1',
    yellow: '#f9e2af',
    blue: '#89b4fa'
  }
}

/** The accounts: the fixture one, and signed-in copies of it. */
export const accountReplies: Record<string, (args: Record<string, unknown>) => unknown> = {
  // No CLI to ask: the built-in list shows.
  accounts_models: () => null,
  ...mcpReplies,
  ...speechReplies,
  ...usageReplies,
  // The shortcuts: nothing changed yet, and nothing is written.
  policy_get: () => ({
    noTelemetry: false,
    updates: null,
    allowed: null,
    denied: [],
    modes: [],
    organization: null,
    problem: null,
    ...window.__policy
  }),
  terminals_kept: ({ host }) => (host ? [] : (window.__kept ?? [])),
  keys_read: () => ({ keys: {}, broken: false }),
  keys_write: () => null,
  keys_open: () => null,
  browser_keys: () => null,
  resources_room: () => ({ disk: 90e9, memory: 60 }),
  // The app, the first chat's agent and a terminal another window shows.
  resources_read: () => ({
    app: { cpu: 3.2, memory: 432_013_312, programs: 4 },
    chats: [
      { sessionId: 'sess-1', idle: null, load: { cpu: 18, memory: 671_088_640, programs: 5 } }
    ],
    terminals: [
      { id: 'elsewhere', folder: 'demo-app', load: { cpu: 6, memory: 301_989_888, programs: 3 } }
    ]
  }),
  ...commandReplies,
  ...githubReplies,
  ...reviewReplies,
  terminal_themes_find: () => [mocha],
  accounts_list: () =>
    window.__usage?.map(({ client }) => ({ ...account, id: client, client })) ??
    Array.from({ length: window.__accounts ?? 1 }, (_, i) =>
      i === 0 ? account : { ...account, id: `acc-${i + 1}`, name: `Account ${i + 1}` }
    ),
  // Told once, as the backend does: strict mode loads the app twice.
  sessions_back: () => window.__back?.splice(0) ?? [],
  sessions_cli_back: () => null,
  background_set: () => null,
  tray_set: () => null,
  tray_hide: () => true,
  login_start: () => false,
  login_start_set: () => null,
  background_stop: () => null,
  quit_completely: () => null,
  background_work: () => ({
    all: { agents: 2, terminals: 3 },
    background: { agents: 2, terminals: 3 },
    version: 5
  }),
  sessions_cut_off: () => window.__cutOff?.splice(0) ?? [],
  accounts_status: () =>
    window.__signIns
      ? { signedIn: window.__signIns.length === 0, method: null }
      : window.__accounts
        ? { signedIn: true, method: null }
        : null,
  accounts_sign_in: async () => {
    await new Promise((r) => setTimeout(r, 1000))
    return window.__signIns?.shift() ?? false
  },
  accounts_sign_in_stop: () => null
}

/** What a message gets back. */
export function turn(): AgentEvent[] {
  const events = window.__reply ?? reply
  delete window.__reply
  return events
}
