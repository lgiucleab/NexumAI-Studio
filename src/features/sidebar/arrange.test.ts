/** Tests for the sidebar's chat layout. */
import { expect, test } from 'vitest'
import type { Session } from '../../lib/api'
import { arrange, hold, latest } from './arrange'

/** A chat with just the fields the layout reads. */
const chat = (id: string, extra: Partial<Session> = {}) => ({ id, title: id, ...extra }) as Session
const ids = (rows: { session: Session; depth: number }[]) =>
  rows.map((r) => `${r.session.id}@${r.depth}`)
const never = () => false

test('pinned chats come first, nested chats sit under their parent', () => {
  const a = arrange(
    [
      chat('a'),
      chat('b', { pinned: true }),
      chat('c', { nestParentId: 'a' }),
      chat('d', { nestParentId: 'c' })
    ],
    [],
    false,
    never
  )
  expect(ids(a.rows)).toEqual(['b@0', 'a@0', 'c@1', 'd@2'])
})

test('sections group their chats; an unknown section counts as none', () => {
  const sec = { id: 's1', projectId: 'p', name: 'Bugs', position: 0, createdAt: 0 }
  const a = arrange(
    [chat('a', { sectionId: 's1' }), chat('b', { sectionId: 'gone' })],
    [sec],
    false,
    never
  )
  expect(ids(a.rows)).toEqual(['b@0'])
  expect(ids(a.groups[0].rows)).toEqual(['a@0'])
})

test('archived chats leave the list for their fold; pinned and unread never settle', () => {
  const a = arrange(
    [
      chat('a', { archivedAt: 1 }),
      chat('b'),
      chat('c', { pinned: true }),
      chat('d', { unread: true })
    ],
    [],
    false,
    () => true
  )
  expect(ids(a.archived)).toEqual(['a@0'])
  expect(ids(a.settled)).toEqual(['b@0'])
  expect(ids(a.rows)).toEqual(['c@0', 'd@0'])
})

test('a nesting loop from two devices shows each chat once', () => {
  const a = arrange(
    [chat('a', { nestParentId: 'b' }), chat('b', { nestParentId: 'a' }), chat('c')],
    [],
    false,
    never
  )
  expect(ids(a.rows)).toEqual(['a@0', 'b@1', 'c@0'])
})

test('a search lists every match flat, archived ones too', () => {
  const a = arrange(
    [chat('a', { archivedAt: 1 }), chat('b', { nestParentId: 'a' })],
    [],
    true,
    never
  )
  expect(ids(a.rows)).toEqual(['a@0', 'b@0'])
})

test('a folded parent hides its children but still counts them', () => {
  const list = [
    chat('a'),
    chat('b', { nestParentId: 'a' }),
    chat('c', { nestParentId: 'b' }),
    chat('d')
  ]
  const open = arrange(list, [], false, never)
  expect(open.rows.map((r) => r.kids)).toEqual([2, 1, 0, 0])
  const a = arrange(list, [], false, never, ['a'])
  expect(ids(a.rows)).toEqual(['a@0', 'd@0'])
  expect(a.rows[0].kids).toBe(2)
})

test('a snoozed chat leaves the list for its fold, and is found by a search', () => {
  const list = [chat('a', { snoozedUntil: 5 }), chat('b')]
  const at = (now: number, searching = false) =>
    arrange(list, [], searching, never, [], (s) => (s.snoozedUntil ?? 0) > now)
  expect(ids(at(1).snoozed)).toEqual(['a@0'])
  expect(ids(at(1).rows)).toEqual(['b@0'])
  expect(ids(at(5).rows)).toEqual(['a@0', 'b@0'])
  expect(ids(at(1, true).rows)).toEqual(['a@0', 'b@0'])
})

/** `latest` with chats asking, working, settled or snoozed by the first letters of their id. */
const byLatest = (list: Session[]) =>
  latest(list, {
    asks: (s) => s.id.startsWith('ask'),
    works: (s) => s.id.startsWith('ask') || s.id.startsWith('run'),
    folds: (s) => s.id.startsWith('old'),
    snoozed: (s) => s.id.startsWith('zzz')
  })

test('latest first: what asks, then pinned, then by last activity; the rest in folds', () => {
  const at = (id: string, lastActivityAt: number, extra: Partial<Session> = {}) =>
    chat(id, { lastActivityAt, ...extra })
  const a = byLatest([
    at('b', 2, { projectId: 'p1' }),
    at('run', 9),
    at('c', 5, { projectId: 'p2' }),
    at('pin', 1, { pinned: true }),
    at('ask', 1),
    at('old', 0),
    at('old-unread', 0, { unread: true }),
    at('zzz', 8),
    at('gone', 7, { archivedAt: 1 })
  ])
  expect(ids(a.rows)).toEqual(['ask@0', 'pin@0', 'c@0', 'b@0', 'old-unread@0'])
  expect(ids(a.working)).toEqual(['run@0'])
  expect(ids(a.settled)).toEqual(['old@0'])
  expect(ids(a.snoozed)).toEqual(['zzz@0'])
})

test('held rows stay where they are, but one put away goes and a new one comes last', () => {
  const before = byLatest([chat('a'), chat('b'), chat('c'), chat('run')])
  const next = {
    ...byLatest([chat('new'), chat('c'), chat('a'), chat('zzz')]),
    rows: byLatest([chat('new'), chat('run', { title: 'x' }), chat('c'), chat('a')]).rows.concat(
      byLatest([chat('run', { title: 'x' })]).working
    )
  }
  const held = hold(before, next)
  expect(ids(held.rows)).toEqual(['a@0', 'c@0', 'new@0'])
  expect(ids(held.working)).toEqual(['run@0'])
  // The chat itself is the new one.
  expect(held.working[0].session.title).toBe('x')
})
