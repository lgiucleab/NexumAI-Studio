/** Tests for the limits screen's arithmetic: forecasts, stale windows, totals and the euro rate. */
import { expect, test } from 'vitest'
import type { UsageSnapshot } from '../../lib/api'
import {
  accountUsed,
  euroRate,
  fromNow,
  parseRate,
  RATE_KEY,
  resetDay,
  sinceFor,
  windowState
} from './math'

const H = 3_600_000
const NOW = Date.parse('2026-12-08T12:00:00Z')
const iso = (ms: number) => new Date(ms).toISOString()

/** A reading at `ts` with a five-hour percent and reset time. */
const snap = (ts: number, pct: number, resetsAt: number): UsageSnapshot => ({
  ts,
  status: null,
  costUsd: null,
  usage: {
    five_hour_pct: pct,
    five_hour_resets_at: iso(resetsAt),
    seven_day_pct: null,
    seven_day_resets_at: null
  }
})

test('rising readings forecast when the limit runs out', () => {
  const reset = NOW + 3 * H
  // 20% per hour: 60% now, so 100% in two hours, before the reset.
  const s = windowState([snap(NOW - 2 * H, 20, reset), snap(NOW, 60, reset)], 'five_hour', NOW)
  expect(s.pct).toBe(60)
  expect(s.stale).toBe(false)
  expect(s.runsOutAt).toBe(NOW + 2 * H)
})

test('a projected run-out already past says it may be used up, not a time', () => {
  const reset = NOW + 2 * H
  // 80% an hour from 20% half an hour later: 100% an hour and a half ago.
  const s = windowState(
    [snap(NOW - 2.5 * H, 20, reset), snap(NOW - 2 * H, 60, reset)],
    'five_hour',
    NOW
  )
  expect(s.likelyOut).toBe(true)
  expect(s.runsOutAt).toBeNull()
})

test('a projection past the reset says nothing', () => {
  const reset = NOW + H
  const s = windowState([snap(NOW - 2 * H, 20, reset), snap(NOW, 30, reset)], 'five_hour', NOW)
  expect(s.runsOutAt).toBeNull()
  expect(s.likelyOut).toBe(false)
})

test('a window that has reset counts as empty and has no forecast', () => {
  const reset = NOW - 10 * 60_000
  const s = windowState([snap(NOW - 3 * H, 50, reset), snap(NOW - H, 90, reset)], 'five_hour', NOW)
  expect(s.pct).toBe(90)
  expect(s.stale).toBe(true)
  expect(s.used).toBe(0)
  expect(s.runsOutAt).toBeNull()
})

test('readings before a drop are ignored, so the pace is never negative', () => {
  const reset = NOW + 4 * H
  const s = windowState(
    [snap(NOW - 0.9 * H, 80, reset), snap(NOW - 0.5 * H, 5, reset), snap(NOW, 15, reset)],
    'five_hour',
    NOW
  )
  // 20% per hour from 15%: 100% in 4.25 h, after the reset.
  expect(s.runsOutAt).toBeNull()
  expect(s.likelyOut).toBe(false)
})

test('one reading gives a percent but no forecast; none gives nothing', () => {
  const one = windowState([snap(NOW, 40, NOW + H)], 'five_hour', NOW)
  expect(one.pct).toBe(40)
  expect(one.runsOutAt).toBeNull()
  const none = windowState([], 'five_hour', NOW)
  expect(none.pct).toBeNull()
  expect(none.used).toBeNull()
})

test('readings from before this window started are not used', () => {
  const reset = NOW + H
  // The first reading is six hours old: a previous five-hour window.
  const s = windowState([snap(NOW - 6 * H, 10, NOW - H), snap(NOW, 50, reset)], 'five_hour', NOW)
  expect(s.runsOutAt).toBeNull()
})

test('a window at 100% is out now, until it resets', () => {
  const reset = NOW + 2 * H
  expect(windowState([snap(NOW - H, 100, reset)], 'five_hour', NOW).out).toBe(true)
  expect(windowState([snap(NOW - H, 99, reset)], 'five_hour', NOW).out).toBe(false)
  expect(windowState([snap(NOW - 3 * H, 100, NOW - H)], 'five_hour', NOW).out).toBe(false)
})

test('an account has as much room as its fullest window leaves', () => {
  expect(accountUsed([20, 100])).toBe(100)
  expect(accountUsed([null, 30])).toBe(30)
  expect(accountUsed([null, null])).toBeNull()
})

test('times are said in words, never "in 0 minutes"', () => {
  expect(fromNow(59 * 60_000, 'en')).toBe('in 59 minutes')
  expect(fromNow(3 * H, 'en')).toBe('in 3 hours')
  expect(fromNow(-3 * H, 'en')).toBe('3 hours ago')
  expect(fromNow(1000, 'en')).toBe('in 1 minute')
  expect(resetDay(Date.parse('2026-12-14T12:00:00Z'), 100 * H, 'en')).toBe('Monday')
  expect(resetDay(Date.parse('2026-12-28T12:00:00Z'), 480 * H, 'en')).toBe('Dec 28')
})

test('without a good rate, the usual one is used', () => {
  localStorage.setItem(RATE_KEY, '1,5')
  expect(euroRate()).toBe(1.5)
  localStorage.setItem(RATE_KEY, 'x')
  expect(euroRate()).toBe(0.92)
})

test('a rate must be a positive number', () => {
  expect(parseRate('0.92')).toBe(0.92)
  expect(parseRate('0,92')).toBe(0.92)
  expect(parseRate('')).toBeNull()
  expect(parseRate('abc')).toBeNull()
  expect(parseRate('-1')).toBeNull()
})

test('periods start at local midnight, or 7 and 30 days back', () => {
  const midnight = new Date(NOW)
  midnight.setHours(0, 0, 0, 0)
  expect(sinceFor('today', NOW)).toBe(midnight.getTime())
  expect(sinceFor('week', NOW)).toBe(NOW - 7 * 24 * H)
  expect(sinceFor('month', NOW)).toBe(NOW - 30 * 24 * H)
})
