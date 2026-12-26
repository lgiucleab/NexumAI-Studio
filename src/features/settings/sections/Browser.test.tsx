/** Tests for Settings → Browser: its profiles, clearing cookies, and the choices kept on this device. */
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import '../../../i18n'
import en from '../../../i18n/en.json'
import type { BrowserProfile, ImportSource } from '../../../lib/api'

const WORK: BrowserProfile = { id: 'w1', name: 'Work', imported: null }
const DEFAULT: BrowserProfile = { id: 'default', name: '', imported: null }
let list = [DEFAULT, WORK]
const did: string[][] = []
vi.mock('../../../lib/api', async (real) => ({
  ...(await real<object>()),
  browserEngines: async () => ['system'],
  browserProfiles: async () => list,
  browserProfileAdd: async (name: string) => {
    did.push(['add', name])
    const made = { id: 'n1', name, imported: null }
    list = [...list, made]
    return made
  },
  browserProfileRemove: async (id: string) => {
    did.push(['remove', id])
    list = list.filter((p) => p.id !== id)
  },
  browserImport: async (id: string, source: ImportSource, sites: string[]) => {
    did.push(['import', id, JSON.stringify(source), ...sites])
    return { imported: 2, unread: 0 }
  },
  browserProfileClear: async (id: string) => void did.push(['clear', id])
}))
vi.mock('../../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false }
}))
const { useBrowserPrefs, setBrowserPrefs } = await import('../../../lib/browserPrefs')
const { BrowserSection } = await import('./Browser')
const T = en.settings.browser

beforeEach(() => {
  did.length = 0
  list = [DEFAULT, WORK]
  setBrowserPrefs({ profile: 'default', search: 'google', freeAfter: 4, links: 'ask' })
})

test('the profile new tabs open in is picked from the list', async () => {
  render(<BrowserSection />)
  await userEvent.click(await screen.findByRole('radio', { name: 'Work' }))
  expect(useBrowserPrefs.getState().profile).toBe('w1')
  await userEvent.click(screen.getByRole('radio', { name: en.browser.profile.default }))
  expect(useBrowserPrefs.getState().profile).toBe('default')
})

test('a profile is added by name', async () => {
  render(<BrowserSection />)
  await userEvent.click(await screen.findByRole('button', { name: T.addProfile }))
  await userEvent.type(screen.getByRole('textbox', { name: T.addProfile }), ' Client {Enter}')
  expect(await screen.findByRole('radio', { name: 'Client' })).toBeInTheDocument()
  expect(did).toEqual([['add', 'Client']])
})

test('removing a profile asks first, and new tabs go back to the default one', async () => {
  setBrowserPrefs({ profile: 'w1' })
  render(<BrowserSection />)
  await userEvent.click(
    await screen.findByRole('button', { name: T.removeProfile.replace('{{name}}', 'Work') })
  )
  expect(did).toEqual([])
  const ask = screen.getByRole('alertdialog')
  await userEvent.click(within(ask).getByRole('button', { name: en.common.remove }))
  await waitFor(() => expect(screen.queryByRole('radio', { name: 'Work' })).toBeNull())
  expect(did).toEqual([['remove', 'w1']])
  expect(useBrowserPrefs.getState().profile).toBe('default')
  // The default profile can't be removed.
  expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull()
})

test('clearing cookies asks first, and clears the picked profile only', async () => {
  setBrowserPrefs({ profile: 'w1' })
  render(<BrowserSection />)
  await screen.findByRole('radio', { name: 'Work' })
  await userEvent.click(screen.getByRole('button', { name: T.clearButton }))
  await userEvent.click(screen.getByRole('button', { name: en.common.cancel }))
  expect(did).toEqual([])
  await userEvent.click(screen.getByRole('button', { name: T.clearButton }))
  await userEvent.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: T.clearNow })
  )
  await waitFor(() => expect(did).toEqual([['clear', 'w1']]))
})

test('the engine row shows only in a build that has a second engine', async () => {
  render(<BrowserSection />)
  await screen.findByRole('radio', { name: 'Work' })
  expect(screen.queryByText(T.engine)).toBeNull()
  for (const label of [T.search, T.free, T.links]) {
    expect(screen.getByRole('combobox', { name: label })).toBeInTheDocument()
  }
})

test('a profile says what was imported, and Refresh reads the same sites again', async () => {
  const at = Date.now() - 2 * 24 * 3600 * 1000
  const from = { chrome: 'Profile 1', name: 'Personal', sites: ['a.com', 'b.com'], at }
  list = [DEFAULT, { ...WORK, imported: from }]
  render(<BrowserSection />)
  expect(
    await screen.findByText(/Chrome · Personal · sites: 2 · imported 2 days ago/)
  ).toBeInTheDocument()
  expect(screen.getByText(T.notImported)).toBeInTheDocument()
  // Only what came from Chrome can be read again.
  expect(screen.getAllByText(T.refresh)).toHaveLength(1)
  await userEvent.click(
    screen.getByRole('button', { name: T.refreshOf.replace('{{name}}', 'Work') })
  )
  const source = JSON.stringify({ kind: 'chrome', dir: 'Profile 1' })
  await waitFor(() => expect(did).toEqual([['import', 'w1', source, 'a.com', 'b.com']]))
})
