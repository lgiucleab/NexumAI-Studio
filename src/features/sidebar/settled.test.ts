/** Tests for the card state slot and the Settled rule. */
import { expect, test } from 'vitest'
import type { Session } from '../../lib/api'
import { cardState, formatAge, isSettled } from './settled'

const H = 3_600_000
const now = 1_000 * H
const base: Session = {
  id: 's',
  projectId: 'p',
  accountId: 'a',
  client: 'claude',
  title: 't',
  model: null,
  mode: 'chat',
  worktreePath: null,
  branch: null,
  cliSessionId: null,
  status: 'idle',
  createdAt: 1,
  effort: null,
  permissionMode: null,
  originDevice: null,
  handedTo: null,
  lastActivityAt: null,
  parentSessionId: null,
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
const needs = { kind: 'needs', tool: 'Edit', asks: false } as const

test('a question wins over working', () => {
  expect(cardState({ ...base, status: 'running' }, needs, null, false, now)).toBe('permission')
  expect(cardState({ ...base, status: 'running' }, null, null, false, now)).toBe('working')
})

test('a finished or failed turn is marked for a day, then the chat is idle', () => {
  expect(cardState(base, null, now - H, false, now)).toBe('done')
  expect(cardState(base, null, now - H, true, now)).toBe('failed')
  expect(cardState(base, null, now - 25 * H, true, now)).toBe('idle')
  // Never ran.
  expect(cardState(base, null, null, false, now)).toBe('idle')
})

test('isSettled', () => {
  const at = (h: number) => ({ ...base, lastActivityAt: now - h * H })
  expect(isSettled(at(25), false, now)).toBe(true)
  expect(isSettled(at(23), false, now)).toBe(false)
  expect(isSettled({ ...at(25), status: 'running' }, false, now)).toBe(false)
  expect(isSettled(at(25), true, now)).toBe(false)
  // No messages: falls back to createdAt.
  expect(isSettled({ ...base, createdAt: now - 30 * H }, false, now)).toBe(true)
})

test('formatAge', () => {
  expect([0, 5 * 60_000, 3 * H, 50 * H].map(formatAge)).toEqual([
    { unit: 'now', n: 0 },
    { unit: 'm', n: 5 },
    { unit: 'h', n: 3 },
    { unit: 'd', n: 2 }
  ])
})
