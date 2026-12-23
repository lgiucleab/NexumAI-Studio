/** Tests for the Browser's choices: what is kept, and what a broken saved value falls back to. */
import { beforeEach, expect, test, vi } from 'vitest'

beforeEach(() => {
  localStorage.clear()
  vi.resetModules()
})

test('starts on the defaults, and keeps what is changed', async () => {
  const { useBrowserPrefs, setBrowserPrefs } = await import('./browserPrefs')
  expect(useBrowserPrefs.getState()).toEqual({
    profile: 'default',
    search: 'google',
    freeAfter: 4,
    links: 'ask'
  })
  setBrowserPrefs({ search: 'kagi', freeAfter: 0 })
  vi.resetModules()
  const again = await import('./browserPrefs')
  expect(again.useBrowserPrefs.getState()).toMatchObject({ search: 'kagi', freeAfter: 0 })
})

test('a saved value that is not one of the choices counts as not saved', async () => {
  localStorage.setItem(
    'nexum.browserPrefs',
    JSON.stringify({ profile: 7, search: 'toString', freeAfter: 1e9, links: 'system' })
  )
  const { useBrowserPrefs } = await import('./browserPrefs')
  expect(useBrowserPrefs.getState()).toEqual({
    profile: 'default',
    search: 'google',
    freeAfter: 4,
    links: 'system'
  })
})
