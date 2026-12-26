/** Tests for Activity's thread model: one thread per chat, its status, unread, to-do and order. */
import { beforeEach, expect, test, vi } from 'vitest'
import type { Session } from '../../lib/api'

vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false, attach() {}, detach() {} }
}))
const { useApp, initialState } = await import('../../stores/app')
const { activityThreads, inboxEntries, agentGroups, attention, sortInbox } =
  await import('./threads')

const at = (n: number) => 1_000_000 + n
const chat = (id: string, extra: Partial<Session> = {}) =>
  ({
    id,
    projectId: 'p1',
    accountId: 'a1',
    client: 'claude',
    title: id,
    status: 'stopped',
    unread: false,
    archivedAt: null,
    snoozedUntil: null,
    parentSessionId: null,
    lastActivityAt: at(1),
    activityClearedAt: null,
    base: null,
    link: null,
    repos: [],
    outside: false,
    createdAt: at(0),
    branch: null,
    worktreePath: null,
    ...extra
  }) as Session
const reply = (text: string, time: number) => [
  { at: time - 1, event: { type: 'text_delta', text } },
  { at: time, event: { type: 'turn_end', is_error: false } }
]
const asking = (time: number) => [
  { at: time, event: { type: 'permission_request', id: 'q', tool: 'Bash', input: {} } }
]
const state = (sessions: Session[], events: Record<string, unknown[]> = {}) =>
  ({
    ...useApp.getState(),
    projects: [{ id: 'p1', name: 'demo', path: '/demo' }],
    sessions: { p1: sessions },
    events
  }) as never

beforeEach(() => useApp.setState({ ...initialState }))

test('a chat is waiting, working, failed, done or idle', () => {
  const threads = activityThreads(
    state(
      [
        chat('ask', { status: 'running' }),
        chat('run', { status: 'running' }),
        chat('err', { status: 'error' }),
        chat('ok'),
        chat('new', { lastActivityAt: null })
      ],
      { ask: asking(at(5)), ok: reply('All done.\nMore.', at(3)) }
    )
  )
  const by = Object.fromEntries(threads.map((t) => [t.id, t]))
  expect(by.ask.status).toBe('permission')
  expect(by.ask.todo).toBe(true)
  expect(by.run.status).toBe('working')
  expect(by.err.status).toBe('failed')
  expect(by.ok.status).toBe('done')
  expect(by.ok.preview).toBe('All done.\nMore.')
  expect(by.ok.at).toBe(at(3))
  expect(by.new).toBeUndefined()
})

test('archived chats and cleared turns are left out; side chats only on request', () => {
  const sessions = [
    chat('arch', { archivedAt: at(2) }),
    chat('cleared', { activityClearedAt: at(1) }),
    chat('side', { parentSessionId: 'x' })
  ]
  expect(activityThreads(state(sessions)).map((t) => t.id)).toEqual([])
  expect(activityThreads(state(sessions), { sideChats: true }).map((t) => t.id)).toEqual(['side'])
})

test('the preview is cut at 320 characters', () => {
  const long = 'x'.repeat(400)
  const [t] = activityThreads(state([chat('a')], { a: reply(long, at(2)) }))
  expect(t.preview).toHaveLength(321)
  expect(t.preview?.endsWith('…')).toBe(true)
})

test('the inbox lists asks and finished turns; unread and to-do first, newest first', () => {
  const threads = activityThreads(
    state(
      [
        chat('old-unread', { unread: true, lastActivityAt: at(1) }),
        chat('new-read', { lastActivityAt: at(9) }),
        chat('ask', { status: 'running', lastActivityAt: at(2) }),
        chat('run', { status: 'running', lastActivityAt: at(8) })
      ],
      { ask: asking(at(2)) }
    )
  )
  const inbox = sortInbox(inboxEntries(threads))
  expect(inbox.map((t) => t.id)).toEqual(['ask', 'old-unread', 'new-read'])
})

test('Agents list groups by status: needs you, failed, working, done', () => {
  const threads = activityThreads(
    state(
      [
        chat('ok'),
        chat('run', { status: 'running' }),
        chat('err', { status: 'error' }),
        chat('ask', { status: 'running' })
      ],
      { ask: asking(at(5)) }
    )
  )
  expect(agentGroups(threads, 'status').map((g) => [g.key, g.threads.map((t) => t.id)])).toEqual([
    ['permission', ['ask']],
    ['failed', ['err']],
    ['working', ['run']],
    ['done', ['ok']]
  ])
  expect(agentGroups(threads, 'none')).toHaveLength(1)
})

test('attention: asks first, then working; a dot only for asks, unread failures and unread replies', () => {
  const s = (sessions: Session[], events = {}) =>
    attention(activityThreads(state(sessions, events)))
  expect(s([])).toEqual({ needs: 0, working: 0, dot: false })
  expect(s([chat('run', { status: 'running' })])).toEqual({ needs: 0, working: 1, dot: false })
  expect(s([chat('ok', { unread: true })]).dot).toBe(true)
  expect(s([chat('ask', { status: 'running' })], { ask: asking(at(1)) })).toEqual({
    needs: 1,
    working: 0,
    dot: true
  })
})
