/** Tests for asking the providers for live usage: how often, and again after a failure. */
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const asked: string[] = []
let answer = 'ok'
vi.mock('../../lib/api', async (real) => ({
  ...(await real<object>()),
  usageLive: async (id: string) => {
    asked.push(id)
    return answer
  }
}))
vi.mock('../../stores/app', () => ({
  useApp: { getState: () => ({ accounts: [{ id: 'a', client: 'claude' }] }) }
}))
const { startLive, useLive } = await import('./live')
const MINUTE = 60_000

let stop = () => {}
beforeEach(() => {
  vi.useFakeTimers()
  asked.length = 0
  answer = 'ok'
  useLive.setState({ on: true, off: [], state: {} })
  stop = startLive()
})
afterEach(() => {
  stop()
  vi.useRealTimers()
})

test('a good answer holds for 15 minutes, or 5 when the user comes back', async () => {
  await vi.advanceTimersByTimeAsync(6000)
  expect(asked).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(4 * MINUTE)
  document.dispatchEvent(new Event('visibilitychange'))
  expect(asked).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(2 * MINUTE)
  expect(asked).toHaveLength(1)
  document.dispatchEvent(new Event('visibilitychange'))
  expect(asked).toHaveLength(2)
})

test('a failure is tried again soon, then less and less often', async () => {
  answer = 'failed'
  await vi.advanceTimersByTimeAsync(6000)
  expect(asked).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(MINUTE)
  expect(asked).toHaveLength(2)
  await vi.advanceTimersByTimeAsync(30_000)
  expect(asked).toHaveLength(2)
  answer = 'ok'
  await vi.advanceTimersByTimeAsync(MINUTE)
  expect(asked).toHaveLength(3)
  await vi.advanceTimersByTimeAsync(10 * MINUTE)
  expect(asked).toHaveLength(3)
})
