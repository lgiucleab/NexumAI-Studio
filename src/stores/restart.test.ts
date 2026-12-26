/** Chats cut off by a crash or the end of the app: which go on by themselves, and how. */
import { beforeEach, expect, test, vi } from 'vitest'

let cutOff: string[] = []
let back: unknown = []
/** A chat that was waiting for an answer, and its question. */
let asking = ''
const ask = { type: 'permission_request', id: 'q', tool: 'Bash', input: {} }
vi.mock('../lib/api', () => ({
  sessionsCutOff: async () => cutOff.splice(0),
  sessionsBack: async () => back,
  sessionsMessages: async (id: string) => [
    { event: id === asking ? ask : { type: 'text_delta', text: id }, createdAt: 1 }
  ]
}))
const read: string[] = []
const waits: Record<string, unknown> = {}
vi.mock('./limits', () => ({
  STALE: 86_400_000,
  useLimits: { getState: () => ({ waits }) }
}))
const sent: string[] = []
const opened: string[] = []
const NOW = 1_800_000_000_000
const chat = (id: string, more = {}) => ({ id, mode: 'chat', lastActivityAt: NOW - 1000, ...more })
const sessions = [
  chat('a'),
  chat('old', { lastActivityAt: NOW - 90_000_000 }),
  chat('waits'),
  chat('cli', { mode: 'cli' }),
  chat('there', { status: 'error' }),
  chat('sent', { status: 'running' })
]
let connect = () => {}
vi.mock('./hosts', () => ({ onceOn: () => new Promise<void>((done) => (connect = done)) }))
vi.mock('./app', () => ({
  hostOfTarget: (_: unknown, t: { sessionId: string }) =>
    ['there', 'sent'].includes(t.sessionId) ? 'box' : null,
  findSession: (_: unknown, id: string) => sessions.find((x) => x.id === id),
  useApp: {
    getState: () => ({
      send: async (t: { sessionId: string }) => void sent.push(t.sessionId),
      goOnWith: (id: string) => void read.push(id),
      openCli: async (id: string) => void opened.push(id)
    })
  }
}))

const { chatsBack, restart, resumeCutOff, useBack, terminalEnded, useCrashed } =
  await import('./restart')
const { setChatPrefs } = await import('../lib/chat-prefs')

beforeEach(() => {
  localStorage.clear()
  asking = ''
  sent.length = opened.length = 0
  cutOff = ['a', 'old', 'waits', 'cli', 'gone']
  waits.waits = { resetsAt: null, auto: true }
  setChatPrefs({ resumeAfterRestart: true })
})

test('only a recent chat that waits for no limit goes on by itself', async () => {
  await resumeCutOff(NOW)
  expect(sent).toEqual(['a'])
})

test('none goes on with the setting off', async () => {
  setChatPrefs({ resumeAfterRestart: false })
  await resumeCutOff(NOW)
  expect(sent).toEqual([])
})

test('a terminal that ended with an error is opened again, one ended by the user is not marked', async () => {
  terminalEnded('a', 1)
  await restart('a')
  expect([opened, sent]).toEqual([['a'], []])
  terminalEnded('a', 130)
  expect(useCrashed.getState().a).toBe(false)
  terminalEnded('a', 0)
  expect(useCrashed.getState().a).toBe(false)
  await restart('a')
  expect(sent).toEqual(['a'])
})

test('a chat on a host goes on once that is connected, unless the user went on already', async () => {
  for (const id of ['there', 'sent']) {
    cutOff = [id]
    await resumeCutOff(NOW)
    expect(sent).toEqual([])
    connect()
    await new Promise((r) => setTimeout(r, 0))
    expect(sent).toEqual(id === 'there' ? ['there'] : [])
    sent.length = 0
  }
})

test('a chat that went on is marked and read again, and one that ended goes on', async () => {
  back = [
    { id: 'x', state: 'done' },
    { id: 'y', state: 'waits' },
    { id: 'z', state: 'working' }
  ]
  cutOff = ['a']
  await chatsBack(NOW)
  expect(useBack.getState()).toMatchObject({ x: 'done', y: 'waits', z: 'working' })
  // The working one tells what it says next by itself.
  expect(read).toEqual(['x', 'y'])
  expect(sent).toEqual(['a'])
})

test('a slow background program is asked again', async () => {
  vi.useFakeTimers()
  back = null
  cutOff = ['a']
  await chatsBack(NOW)
  expect(sent).toEqual(['a'])
  back = [{ id: 'late', state: 'working' }]
  await vi.advanceTimersByTimeAsync(10_000)
  vi.useRealTimers()
  expect(useBack.getState().late).toBe('working')
})

test('a chat cut off again and again stops going on by itself', async () => {
  for (const minute of [0, 1, 2, 3]) {
    cutOff = ['a']
    await resumeCutOff(NOW + minute * 60_000)
  }
  expect(sent).toEqual(['a', 'a', 'a'])
  // Long after, it is a new try.
  cutOff = ['a']
  await resumeCutOff(NOW + 30 * 60_000)
  expect(sent).toHaveLength(4)
})

test('a chat that was waiting for an answer waits for the user', async () => {
  asking = 'a'
  await resumeCutOff(NOW)
  expect(sent).toEqual([])
})
