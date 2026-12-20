/** Tests for the macOS menu bar's sync: sent at start, re-sent on change, clicks run. */
import { beforeEach, expect, test, vi } from 'vitest'

const appMenuSet = vi.fn(async (_menu: unknown) => null)
vi.mock('../../lib/api', async (orig) => ({
  ...(await orig<object>()),
  appMenuSet: (m: unknown) => appMenuSet(m)
}))
let onAction: ((id: string) => void) | null = null
vi.mock('../../lib/ipc', async (orig) => ({
  ...(await orig<object>()),
  listenTo: async (_e: string, _s: unknown, h: (id: string) => void) => {
    onAction = h
    return () => {}
  }
}))

const { setBar } = await import('../statusbar/prefs')
const { useSettings } = await import('../../stores/settings')
const { startAppMenu } = await import('./native')

beforeEach(() => appMenuSet.mockClear())

test('macOS gets the menu at start and again when the status bar is hidden', () => {
  setBar({ visible: true })
  const stop = startAppMenu(true)
  expect(appMenuSet).toHaveBeenCalledTimes(1)
  setBar({ visible: false })
  expect(appMenuSet).toHaveBeenCalledTimes(2)
  const menu = appMenuSet.mock.calls[1][0] as { label: string }[]
  expect(menu[0].label).toBe('NexumAI Studio')
  expect(JSON.stringify(menu)).toContain(
    '"id":"statusBar","label":"Show Status Bar","accel":null,"checked":false'
  )
  stop()
})

test('a click Rust reports runs its action; other systems send nothing', async () => {
  const show = vi.fn()
  useSettings.setState({ show })
  const stop = startAppMenu(true)
  await Promise.resolve()
  onAction?.('settings')
  expect(show).toHaveBeenCalled()
  stop()
  appMenuSet.mockClear()
  startAppMenu(false)()
  expect(appMenuSet).not.toHaveBeenCalled()
})
