/**
 * The Usage page's arithmetic, kept pure so it can be tested without a UI:
 * the state of a 5-hour or weekly window (percent, staleness, forecast), times
 * in words, the euro rate, and where each period starts.
 */
import type { UsageSnapshot } from '../../lib/api'

/** Which limit window. */
export type WindowKey = 'five_hour' | 'seven_day'
/** The cost period the screen totals. */
export type Period = 'today' | 'week' | 'month'

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** How long each window lasts, to know when the current one started. */
const LENGTH: Record<WindowKey, number> = { five_hour: 5 * HOUR, seven_day: 7 * DAY }

/** What the screen shows for one window of one account. */
export type WindowState = {
  /** The last reported percent used, or null with no reading. */
  pct: number | null
  /** The percent to count now: 0 once the window has reset, null when unknown. */
  used: number | null
  /** When the window resets (ms), if known. */
  resetsAt: number | null
  /** The window reset after the last reading: `pct` is out of date. */
  stale: boolean
  /** When the limit runs out at the current pace, if before the reset. */
  runsOutAt: number | null
  /** At the last pace it would already have run out by now (no newer reading says). */
  likelyOut: boolean
  /** The last reading says 100% and the window hasn't reset: used up now. */
  out: boolean
}

/**
 * The state of `key` from an account's readings (oldest first) at `now`.
 * The forecast uses this window's readings after the last drop in percent
 * (a drop means an earlier window or a reset), and needs at least two.
 */
export function windowState(snaps: UsageSnapshot[], key: WindowKey, now: number): WindowState {
  const points = snaps.flatMap((s) => {
    const pct = s.usage[`${key}_pct`]
    const at = s.usage[`${key}_resets_at`]
    return pct == null ? [] : [{ ts: s.ts, pct, resetsAt: at ? Date.parse(at) : null }]
  })
  const last = points.at(-1)
  const none = { runsOutAt: null, likelyOut: false }
  if (!last) {
    return { pct: null, used: null, resetsAt: null, stale: false, out: false, ...none }
  }
  const stale = last.resetsAt != null && last.resetsAt <= now
  const out = !stale && last.pct >= 100
  const base = { pct: last.pct, used: stale ? 0 : last.pct, resetsAt: last.resetsAt, stale, out }
  if (stale || out || last.resetsAt == null) {
    return { ...base, ...none }
  }

  const start = last.resetsAt - LENGTH[key]
  const inWindow = points.filter((p) => p.ts >= start)
  // Keep only the run since the last drop.
  let from = 0
  for (let i = 1; i < inWindow.length; i++) {
    if (inWindow[i].pct < inWindow[i - 1].pct) {
      from = i
    }
  }
  const run = inWindow.slice(from)
  const first = run[0]
  if (run.length < 2 || last.ts <= first.ts) {
    return { ...base, ...none }
  }
  const pace = (last.pct - first.pct) / (last.ts - first.ts)
  const runsOut = pace > 0 ? last.ts + (100 - last.pct) / pace : Infinity
  // Projected from the last reading, so the moment may already be behind us.
  if (runsOut <= now) {
    return { ...base, ...none, likelyOut: true }
  }
  return runsOut < last.resetsAt
    ? { ...base, ...none, runsOutAt: Math.round(runsOut) }
    : { ...base, ...none }
}

/** The bar colour for a percent: grey, caution from 60, red from 90. */
export function barColor(used: number): string {
  if (used >= 90) {
    return 'bg-red'
  }
  if (used >= 60) {
    return 'bg-caution'
  }
  return 'bg-muted-foreground'
}

/** An account's percent used for room: its fullest known window (a used-up
 * weekly limit blocks it even when the 5-hour window is empty). */
export function accountUsed(used: (number | null)[]): number | null {
  const known = used.filter((u) => u != null)
  return known.length ? Math.max(...known) : null
}

/** Where the € per $ rate is kept on this device, and its default. */
export const RATE_KEY = 'nexum.eurPerUsd'
export const DEFAULT_RATE = '0.92'

/** A € per $ rate typed by the user (a comma also works as the decimal mark). */
export function parseRate(text: string): number | null {
  const n = Number(text.trim().replace(',', '.'))
  return text.trim() !== '' && Number.isFinite(n) && n > 0 ? n : null
}

/** The rate this device uses. */
export const euroRate = (): number =>
  parseRate(localStorage.getItem(RATE_KEY) ?? '') ?? Number(DEFAULT_RATE)

/** `ms` from now in words: "in 59 minutes", "in 3 hours", "2 days ago". */
export function fromNow(ms: number, lang: string): string {
  const words = new Intl.RelativeTimeFormat(lang)
  const size = Math.abs(ms)
  const [unit, length] =
    size < 90 * 60_000
      ? (['minute', 60_000] as const)
      : size < 2 * DAY
        ? (['hour', HOUR] as const)
        : (['day', DAY] as const)
  // Never "in 0 minutes".
  return words.format(Math.sign(ms) * Math.max(1, Math.round(size / length)) || 1, unit)
}

/** The day a limit starts again: "Monday", or "5 Jan" when it is more than a week away. */
export const resetDay = (at: number, until: number, lang: string): string =>
  new Intl.DateTimeFormat(
    lang,
    until < 6 * DAY ? { weekday: 'long' } : { day: 'numeric', month: 'short' }
  ).format(at)

/** When `period` starts: local midnight today, or 7 or 30 days back. */
export function sinceFor(period: Period, now: number): number {
  if (period === 'today') {
    const d = new Date(now)
    d.setHours(0, 0, 0, 0)
    return d.getTime()
  }
  return now - (period === 'week' ? 7 : 30) * DAY
}
