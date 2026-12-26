/** Tests for the times Snooze offers. */
import { expect, test } from 'vitest'
import type { Session } from '../../lib/api'
import { isSnoozed, snoozeTimes } from './snooze'

/** The offered times at `now`, as local text. */
const at = (now: Date) =>
  Object.fromEntries(snoozeTimes(now).map((x) => [x.key, new Date(x.at).toString().slice(0, 21)]))

test('offers an hour, this evening, tomorrow and next Monday, all at local times', () => {
  // A Saturday.
  const t = at(new Date(2026, 11, 26, 10, 30))
  expect(t.hour).toBe('Sat Dec 26 2026 11:30')
  expect(t.evening).toBe('Sat Dec 26 2026 18:00')
  expect(t.tomorrow).toBe('Sun Dec 27 2026 09:00')
  expect(t.nextWeek).toBe('Mon Dec 28 2026 09:00')
})

test('late in the day there is no evening left, and a Monday means the next one', () => {
  const t = at(new Date(2026, 11, 28, 17, 30))
  expect(t.evening).toBeUndefined()
  expect(t.nextWeek).toBe('Mon Jan 04 2027 09:00')
  // Sunday: the day after.
  expect(at(new Date(2026, 11, 27, 9)).nextWeek).toBe('Mon Dec 28 2026 09:00')
})

test('a chat is snoozed until its time passes', () => {
  const s = { snoozedUntil: 100 } as Session
  expect(isSnoozed(s, 99)).toBe(true)
  expect(isSnoozed(s, 100)).toBe(false)
  expect(isSnoozed({ snoozedUntil: null } as Session, 0)).toBe(false)
})
