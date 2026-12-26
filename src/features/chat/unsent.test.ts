/** Tests for keeping unsent text: what is saved, when, and what comes back at the start. */
import { beforeEach, expect, test, vi } from 'vitest'

const saves: unknown[][] = []
vi.mock('../../lib/api', async (orig) => ({
  ...(await orig<object>()),
  draftsSave: async (...args: unknown[]) => void saves.push(args)
}))
const { useApp } = await import('../../stores/app')
const { keepPrefills, keepUnsent, saveUnsent } = await import('./unsent')
const { session } = await import('../panes/testing')

beforeEach(async () => {
  vi.useFakeTimers()
  useApp.setState({
    projects: [{ id: 'p1' }] as never,
    sessions: { p1: [session('s1')] },
    prefill: {},
    prefillFiles: {}
  })
  for (const id of ['s1', 'p1']) {
    keepUnsent(id, '', [])
  }
  await saveUnsent()
  saves.length = 0
})

test('typing is saved at most twice a second, and nothing new is not saved again', async () => {
  keepUnsent('s1', 'h', [])
  keepUnsent('s1', 'hi', [{ path: '/a.png' }])
  await vi.advanceTimersByTimeAsync(499)
  expect(saves).toEqual([])
  // More typing doesn't put it off.
  keepUnsent('s1', 'hi!', [{ path: '/a.png' }])
  await vi.advanceTimersByTimeAsync(1)
  expect(saves).toEqual([[{ sessionId: 's1' }, 'hi!', ['/a.png']]])
  keepUnsent('s1', 'hi!', [{ path: '/a.png' }])
  await vi.advanceTimersByTimeAsync(500)
  expect(saves).toHaveLength(1)
})

test("a new chat's text is its project's, and a side chat's is not kept", async () => {
  keepUnsent('p1', 'new', [])
  keepUnsent('side:session:s1', 'aside', [])
  await saveUnsent()
  expect(saves).toEqual([[{ projectId: 'p1' }, 'new', []]])
})

test('what a box off screen is given is saved at once', async () => {
  const off = useApp.subscribe(keepPrefills)
  useApp.getState().keepTyped('s1', 'later', [])
  await vi.advanceTimersByTimeAsync(0)
  expect(saves).toEqual([[{ sessionId: 's1' }, 'later', []]])
  useApp.getState().clearPrefill('s1')
  await vi.advanceTimersByTimeAsync(0)
  expect(saves[1]).toEqual([{ sessionId: 's1' }, '', []])
  off()
})
