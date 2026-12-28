/** Agents update by themselves: after the start, only when allowed, and new models are read. */
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import * as api from '../../lib/api'
import { usePolicy } from '../../lib/policy'
import { useApp } from '../../stores/app'
import { useSetup } from '../../stores/setup'
import { FIRST, setAgentUpdates, startAgentUpdates, updateAgents } from './agentUpdates'

vi.mock('../../lib/api', async (load) => ({
  ...(await load<typeof api>()),
  agentsUpdate: vi.fn(),
  accountsModels: vi.fn(() => Promise.resolve({ main: ['new-model'], more: [] }))
}))
const update = vi.mocked(api.agentsUpdate)

beforeEach(() => {
  update.mockReset().mockResolvedValue([])
  vi.mocked(api.accountsModels).mockClear()
  useSetup.setState({ loadAgents: vi.fn(() => Promise.resolve()) })
  useApp.setState({
    accounts: [
      { id: 'a1', client: 'claude' },
      { id: 'a2', client: 'codex' }
    ] as api.Account[]
  })
  usePolicy.setState({ updates: null })
  setAgentUpdates(true)
})
afterEach(() => vi.useRealTimers())

test('the first round comes a minute after the start, and stops with the app', () => {
  vi.useFakeTimers()
  const stop = startAgentUpdates()
  expect(update).not.toHaveBeenCalled()
  vi.advanceTimersByTime(FIRST)
  expect(update).toHaveBeenCalledTimes(1)
  stop()
  vi.advanceTimersByTime(24 * 60 * 60_000)
  expect(update).toHaveBeenCalledTimes(1)
})

test('switched off, or held back by the organization, nothing is updated', async () => {
  setAgentUpdates(false)
  await updateAgents()
  setAgentUpdates(true)
  usePolicy.setState({ updates: 'check' })
  await updateAgents()
  expect(update).not.toHaveBeenCalled()
})

test('only an agent that changed has its models read again', async () => {
  update.mockResolvedValue([
    { client: 'claude', outcome: 'updated' },
    { client: 'codex', outcome: 'current' }
  ])
  await updateAgents()
  expect(useSetup.getState().loadAgents).toHaveBeenCalled()
  expect(vi.mocked(api.accountsModels).mock.calls).toEqual([['a1']])
})
