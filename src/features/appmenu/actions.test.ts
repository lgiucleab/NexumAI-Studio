/** Tests for what each app-menu item does. */
import { beforeEach, expect, test, vi } from 'vitest'

vi.mock('../../lib/api', async (orig) => ({
  ...(await orig<object>()),
  uiSetZoom: async (l: number) => l,
  openLink: vi.fn()
}))

const { useSettings } = await import('../../stores/settings')
const { useBar, setBar } = await import('../statusbar/prefs')
const { useSidebar } = await import('../../stores/sidebar')
const { zoomLevel } = await import('../../lib/zoom')
const { useTours } = await import('../tours/store')
const { runMenuAction, JUMP_EVENT } = await import('./actions')

beforeEach(() => {
  setBar({ visible: true })
  localStorage.clear()
})

test('Settings, About and Getting Started open their Settings pages', () => {
  const show = vi.fn()
  useSettings.setState({ show })
  runMenuAction('settings')
  runMenuAction('about')
  runMenuAction('start')
  expect(show.mock.calls).toEqual([[], ['about'], ['start']])
})

test('Show Status Bar flips the bar; the sidebar toggle flips the sidebar', () => {
  runMenuAction('statusBar')
  expect(useBar.getState().visible).toBe(false)
  const before = useSidebar.getState().collapsed
  runMenuAction('sidebar')
  expect(useSidebar.getState().collapsed).toBe(!before)
})

test('zoom steps and resets', () => {
  runMenuAction('zoomReset')
  runMenuAction('zoomIn')
  expect(zoomLevel()).toBe(0.5)
  runMenuAction('zoomOut')
  runMenuAction('zoomOut')
  expect(zoomLevel()).toBe(-0.5)
  runMenuAction('zoomReset')
  expect(zoomLevel()).toBe(0)
})

test('Open Jump Palette asks the palette to open; Explore starts the tour even if seen', () => {
  const heard = vi.fn()
  window.addEventListener(JUMP_EVENT, heard)
  runMenuAction('jump')
  expect(heard).toHaveBeenCalled()
  const request = vi.fn()
  useTours.setState({ request })
  runMenuAction('tour')
  expect(request).toHaveBeenCalledWith('rail', { force: true })
})
