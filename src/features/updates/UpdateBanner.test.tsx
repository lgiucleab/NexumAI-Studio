/** Tests for in-app updates: the check, the banner and restarting into the new version. */
import { errorToasts } from '../../test/toasts'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import '../../i18n'
import type * as Api from '../../lib/api'

const check = vi.fn()
const relaunch = vi.fn(async () => {})
const openLink = vi.fn<(url: string) => Promise<void>>(async () => {})
const none = { agents: 0, terminals: 0 }
/** Nothing runs, and a program of version 5 is in the background. */
const idle = { all: none, background: none, version: 5 as number | null }
let work = idle
/** What a release says about the background programs its app goes on with. */
const talksTo = { background: { version: 5, oldest: 4 } }
vi.mock('@tauri-apps/plugin-updater', () => ({
  /** What was found, as it is. */
  Update: class {
    constructor(found: object) {
      Object.assign(this, found)
    }
  }
}))
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch: () => relaunch() }))
vi.mock('../../lib/api', async (orig) => ({
  ...(await orig<typeof Api>()),
  openLink: (url: string) => openLink(url),
  backgroundWork: async () => work,
  updateCheck: (test: boolean) => check(test)
}))

const { useApp, initialState } = await import('../../stores/app')
const { useUpdates, initialUpdates } = await import('./store')
const { UpdateBanner } = await import('./UpdateBanner')
const { usePolicy } = await import('../../lib/policy')
const { loadUpdatePrefs, setUpdatePrefs } = await import('./prefs')

/** An update the mocked updater finds; `install` resolves unless told to fail. */
function found(version = '0.2.0', fail = false) {
  const download = vi.fn(async () => {})
  const install = vi.fn(async () => {
    if (fail) {
      throw new Error('dpkg failed')
    }
  })
  check.mockResolvedValue({ version, download, install, feed: JSON.stringify(talksTo) })
  return install
}

beforeEach(() => {
  work = idle
  check.mockReset()
  relaunch.mockClear()
  openLink.mockClear()
  useApp.setState({ ...initialState })
  useUpdates.setState(initialUpdates)
  setUpdatePrefs({ mode: 'install', wait: 0, test: false })
})

test('shows the found version and restarts after installing', async () => {
  const install = found()
  render(<UpdateBanner />)
  await act(() => useUpdates.getState().checkNow(false))
  expect(screen.getByText('NexumAI Studio 0.2.0 is ready')).toBeInTheDocument()
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Restart to update' })))
  expect(install).toHaveBeenCalled()
  expect(relaunch).toHaveBeenCalled()
})

test('asks before restarting over a running session', async () => {
  const install = found()
  work = { ...idle, all: { agents: 1, terminals: 0 } }
  render(<UpdateBanner />)
  await act(() => useUpdates.getState().checkNow(false))
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Restart…' })))
  expect(
    screen.getByText('Restarting stops running sessions and terminals. Restart anyway?')
  ).toBeInTheDocument()
  expect(install).not.toHaveBeenCalled()
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Restart' })))
  expect(install).toHaveBeenCalled()
})

test('a restart that ends nothing needs no question', async () => {
  const install = found()
  const all = { agents: 1, terminals: 0 }
  work = { ...idle, all, background: all }
  render(<UpdateBanner />)
  await act(() => useUpdates.getState().checkNow(false))
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Restart to update' })))
  expect(install).toHaveBeenCalled()
})

test('a failed install shows the error and a download link', async () => {
  found('0.2.0', true)
  render(<UpdateBanner />)
  await act(() => useUpdates.getState().checkNow(false))
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Restart to update' })))
  expect(relaunch).not.toHaveBeenCalled()
  expect(errorToasts()).toEqual(['update.failed'])
  fireEvent.click(screen.getByRole('button', { name: 'Download' }))
  expect(openLink).toHaveBeenCalledWith(
    'https://github.com/lgiucleab/NexumAI-Studio/releases/latest'
  )
})

test('a failed startup check stays silent', async () => {
  check.mockRejectedValue(new Error('offline'))
  await useUpdates.getState().checkNow(false)
  expect(errorToasts()).toEqual([])
})

test('a failed manual check shows the error', async () => {
  check.mockRejectedValue(new Error('offline'))
  await useUpdates.getState().checkNow(true)
  expect(errorToasts()).toEqual(['update.failed'])
})

test('a manual check with nothing new says up to date', async () => {
  check.mockResolvedValue(null)
  render(<UpdateBanner />)
  await act(() => useUpdates.getState().checkNow(true))
  expect(screen.getByText('NexumAI Studio is up to date')).toBeInTheDocument()
})

test('a manual check shows a dismissed update again', async () => {
  found()
  render(<UpdateBanner />)
  await act(() => useUpdates.getState().checkNow(false))
  fireEvent.click(screen.getByRole('button', { name: 'Later' }))
  expect(screen.queryByText('NexumAI Studio 0.2.0 is ready')).toBeNull()
  await act(() => useUpdates.getState().checkNow(true))
  expect(screen.getByText('NexumAI Studio 0.2.0 is ready')).toBeInTheDocument()
})

test('asks before restarting over a running CLI view, terminal or command', async () => {
  const install = found()
  work = { ...idle, all: { agents: 1, terminals: 0 } }
  render(<UpdateBanner />)
  await act(() => useUpdates.getState().checkNow(false))
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Restart…' })))
  expect(
    screen.getByText('Restarting stops running sessions and terminals. Restart anyway?')
  ).toBeInTheDocument()
  expect(install).not.toHaveBeenCalled()
})

test('after a failed install the banner says so and can be dismissed', async () => {
  found('0.2.0', true)
  work = { ...idle, all: { agents: 0, terminals: 1 } }
  render(<UpdateBanner />)
  await act(() => useUpdates.getState().checkNow(false))
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Restart…' })))
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Restart' })))
  expect(screen.getByText("Couldn't install the update")).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Later' }))
  expect(screen.queryByText("Couldn't install the update")).toBeNull()
})

test('at startup an update installs and restarts by itself when nothing runs', async () => {
  const install = found('0.3.0')
  await useUpdates.getState().autoUpdate()
  expect(install).toHaveBeenCalled()
  expect(relaunch).toHaveBeenCalled()
})

test('at startup an update waits for a click while a session runs', async () => {
  const install = found('0.3.0')
  work = { ...idle, all: { agents: 1, terminals: 0 } }
  render(<UpdateBanner />)
  await act(() => useUpdates.getState().autoUpdate())
  expect(install).not.toHaveBeenCalled()
  expect(screen.getByText('NexumAI Studio 0.3.0 is ready. 1 agent would stop.')).toBeInTheDocument()
})

test('an automatic update stops before installing if work started during the download', async () => {
  const install = found('0.3.0')
  check.mockResolvedValue({
    version: '0.3.0',
    install,
    feed: JSON.stringify(talksTo),
    download: vi.fn(async () => {
      work = { ...idle, all: { agents: 0, terminals: 1 } }
    })
  })
  render(<UpdateBanner />)
  await act(() => useUpdates.getState().autoUpdate())
  expect(install).not.toHaveBeenCalled()
  expect(relaunch).not.toHaveBeenCalled()
  expect(
    screen.getByText('NexumAI Studio 0.3.0 is ready. 1 terminal would end.')
  ).toBeInTheDocument()
})

const two = { agents: 0, terminals: 2 }

test('terminals that go on in the background hold nothing back', async () => {
  const install = found('0.4.0')
  work = { ...idle, all: two, background: two }
  await useUpdates.getState().autoUpdate()
  expect(install).toHaveBeenCalled()
})

test.each([
  ['it restarts the background program', { background: { version: 7, oldest: 6 } }],
  ['it does not say', {}]
])('a release waits for a click when %s', async (_, rawJson) => {
  const install = found('0.4.0')
  check.mockResolvedValue({
    version: '0.4.0',
    install,
    download: vi.fn(),
    feed: JSON.stringify(rawJson)
  })
  work = { ...idle, all: two, background: two }
  render(<UpdateBanner />)
  await act(() => useUpdates.getState().autoUpdate())
  expect(install).not.toHaveBeenCalled()
  expect(
    screen.getByText('NexumAI Studio 0.4.0 is ready. 2 terminals would end.')
  ).toBeInTheDocument()
})

/** An update that came out `days` ago. */
function out(days: number) {
  const install = found('0.4.0')
  const pub_date = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
  check.mockResolvedValue({
    version: '0.4.0',
    install,
    download: vi.fn(async () => {}),
    feed: JSON.stringify({ ...talksTo, pub_date })
  })
  return install
}

test('turned off, only a click looks for updates', async () => {
  found()
  setUpdatePrefs({ mode: 'off' })
  await useUpdates.getState().autoUpdate()
  await useUpdates.getState().lookAgain()
  expect(check).not.toHaveBeenCalled()
  await useUpdates.getState().checkNow(true)
  expect(useUpdates.getState().phase).toBe('found')
})

test('on Check, an update is offered at startup and not installed', async () => {
  const install = found()
  setUpdatePrefs({ mode: 'check' })
  render(<UpdateBanner />)
  await act(() => useUpdates.getState().autoUpdate())
  expect(install).not.toHaveBeenCalled()
  expect(screen.getByText('NexumAI Studio 0.2.0 is ready')).toBeInTheDocument()
})

test('an update waits the days chosen, quietly, unless the wait is skipped', async () => {
  const install = out(2)
  setUpdatePrefs({ wait: 3 })
  render(<UpdateBanner />)
  await act(() => useUpdates.getState().autoUpdate())
  expect(install).not.toHaveBeenCalled()
  expect(screen.queryByRole('status')).toBeNull()
  // Who asks is told, and can have it now.
  await act(() => useUpdates.getState().checkNow(true))
  expect(screen.getByRole('status')).toHaveTextContent('0.4.0 is out')
  fireEvent.click(screen.getByRole('button', { name: 'Skip the wait once' }))
  expect(screen.getByText('NexumAI Studio 0.4.0 is ready')).toBeInTheDocument()
})

test('an update that has been out long enough installs by itself', async () => {
  const install = out(4)
  setUpdatePrefs({ wait: 3 })
  await useUpdates.getState().autoUpdate()
  expect(install).toHaveBeenCalled()
})

test('a broken saved choice is what the app always did', () => {
  localStorage.setItem('nexum.updates', '{"mode":"sometimes","wait":2}')
  expect(loadUpdatePrefs()).toEqual({ mode: 'install', wait: 0, test: false })
})

test('a skipped wait stays skipped for that version at the next check', async () => {
  out(2)
  setUpdatePrefs({ wait: 3 })
  await useUpdates.getState().checkNow(true)
  useUpdates.getState().skipWait()
  await useUpdates.getState().lookAgain()
  expect(useUpdates.getState().phase).toBe('found')
})

test('a check leaves a running download alone', async () => {
  found()
  useUpdates.setState({ phase: 'downloading' })
  await useUpdates.getState().lookAgain()
  expect(useUpdates.getState().phase).toBe('downloading')
})
test("the organization's mode comes before the user's", async () => {
  const { updateMode } = await import('./prefs')
  setUpdatePrefs({ mode: 'install' })
  usePolicy.setState({ updates: 'off' })
  expect(updateMode()).toBe('off')
  usePolicy.setState({ updates: null })
  expect(updateMode()).toBe('install')
})

test('test versions are asked for only with the switch on', async () => {
  check.mockResolvedValue(null)
  await useUpdates.getState().checkNow(false)
  setUpdatePrefs({ test: true })
  await useUpdates.getState().checkNow(false)
  expect(check.mock.calls).toEqual([[false], [true]])
  expect(loadUpdatePrefs().test).toBe(true)
})

test('a copy from a package manager never downloads, and that is no error', async () => {
  check.mockRejectedValue({ code: 'update.package', message: '' })
  await useUpdates.getState().checkNow(true)
  expect(useUpdates.getState()).toMatchObject({ phase: 'package', update: null })
  expect(errorToasts()).toEqual([])
})
