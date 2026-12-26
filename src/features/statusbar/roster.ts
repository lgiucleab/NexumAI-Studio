/**
 * The usage roster's rules (Orca's `status-bar-usage-sections` and
 * `status-bar-usage-collapse`): one row per CLI that has an account, read
 * from the account the composer would use, worst first; chips fold into "+N"
 * calm-first when the bar is narrow; reset countdowns in Orca's format.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { Account, ClientKind, Session, UsageSnapshot } from '../../lib/api'
import { wantsLive } from './live'
import { LIVE_CLIENTS, type UsageClient } from './prefs'

/** Orca's warning line: from 80% used a chip is "urgent" and folds last. */
export const USAGE_WARNING = 80
/** Orca's urgent line: red from 90%. */
export const USAGE_URGENT = 90

/** CLI order when readings tie (the right-click menu's order). */
const CLIENTS: UsageClient[] = [...LIVE_CLIENTS, 'open_code']
/** Those that only their provider's page tells about: no row while live usage is off. */
const LIVE_ONLY: ClientKind[] = ['cursor', 'copilot', 'grok', 'kimi']

/** The parts of the app state the roster reads. */
type RosterState = {
  accounts: Account[]
  draft: { accountId: string | null }
  sessions: Record<string, Session[]>
}

/** One CLI's row: its account, latest reading and headline percent used. */
export type RosterRow = {
  client: UsageClient
  account: Account
  usage: UsageSnapshot | null
  pct: number | null
}

/**
 * The account a CLI's chip reads, as Orca's "active account": the composer's
 * pick when it is this CLI's, else the account of this CLI's newest chat,
 * else its first account.
 */
export function chipAccount(s: RosterState, client: ClientKind): Account | undefined {
  const mine = s.accounts.filter((a) => a.client === client)
  const picked = mine.find((a) => a.id === s.draft.accountId)
  if (picked) {
    return picked
  }
  const newest = Object.values(s.sessions)
    .flat()
    .filter((x) => mine.some((a) => a.id === x.accountId))
    .sort((a, b) => b.createdAt - a.createdAt)[0]
  return mine.find((a) => a.id === newest?.accountId) ?? mine[0]
}

/** The most used window of a reading, or null without one. */
export function headline(u: UsageSnapshot | null | undefined): number | null {
  const pcts = [u?.usage.five_hour_pct, u?.usage.seven_day_pct, u?.usage.long?.pct].filter(
    (p): p is number => p != null
  )
  return pcts.length ? Math.max(...pcts) : null
}

/** The roster: CLIs with an account, worst first; no reading last. */
export function rosterRows(
  s: RosterState & { usage: Record<string, UsageSnapshot | null> },
  live: Parameters<typeof wantsLive>[1] = { on: false, off: [] }
) {
  return CLIENTS.flatMap((client): RosterRow[] => {
    const account = chipAccount(s, client)
    if (!account) {
      return []
    }
    const usage = s.usage[account.id] ?? null
    if (LIVE_ONLY.includes(client) && !wantsLive(client, live)) {
      return []
    }
    return [{ client, account, usage, pct: headline(usage) }]
  }).sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1))
}

/**
 * Keeps `fit` chips: calm ones (under 80%) leave from the end first, then
 * urgent ones, so the tightest limits stay in view. Order is kept.
 */
export function foldChips<T extends { pct: number | null }>(rows: readonly T[], fit: number) {
  const drop = new Set<T>()
  const calm = rows.filter((r) => (r.pct ?? -1) < USAGE_WARNING).toReversed()
  const urgent = rows.filter((r) => (r.pct ?? -1) >= USAGE_WARNING).toReversed()
  for (const r of [...calm, ...urgent]) {
    if (rows.length - drop.size <= Math.max(fit, 0)) {
      break
    }
    drop.add(r)
  }
  return { shown: rows.filter((r) => !drop.has(r)), hidden: rows.filter((r) => drop.has(r)) }
}

/** A countdown as an i18n key under `statusBar.reset` and its values. */
export function resetParts(ms: number): { key: string; v: Record<string, number> } {
  if (ms <= 0) {
    return { key: 'now', v: {} }
  }
  const mins = Math.max(1, Math.round(ms / 60_000))
  if (mins < 60) {
    return { key: 'm', v: { m: mins } }
  }
  const h = Math.floor(mins / 60)
  if (h < 24) {
    const m = mins % 60
    return m ? { key: 'hm', v: { h, m } } : { key: 'h', v: { h } }
  }
  const d = Math.floor(h / 24)
  return h % 24 ? { key: 'dh', v: { d, h: h % 24 } } : { key: 'd', v: { d } }
}
