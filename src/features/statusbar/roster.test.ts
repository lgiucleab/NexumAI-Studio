/** Tests for the usage roster's rules: which account a chip reads, order, folding, reset text. */
import { expect, test } from 'vitest'
import type { Account, Session, UsageSnapshot } from '../../lib/api'
import { chipAccount, foldChips, headline, resetParts, rosterRows } from './roster'

const acc = (id: string, client: Account['client']) => ({ id, client, name: id }) as Account
const snap = (five: number | null, week: number | null, at = '2026-12-20T13:00:00Z') =>
  ({
    ts: 0,
    status: null,
    costUsd: null,
    usage: {
      five_hour_pct: five,
      five_hour_resets_at: five == null ? null : at,
      seven_day_pct: week,
      seven_day_resets_at: null
    }
  }) as UsageSnapshot
const sess = (id: string, accountId: string, client: Account['client'], createdAt: number) =>
  ({ id, accountId, client, createdAt }) as Session

const accounts = [acc('c1', 'claude'), acc('c2', 'claude'), acc('x1', 'codex'), acc('g1', 'gemini')]

test("a chip reads the composer's account for that CLI, else the CLI's latest chat's, else its first", () => {
  const state = {
    accounts,
    draft: { accountId: 'c2' },
    sessions: { p: [sess('s1', 'x1', 'codex', 1), sess('s2', 'c1', 'claude', 5)] }
  }
  expect(chipAccount(state, 'claude')?.id).toBe('c2')
  expect(chipAccount(state, 'codex')?.id).toBe('x1')
  expect(chipAccount({ ...state, draft: { accountId: null } }, 'claude')?.id).toBe('c1')
  expect(chipAccount(state, 'gemini')?.id).toBe('g1')
  expect(chipAccount(state, 'open_code')).toBeUndefined()
})

test('the headline is the most used window', () => {
  expect(headline(snap(20, 70))).toBe(70)
  expect(headline(snap(null, null))).toBeNull()
  expect(headline(null)).toBeNull()
})

test('rows list CLIs that have accounts, worst first, those without a reading last', () => {
  const state = {
    accounts,
    draft: { accountId: null },
    sessions: {},
    usage: { c1: snap(40, 10), x1: snap(86, 5), g1: null }
  }
  expect(rosterRows(state).map((r) => [r.client, r.pct])).toEqual([
    ['codex', 86],
    ['claude', 40],
    ['gemini', null]
  ])
})

test('folding drops calm chips from the end first, then urgent ones', () => {
  const rows = [
    { client: 'claude', pct: 90 },
    { client: 'codex', pct: 30 },
    { client: 'gemini', pct: 85 },
    { client: 'open_code', pct: null }
  ] as const
  expect(foldChips(rows, 4).shown.map((r) => r.client)).toEqual([
    'claude',
    'codex',
    'gemini',
    'open_code'
  ])
  expect(foldChips(rows, 2).shown.map((r) => r.client)).toEqual(['claude', 'gemini'])
  expect(foldChips(rows, 2).hidden.map((r) => r.client)).toEqual(['codex', 'open_code'])
  expect(foldChips(rows, 1).shown.map((r) => r.client)).toEqual(['claude'])
})

test('reset text follows Orca: minutes, hours and minutes, days and hours, now', () => {
  const m = 60_000
  const h = 60 * m
  expect(resetParts(-1)).toEqual({ key: 'now', v: {} })
  expect(resetParts(45 * m)).toEqual({ key: 'm', v: { m: 45 } })
  expect(resetParts(3 * h + 12 * m)).toEqual({ key: 'hm', v: { h: 3, m: 12 } })
  expect(resetParts(3 * h)).toEqual({ key: 'h', v: { h: 3 } })
  expect(resetParts(98 * h)).toEqual({ key: 'dh', v: { d: 4, h: 2 } })
  expect(resetParts(48 * h)).toEqual({ key: 'd', v: { d: 2 } })
})

test('a month counts, and CLIs that only their provider tells about show while live usage may be on', () => {
  const month = snap(null, null)
  month.usage.long = { kind: 'month', pct: 57, resets_at: null }
  expect(headline(month)).toBe(57)
  const state = {
    accounts: [acc('u1', 'cursor'), acc('k1', 'kimi')],
    draft: { accountId: null },
    sessions: {},
    usage: { u1: month }
  }
  expect(rosterRows(state)).toEqual([])
  const rows = rosterRows(state, { on: true, off: ['kimi'] })
  expect(rows.map((r) => [r.client, r.pct])).toEqual([['cursor', 57]])
})
