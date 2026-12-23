/** Chats cut off by a crash or the end of the app: which go on by themselves, and how. */
import { beforeEach, expect, test, vi } from 'vitest'

let cutOff: string[] = []
vi.mock('../lib/api', () => ({ sessionsCutOff: async () => cutOff }))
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
      openCli: async (id: string) => void opened.push(id)
    })
  }
}))

const { restart, resumeCutOff, terminalEnded, useCrashed } = await import('./restart')
const { setChatPrefs } = await import('../lib/chat-prefs')

beforeEach(() => {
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
