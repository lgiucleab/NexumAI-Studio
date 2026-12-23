/** Connecting to SSH hosts (Phase 4 §6.8.2): who is asked about a new key, and who is not. */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import { setSshReconnect } from '../lib/ssh'
import { useHosts } from './hosts'

/** A row of the backend's list. */
const row = (id: string, inUse: boolean, state = 'off') => ({
  host: { id, host: id, name: id, inUse },
  address: null,
  through: null,
  state,
  helper: 'missing',
  running: 0,
  error: null
})
let connected: unknown[] = []

beforeEach(() => {
  localStorage.clear()
  connected = []
  useHosts.setState({ list: null, asking: null, installing: null })
  mockIPC((cmd, args) => {
    if (cmd === 'ssh_hosts') {
      return [row('used', true), row('other', false)]
    }
    connected.push(args)
    return (args as { trust: string | null }).trust ? null : 'SHA256:new'
  })
})
afterEach(clearMocks)

test('a host that is new here asks about its key, and the yes goes back with it', async () => {
  await useHosts.getState().load()
  await useHosts.getState().connect('other')
  expect(useHosts.getState().asking).toEqual({
    id: 'other',
    name: 'other',
    fingerprint: 'SHA256:new'
  })
  expect(useHosts.getState().installing).toBeNull()
  await useHosts.getState().connect('other', 'SHA256:new')
  // Connected, and without the helper: that is the next question.
  expect(useHosts.getState().installing).toEqual({ id: 'other', name: 'other', old: false })
  expect(connected).toEqual([
    { id: 'other', useSystem: false, trust: null },
    { id: 'other', useSystem: false, trust: 'SHA256:new' }
  ])
})

test('at the start only hosts in use are connected, and none asks anything', async () => {
  await useHosts.getState().reconnect()
  expect(connected).toEqual([{ id: 'used', useSystem: false, trust: null }])
  expect(useHosts.getState().asking).toBeNull()
  expect(useHosts.getState().installing).toBeNull()
  setSshReconnect(false)
  await useHosts.getState().reconnect()
  expect(connected).toHaveLength(1)
})
