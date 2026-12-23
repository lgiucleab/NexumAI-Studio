/** Tests for the app's icon: remembered once shown, shown again at start, and not when refused. */
import { beforeEach, expect, test, vi } from 'vitest'

const appSetIcon = vi.fn(async (_icon: string) => {})
vi.mock('./api', async (orig) => ({
  ...(await orig<object>()),
  appSetIcon: (icon: string) => appSetIcon(icon)
}))
const { applyAppIcon, setAppIcon, useAppIcon } = await import('./appIcon')

beforeEach(() => {
  localStorage.clear()
  appSetIcon.mockClear()
  useAppIcon.setState({ icon: 'default' })
})

test('a chosen icon is shown, remembered, and shown again at the next start', async () => {
  applyAppIcon()
  expect(appSetIcon).not.toHaveBeenCalled()
  await setAppIcon('mono')
  expect(localStorage.getItem('nexum.appIcon')).toBe('mono')
  applyAppIcon()
  expect(appSetIcon.mock.calls).toEqual([['mono'], ['mono']])
})

test('one the system refuses is not kept', async () => {
  appSetIcon.mockRejectedValueOnce({ code: 'window.icon', message: 'x' })
  await setAppIcon('light')
  expect(useAppIcon.getState().icon).toBe('default')
  expect(localStorage.getItem('nexum.appIcon')).toBeNull()
})
