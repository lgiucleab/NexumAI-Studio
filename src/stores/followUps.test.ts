/** The follow-up queue: when the next message goes out, and when it waits for the user. */
import { beforeEach, expect, test, vi } from 'vitest'
import type { FollowUp } from '../lib/api'

/** The fake backend's queue, and the ids of each send. */
let db: FollowUp[] = []
let sent: string[][] = []
let fails = false
/** The chat's state after a send, as the backend would say. */
let after: 'running' | 'idle' = 'running'
let status: 'running' | 'idle' = 'idle'
vi.mock('../lib/api', () => ({
  followUpsList: async () => db,
  followUpsAdd: async (sessionId: string, text: string) =>
    void (db = [...db, item(text, { sessionId, paused: db.some((f) => f.paused) })]),
  followUpsUpdate: async (id: string, text: string) =>
    void (db = db.map((f) => (f.id === id ? { ...f, text } : f))),
  followUpsRemove: async (id: string) => void (db = db.filter((f) => f.id !== id)),
  followUpsReorder: async (_: string, ids: string[]) =>
    void (db = ids.map((id) => db.find((f) => f.id === id)!)),
  followUpsPause: async (_: string, paused: boolean) =>
    void (db = db.map((f) => ({ ...f, paused })))
}))
let away = false
let back: (host: string) => void
vi.mock('./hosts', () => ({
  isAway: () => away,
  onConnected: (fn: typeof back) => void (back = fn)
}))
vi.mock('./app', () => ({
  hostOfTarget: () => 'box',
  findSession: () => ({ status }),
  useApp: {
    getState: () => ({
      running: {},
      sendFollowUps: async (_: string, ids: string[]) => {
        sent.push(ids)
        if (fails) {
          return false
        }
        db = db.filter((f) => !ids.includes(f.id))
        status = after
        return true
      }
    })
  }
}))

const { sendWhenBack, useFollowUps } = await import('./followUps')
const queue = () => useFollowUps.getState()
/** A waiting message named by its text. */
const item = (text: string, extra: Partial<FollowUp> = {}): FollowUp => ({
  id: text,
  sessionId: 's1',
  text,
  attachments: [],
  paused: false,
  ...extra
})
/** Lets what was started without waiting finish. */
const settle = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  db = []
  sent = []
  fails = false
  after = 'running'
  status = 'idle'
  useFollowUps.setState({ list: [], editing: null })
})

test('the first message goes out when the turn ends, one per turn', async () => {
  db = [item('a'), item('b')]
  status = 'running'
  await queue().load()
  await queue().next('s1')
  expect(sent).toEqual([])
  status = 'idle'
  await queue().next('s1')
  await settle()
  expect(sent).toEqual([['a']])
  expect(queue().list.map((f) => f.id)).toEqual(['b'])
})

test('two turn ends at once send a message only once', async () => {
  db = [item('a')]
  await queue().load()
  await Promise.all([queue().next('s1'), queue().next('s1')])
  await settle()
  expect(sent).toEqual([['a']])
})

test('a turn that ended before its send returned lets the next one go', async () => {
  after = 'idle'
  db = [item('a'), item('b')]
  await queue().load()
  await queue().next('s1')
  await settle()
  expect(sent).toEqual([['a'], ['b']])
})

test('a paused queue and an open message wait', async () => {
  db = [item('a', { paused: true })]
  await queue().load()
  await queue().next('s1')
  expect(sent).toEqual([])
  queue().edit('a')
  await queue().resume('s1')
  expect(sent).toEqual([])
  await queue().save('a', 'a2', [])
  await settle()
  expect(sent).toEqual([['a']])
})

test('a failed send pauses the queue and keeps the message', async () => {
  fails = true
  db = [item('a'), item('b')]
  await queue().load()
  await queue().next('s1')
  await settle()
  expect(sent).toEqual([['a']])
  expect(queue().list.every((f) => f.paused)).toBe(true)
})

test('a message queued just after the turn ended is sent at once', async () => {
  await queue().add('s1', 'late', [])
  await settle()
  expect(sent).toEqual([['late']])
})

test('a message for a host that is away waits until it is back', async () => {
  away = true
  sendWhenBack()
  expect(await queue().add('s1', 'a', [])).toBe(true)
  await settle()
  expect(sent).toEqual([])
  away = false
  back('other')
  await settle()
  expect(sent).toEqual([])
  back('box')
  await settle()
  expect(sent).toEqual([['a']])
})
