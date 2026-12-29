/** Chats stopped by a usage limit: which account takes over, and when a waiting chat goes on. */
import { beforeEach, expect, test, vi } from 'vitest'
import type { Account, AgentEvent, Session } from '../lib/api'

const switched: unknown[][] = []
let cliLimit: AgentEvent | null = null
let fails = false
vi.mock('../lib/api', () => ({
  sessionsSwitchAccount: async (...args: unknown[]) => {
    if (fails) {
      throw { code: 'session.busy', message: '' }
    }
    switched.push(args)
    app.sessions.p[0].accountId = args[1] as string
  },
  sessionsCliLimit: async () => cliLimit
}))
vi.mock('../lib/toast', () => ({ toastError: () => {} }))

const sent: string[] = []
const restarted: unknown[][] = []
const signedIn = { signedIn: true, method: null }
/** The parts of the app's state the store reads. */
let app: ReturnType<typeof fresh>
const fresh = () => ({
  accounts: ['a', 'b', 'c'].map((id) => ({ id, client: 'claude', name: id }) as Account),
  status: { a: signedIn, b: signedIn, c: signedIn } as Record<string, unknown>,
  usage: {} as Record<string, unknown>,
  running: {} as Record<string, string>,
  sessions: { p: [{ id: 's', accountId: 'a', client: 'claude', status: 'idle' } as Session] },
  send: async ({ sessionId }: { sessionId: string }, text: string) => {
    sent.push(text)
    limits().wentOn(sessionId)
    return true
  },
  refreshSession: async () => {},
  restartAgent: async (...args: unknown[]) => void restarted.push(args)
})
vi.mock('./app', () => ({
  findSession: (s: typeof app, id: string) => s.sessions.p.find((x) => x.id === id),
  useApp: { getState: () => app }
}))

const { nextAccount, useLimits, whyNone } = await import('./limits')
const { usePolicy } = await import('../lib/policy')
const { setChatPrefs } = await import('../lib/chat-prefs')
const limits = () => useLimits.getState()
const HOUR = 3_600_000
/** A usage reading with this much of the 5-hour limit used. */
const used = (pct: number) => ({
  ts: Date.now(),
  usage: {
    five_hour_pct: pct,
    five_hour_resets_at: new Date(Date.now() + HOUR).toISOString(),
    seven_day_pct: 10,
    seven_day_resets_at: null
  }
})
const limit = (at: number | null): Extract<AgentEvent, { type: 'limit' }> => ({
  type: 'limit',
  message: "You've hit your session limit",
  resets_at: at === null ? null : new Date(at).toISOString()
})

beforeEach(() => {
  localStorage.clear()
  app = fresh()
  switched.length = sent.length = restarted.length = 0
  cliLimit = null
  fails = false
  useLimits.setState({ waits: {}, switching: {}, usedUp: {} })
  setChatPrefs({ continueAfterReset: true, switches: ['claude', 'codex'], notUsed: [] })
})

test('the account with the most limit left takes over; full, unknown or excluded ones do not lead', () => {
  const next = () => nextAccount(app.accounts[0], Date.now())
  app.usage = { b: used(60), c: used(18) }
  expect(next()).toMatchObject({ to: { id: 'c' }, left: 82 })
  setChatPrefs({ notUsed: ['c'] })
  expect(next()?.to.id).toBe('b')
  setChatPrefs({ notUsed: [] })
  app.usage = { b: used(100) }
  expect(next()).toMatchObject({ to: { id: 'c' }, left: null })
  app.status.c = { signedIn: false, method: null }
  expect(next()).toBeNull()
  app.accounts[1].client = 'codex'
  app.usage = {}
  expect(next()).toBeNull()
  app.accounts[1].client = 'claude'
  setChatPrefs({ switches: ['codex'] })
  expect(next()).toBeNull()
})

test('a chat that hits a limit moves to the next account and goes on', async () => {
  app.usage = { b: used(60), c: used(18) }
  limits().hit('s', limit(Date.now() + HOUR))
  await limits().stopped('s')
  expect(switched).toEqual([['s', 'c', 82]])
  expect(sent).toEqual(['Continue where you left off.'])
  expect(limits().waits).toEqual({})
  // That one runs out too: not back to the first, which is still used up.
  limits().hit('s', limit(Date.now() + 2 * HOUR))
  await limits().stopped('s')
  expect(switched.at(-1)?.[1]).toBe('b')
})

test('with every account used up it waits for the first reset, then goes on once', async () => {
  const at = Date.now()
  useLimits.setState({ usedUp: { b: at + HOUR, c: at + 3 * HOUR } })
  limits().hit('s', limit(at + 2 * HOUR))
  await limits().stopped('s')
  expect(switched).toEqual([])
  expect(limits().waits.s).toEqual({ resetsAt: at + HOUR, auto: true })
  expect(JSON.parse(localStorage.getItem('nexum.limitWaits')!)).toEqual(limits().waits)
  await limits().tick(at + HOUR)
  expect(sent).toEqual([])
  vi.useFakeTimers({ now: at + HOUR + 61_000 })
  await limits().tick(Date.now())
  await limits().tick(Date.now())
  vi.useRealTimers()
  expect(switched.map((s) => s[1])).toEqual(['b'])
  expect(sent).toHaveLength(1)
})

test('it does not go on by itself when told not to, a day late, or without a time', async () => {
  const at = Date.now()
  setChatPrefs({ switches: ['codex'] })
  const wait = (resetsAt: number | null, auto: boolean) =>
    useLimits.setState({ waits: { s: { resetsAt, auto } } })
  for (const [resetsAt, auto] of [
    [at - HOUR, false],
    [at - 25 * HOUR, true],
    [null, true]
  ] as const) {
    wait(resetsAt, auto)
    await limits().tick(at)
  }
  expect(sent).toEqual([])
  wait(at - HOUR, true)
  app.sessions.p[0].status = 'running'
  await limits().tick(at)
  expect(sent).toEqual([])
  app.sessions.p[0].status = 'idle'
  await limits().tick(at)
  expect(sent).toHaveLength(1)
})

test('a failed move keeps waiting; a chat that is gone does not', async () => {
  fails = true
  limits().hit('s', limit(Date.now() + HOUR))
  await limits().stopped('s')
  expect(sent).toEqual([])
  expect(limits().waits.s.auto).toBe(true)
  expect(limits().switching).toEqual({})
  app.sessions.p = []
  await limits().tick(Date.now())
  expect(limits().waits).toEqual({})
})

test('a chat open as a terminal restarts on the next account', async () => {
  app.running = { 'cli:s': 'pty' }
  await limits().tick(Date.now())
  expect(restarted).toEqual([])
  cliLimit = limit(Date.now() + HOUR)
  await limits().tick(Date.now())
  expect(switched).toHaveLength(1)
  expect(restarted).toEqual([['s', 'Continue where you left off.']])
})

test('it waits for an account whose reading says it is free sooner', () => {
  const now = Date.now()
  app.accounts = app.accounts.slice(0, 2)
  app.usage = { b: used(100) }
  limits().hit('s', limit(now + 5 * HOUR))
  // Its 5-hour window is full for one more hour.
  expect(limits().waits.s.resetsAt! - now).toBeLessThan(2 * HOUR)
})

test('why no other account takes over', () => {
  const why = () => whyNone(app.accounts[0], Date.now())
  expect(why()).toBeNull()
  app.usage = { b: used(100), c: used(100) }
  expect(why()).toBe('usedUp')
  app.status = { a: signedIn, b: { signedIn: false }, c: { signedIn: false } }
  expect(why()).toBe('signedOut')
  // Not known yet: not said.
  app.status = { a: signedIn, b: { signedIn: false } }
  expect(why()).toBeNull()
  // With one account there is nothing to say, and nothing with the switch off.
  app.accounts = app.accounts.slice(0, 1)
  expect(why()).toBeNull()
})

test('no chat moves when the organization forbids it', () => {
  usePolicy.setState({ denied: ['autoAccountSwitch'] })
  expect(nextAccount(app.accounts[0], Date.now())).toBeNull()
  expect(whyNone(app.accounts[0], Date.now())).toBeNull()
  usePolicy.setState({ denied: [] })
  expect(nextAccount(app.accounts[0], Date.now())).not.toBeNull()
})
