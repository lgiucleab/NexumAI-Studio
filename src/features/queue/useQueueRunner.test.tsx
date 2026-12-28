/** Tests for the runner's idle agents: stopped after the chosen time, or never. */
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const stopIdle = vi.fn(async (_minutes: number) => {})
const setWriter = vi.fn(async (_writer: unknown) => {})
vi.mock('../../lib/api', async (original) => ({
  ...(await original<object>()),
  sessionsSetWriter: (writer: unknown) => setWriter(writer),
  sessionsStopIdle: (minutes: number) => stopIdle(minutes)
}))
const { setChatPrefs } = await import('../../lib/chat-prefs')
const { useQueueRunner } = await import('./useQueueRunner')

beforeEach(() => {
  vi.useFakeTimers()
  stopIdle.mockClear()
})
afterEach(() => vi.useRealTimers())

test('idle agents are stopped after the chosen time, and kept when it is never', async () => {
  const runner = renderHook(() => useQueueRunner(true))
  await vi.advanceTimersByTimeAsync(0)
  expect(stopIdle.mock.calls).toEqual([[30]])
  setChatPrefs({ stopIdleAfter: 0 })
  await vi.advanceTimersByTimeAsync(60_000)
  expect(stopIdle).toHaveBeenCalledTimes(1)
  runner.unmount()
})

test('the backend is told the writing model at the start and when it changes', async () => {
  const runner = renderHook(() => useQueueRunner(true))
  const writer = { accountId: 'a1', model: 'haiku' }
  act(() => setChatPrefs({ writer }))
  expect(setWriter.mock.calls).toEqual([[null], [writer]])
  runner.unmount()
})
