/**
 * Usage limits (Phase 4 §6.2.4–5): a chat whose turn ended at one moves to another account of the
 * same CLI, or waits and goes on by itself once the limit resets. The waits are kept on this
 * device, so they survive a restart. Only while the app is open.
 * Behaviour ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { create } from 'zustand'
import { accountUsed, windowState } from '../features/limits/math'
import i18n from '../i18n'
import * as api from '../lib/api'
import type { Account, AgentEvent, ApiError, ClientKind, UsageSnapshot } from '../lib/api'
import { useChatPrefs } from '../lib/chat-prefs'
import { usePolicy } from '../lib/policy'
import { toastError } from '../lib/toast'
import { findSession, useApp } from './app'

type LimitEvent = Extract<AgentEvent, { type: 'limit' }>

/** A chat stopped at a limit. */
export type Wait = {
  /** When it can go on (Unix ms); null = nobody knows. */
  resetsAt: number | null
  /** It goes on by itself then. */
  auto: boolean
}

type Limits = {
  waits: Record<string, Wait>
  /** The chats being moved to another account. */
  switching: Record<string, boolean>
  /** Until when each account's limit is used up, as far as this run of the app saw. */
  usedUp: Record<string, number>
  /** A chat's turn is ending at a limit. */
  hit(sessionId: string, event: LimitEvent): void
  /** The turn has ended: moves the chat to another account when one is free. */
  stopped(sessionId: string): Promise<void>
  /** A message was sent: nothing waits any more. */
  wentOn(sessionId: string): void
  /** Turns going on by itself on or off for one waiting chat. */
  setAuto(sessionId: string, auto: boolean): void
  /** Goes on with a waiting chat, on another account if its own is still used up. */
  goOn(sessionId: string): Promise<void>
  /** Goes on with what is due, and moves terminals that stopped at a limit. */
  tick(now: number): Promise<void>
}

/** The CLIs whose accounts can take over from each other: both keep a conversation in a file. */
export const SWITCHES: ClientKind[] = ['claude', 'codex']

const KEY = 'nexum.limitWaits'
const HOUR = 3_600_000
/** After the reset, before going on: the CLIs round the time they give. */
const MARGIN = 60_000
/** A reset longer ago than this waits for a click. */
export const STALE = 24 * HOUR

/** The waits kept from the last run. */
function saved(): Record<string, Wait> {
  try {
    const all = Object.entries(JSON.parse(localStorage.getItem(KEY) ?? '{}') as object)
    return Object.fromEntries(
      all.filter(
        ([, w]) =>
          (w?.resetsAt === null || typeof w?.resetsAt === 'number') && typeof w?.auto === 'boolean'
      )
    )
  } catch {
    return {}
  }
}

/** How much of an account's limit is left, in percent; null when there is no reading. */
export function percentLeft(snapshot: UsageSnapshot | null | undefined, now: number) {
  const readings = snapshot ? [snapshot] : []
  const used = accountUsed([
    windowState(readings, 'five_hour', now).used,
    windowState(readings, 'seven_day', now).used
  ])
  return used === null ? null : Math.max(0, 100 - used)
}

/** Whether this CLI's chats move to another account: the user's choice, unless a policy forbids it. */
const moves = (client: ClientKind) =>
  SWITCHES.includes(client) &&
  useChatPrefs.getState().switches.includes(client) &&
  !usePolicy.getState().denied.includes('autoAccountSwitch')

/** The account a chat of `account` moves to: the signed-in one with the most limit left. */
export function nextAccount(
  account: Account,
  now: number
): { to: Account; left: number | null } | null {
  const { accounts, status, usage } = useApp.getState()
  const { usedUp } = useLimits.getState()
  if (!moves(account.client)) {
    return null
  }
  const free = others(accounts, account)
    .filter((a) => {
      const s = status[a.id]
      return s && s !== 'unknown' && s.signedIn && (usedUp[a.id] ?? 0) <= now
    })
    .map((to) => ({ to, left: percentLeft(usage[to.id], now) }))
    .filter((c) => c.left === null || c.left > 0)
    // One without a reading may be full or empty: last.
    .sort((a, b) => (b.left ?? -1) - (a.left ?? -1))
  return free[0] ?? null
}

/** Why no other account takes over from `account`; null when one does, or there is no other. */
export function whyNone(account: Account, now: number): 'signedOut' | 'usedUp' | null {
  const { accounts, status } = useApp.getState()
  const rest = others(accounts, account)
  if (!moves(account.client) || rest.length === 0 || nextAccount(account, now)) {
    return null
  }
  const known = rest.map((a) => status[a.id]).filter((s) => s && s !== 'unknown')
  if (known.some((s) => s.signedIn)) {
    return 'usedUp'
  }
  return known.length === rest.length ? 'signedOut' : null
}

/** When an account whose reading says it is full is free again; 0 when it isn't full. */
function freeAt(snapshot: UsageSnapshot | null | undefined, now: number): number {
  const readings = snapshot ? [snapshot] : []
  const full = (['five_hour', 'seven_day'] as const)
    .map((key) => windowState(readings, key, now))
    .filter((w) => w.out)
  // Both full: free with the later one.
  return Math.max(0, ...full.map((w) => w.resetsAt ?? 0))
}

/** The other accounts of the same CLI that may take over. */
function others(accounts: Account[], account: Account): Account[] {
  const { notUsed } = useChatPrefs.getState()
  return accounts.filter(
    (a) => a.client === account.client && a.id !== account.id && !notUsed.includes(a.id)
  )
}

export const useLimits = create<Limits>()((set, get) => {
  /** The chat and its account, when both are known here. */
  function chat(sessionId: string) {
    const app = useApp.getState()
    const session = findSession(app, sessionId)
    const account = app.accounts.find((a) => a.id === session?.accountId)
    return session && account ? { session, account } : null
  }
  /** Changes the waits and keeps them. */
  function keep(waits: Record<string, Wait>) {
    set({ waits })
    localStorage.setItem(KEY, JSON.stringify(waits))
  }
  /** The waits without one chat's. */
  function without(sessionId: string) {
    const { [sessionId]: _, ...rest } = get().waits
    return rest
  }
  /** Marks a chat's account as used up; the reset the chat has to wait for. */
  function used(account: Account, event: LimitEvent): number | null {
    const now = Date.now()
    const own = event.resets_at ? Date.parse(event.resets_at) : null
    // Unknown: an hour, so chats are not sent back and forth.
    const usedUp = { ...get().usedUp, [account.id]: own ?? now + HOUR }
    set({ usedUp })
    if (!moves(account.client)) {
      return own
    }
    // Another account may be free sooner.
    const { accounts, usage } = useApp.getState()
    const resets = others(accounts, account).map((a) =>
      Math.max(usedUp[a.id] ?? 0, freeAt(usage[a.id], now))
    )
    const known = [own ?? 0, ...resets].filter((t) => t > now)
    return known.length > 0 ? Math.min(...known) : null
  }
  /** Moves a chat to `next`, shown meanwhile; false (with a message) when it could not. */
  async function move(
    sessionId: string,
    next: NonNullable<ReturnType<typeof nextAccount>>
  ): Promise<boolean> {
    if (get().switching[sessionId]) {
      return false
    }
    set((s) => ({ switching: { ...s.switching, [sessionId]: true } }))
    try {
      await api.sessionsSwitchAccount(sessionId, next.to.id, next.left)
      await useApp.getState().refreshSession(sessionId)
      return true
    } catch (e) {
      toastError(e as ApiError)
      return false
    } finally {
      set((s) => {
        const { [sessionId]: _, ...switching } = s.switching
        return { switching }
      })
    }
  }
  /** Asks the agent to go on. When even that fails, the user decides. */
  async function ask(sessionId: string) {
    if (
      !(await useApp.getState().send({ sessionId }, i18n.t('limit.prompt'))) &&
      get().waits[sessionId]
    ) {
      get().setAuto(sessionId, false)
    }
  }
  /** From when a limit in a terminal's conversation counts, by chat. */
  const seen = new Map<string, number>()

  return {
    waits: saved(),
    switching: {},
    usedUp: {},

    hit(sessionId, event) {
      const at = chat(sessionId)
      if (at) {
        const resetsAt = used(at.account, event)
        const auto = useChatPrefs.getState().continueAfterReset
        keep({ ...get().waits, [sessionId]: { resetsAt, auto } })
      }
    },

    async stopped(sessionId) {
      const at = chat(sessionId)
      const next = get().waits[sessionId] && at && nextAccount(at.account, Date.now())
      if (next && (await move(sessionId, next))) {
        await ask(sessionId)
      }
    },

    wentOn(sessionId) {
      if (get().waits[sessionId]) {
        keep(without(sessionId))
      }
    },

    setAuto(sessionId, auto) {
      const wait = get().waits[sessionId]
      if (wait) {
        keep({ ...get().waits, [sessionId]: { ...wait, auto } })
      }
    },

    async goOn(sessionId) {
      const at = chat(sessionId)
      if (!at) {
        return
      }
      const now = Date.now()
      const next = (get().usedUp[at.account.id] ?? 0) > now ? nextAccount(at.account, now) : null
      if (!next || (await move(sessionId, next))) {
        await ask(sessionId)
      }
    },

    async tick(now) {
      const app = useApp.getState()
      for (const [id, wait] of Object.entries(get().waits)) {
        const session = findSession(app, id)
        if (!session) {
          keep(without(id))
          continue
        }
        const since = wait.resetsAt === null ? -1 : now - wait.resetsAt
        const due = wait.auto && since >= MARGIN && since < STALE
        if (due && session.status !== 'running' && !app.running[`cli:${id}`]) {
          await get().goOn(id)
        }
      }
      for (const session of Object.values(app.sessions).flat()) {
        const id = session.id
        if (!app.running[`cli:${id}`] || !SWITCHES.includes(session.client)) {
          seen.delete(id)
          continue
        }
        // From the first look on: an older limit belongs to a conversation just reopened.
        const from = seen.get(id) ?? now
        seen.set(id, from)
        const event = await api.sessionsCliLimit(id, from).catch(() => null)
        const at = chat(id)
        if (event?.type !== 'limit' || !at) {
          continue
        }
        seen.set(id, Date.now())
        used(at.account, event)
        const next = nextAccount(at.account, Date.now())
        if (next && (await move(id, next))) {
          await useApp.getState().restartAgent(id, i18n.t('limit.prompt'))
        }
      }
    }
  }
})

// Another window changed them: the main one notes a limit, any may turn a wait on or off.
window.addEventListener('storage', (e) => {
  if (e.key === KEY) {
    useLimits.setState({ waits: saved() })
  }
})
