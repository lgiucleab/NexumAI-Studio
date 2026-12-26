/** "Update all": agents and computers first, the app last, and one failure stops nothing else. */
import { beforeEach, expect, test, vi } from 'vitest'
import * as api from '../../lib/api'
import { usePolicy } from '../../lib/policy'
import { useSetup } from '../../stores/setup'
import { initialUpdates, useUpdates } from './store'
import { updateAll, useUpdateAll } from './updateAll'

vi.mock('../../lib/api', async (load) => ({
  ...(await load<typeof api>()),
  agentsUpdate: vi.fn(),
  sshInstall: vi.fn(),
  sshHosts: vi.fn(),
  backgroundWork: vi.fn()
}))
const none = { agents: 0, terminals: 0 }
const order: string[] = []
const install = vi.fn(async () => void order.push('app'))
const checkNow = vi.fn(async () => {})
/** A connected computer. */
const host = (id: string, helper: string, running: number) =>
  ({ host: { id, name: id }, state: 'on', helper, running }) as api.HostRow

beforeEach(() => {
  order.length = 0
  install.mockClear()
  usePolicy.setState({ updates: null })
  useSetup.setState({ loadAgents: vi.fn(async () => {}) })
  vi.mocked(api.backgroundWork).mockResolvedValue({ all: none, background: none, version: 5 })
  vi.mocked(api.agentsUpdate)
    .mockReset()
    .mockImplementation(async () => {
      order.push('agents')
      return [
        { client: 'claude', outcome: 'updated' },
        { client: 'codex', outcome: 'busy' }
      ]
    })
  vi.mocked(api.sshInstall)
    .mockReset()
    .mockImplementation(async (id) => void order.push(id))
  vi.mocked(api.sshHosts).mockResolvedValue([
    host('old', 'old', 0),
    host('works', 'old', 2),
    host('new', 'on', 0)
  ])
  useUpdates.setState({ ...initialUpdates, checkNow, install })
  useUpdates.setState({ phase: 'found', update: { version: '1.1.0' } as never })
})

test('the app comes last, and a computer with agents at work is left alone', async () => {
  expect(await updateAll()).toBe(false)
  expect(order.toSorted()).toEqual(['agents', 'app', 'old'])
  expect(order.at(-1)).toBe('app')
  expect(useUpdateAll.getState()).toMatchObject({
    working: false,
    agents: { claude: 'updated', codex: 'busy' },
    hosts: { old: 'updated' }
  })
})

test('one that fails does not stop the others', async () => {
  vi.mocked(api.sshInstall).mockRejectedValue({ code: 'ssh.download', message: '' })
  vi.mocked(api.agentsUpdate).mockRejectedValue({ code: 'unknown', message: '' })
  await updateAll()
  expect(install).toHaveBeenCalled()
  expect(useUpdateAll.getState().hosts).toEqual({ old: 'failed' })
})

test('a restart that ends work asks first', async () => {
  vi.mocked(api.backgroundWork).mockResolvedValue({
    all: { agents: 1, terminals: 0 },
    background: none,
    version: 5
  })
  expect(await updateAll()).toBe(true)
  expect(install).not.toHaveBeenCalled()
})

test('an organization that holds updates back holds the agents back', async () => {
  usePolicy.setState({ updates: 'check' })
  await updateAll()
  expect(api.agentsUpdate).not.toHaveBeenCalled()
})
