/** Connecting to SSH hosts (Phase 4 §6.8.2): who is asked about a new key, and who is not. */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import { setSshReconnect } from '../lib/ssh'
import { isAway, onceOn, onConnected, useHosts } from './hosts'

/** A row of the backend's list. */
const row = (id: string, inUse: boolean, state = 'off') => ({
  host: { id, host: id, name: id, inUse },
  address: null,
  through: null,
  state,
  helper: 'missing',
  running: 0,
  machine: null,
  error: null
})
let connected: unknown[] = []
let reconnects = 0

beforeEach(() => {
  localStorage.clear()
  connected = []
  reconnects = 0
  useHosts.setState({ list: null, asking: null, installing: null })
  mockIPC((cmd, args) => {
    if (cmd === 'ssh_hosts') {
      return [row('used', true), row('other', false)]
    }
    if (cmd === 'ssh_reconnect') {
      reconnects++
      return null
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

test('an old helper with programs at work is not asked about; one with nothing at work is', async () => {
  const old = (id: string, running: number) => ({ ...row(id, true), helper: 'old', running })
  mockIPC((cmd) => (cmd === 'ssh_hosts' ? [old('busy', 2), old('idle', 0)] : null))
  await useHosts.getState().connect('busy')
  expect(useHosts.getState().installing).toBeNull()
  await useHosts.getState().connect('idle')
  expect(useHosts.getState().installing).toEqual({ id: 'idle', name: 'idle', old: true })
})

test('at the start the hosts in use are connected by the backend, and none asks anything', async () => {
  await useHosts.getState().reconnect()
  expect(reconnects).toBe(1)
  expect(useHosts.getState().asking).toBeNull()
  expect(useHosts.getState().installing).toBeNull()
  setSshReconnect(false)
  await useHosts.getState().reconnect()
  expect(reconnects).toBe(1)
  expect(connected).toEqual([])
})

test('a host is away until its helper answers, and those who wait are told once', async () => {
  const show = (state: string, helper: string | null) =>
    useHosts.setState({ list: [{ ...row('a', true, state), helper }] as never })
  // Nothing is known yet, and this computer is never away.
  expect([isAway('a'), isAway(null)]).toEqual([false, false])
  const back: string[] = []
  const stop = onConnected((id) => back.push(id))
  let on = false
  void onceOn('a').then(() => (on = true))
  show('lost', null)
  expect(isAway('a')).toBe(true)
  show('on', 'missing')
  await Promise.resolve()
  expect([isAway('a'), on, back]).toEqual([true, false, []])
  show('on', 'on')
  show('on', 'on')
  await Promise.resolve()
  expect([isAway('a'), on, back]).toEqual([false, true, ['a']])
  stop()
})
