/**
 * Tests for how Settings is arranged (the UI audit): ten pages, the less used settings under
 * "More options", rows that open in place, and search opening what holds its result.
 */
import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import type { SectionId } from '../../stores/settings'

const loginSettings = vi.fn(async () => ({ offer: true, never: [], sync: false }))
vi.mock('../../lib/api', async (orig) => ({
  ...(await orig<object>()),
  profileGet: async () => null,
  browserEngines: async () => ['system'],
  browserLoginSettings: loginSettings,
  browserLoginsList: async () => []
}))
const { default: en } = await import('../../i18n/en.json')
const { PAGES, useSettings } = await import('../../stores/settings')
const { useApp, initialState } = await import('../../stores/app')
const { SettingsWindow } = await import('./SettingsWindow')
const { useSetup } = await import('../../stores/setup')
const { account } = await import('../panes/testing')
const { loadPrefs } = await import('../notifications/notify')

beforeEach(() => {
  localStorage.clear()
  useApp.setState({ ...initialState })
  useSetup.setState({ load: async () => {} })
})

/** Opens Settings on `section`. */
const open = (section: SectionId) => {
  useSettings.setState({ open: true, section })
  return render(<SettingsWindow />)
}
/** The fold (More options, or a row that opens in place) named `name`. */
const fold = (name: string) =>
  [...document.querySelectorAll('details')].find((d) =>
    d.querySelector('summary')?.textContent?.startsWith(name)
  )!

test('ten pages, in the order of the list, with About apart at its foot', () => {
  open('general')
  expect(PAGES).toHaveLength(10)
  const nav = screen.getByRole('navigation', { name: en.settings.title })
  const names = within(nav)
    .getAllByRole('button')
    .map((b) => b.textContent)
  expect(names.slice(0, 10)).toEqual(PAGES.map((p) => en.settings.sections[p]))
  expect(names).toContain(en.settings.sections.about)
  expect(screen.getByText(en.settings.intro.general)).toBeInTheDocument()
})

test('the search box is outside the part of the list that scrolls', () => {
  open('general')
  const box = screen.getByRole('combobox', { name: en.settings.search })
  expect(box.closest('.overflow-y-auto')).toBeNull()
})

test('less used settings are under More options, closed until opened', () => {
  open('general')
  const more = fold(en.settings.more)
  expect(more.open).toBe(false)
  expect(more.querySelector('[data-setting="nexumCommand"]')).not.toBeNull()
  // The common ones are not in it.
  for (const id of ['language', 'keepRunning', 'updateMode']) {
    expect(document.querySelector(`[data-setting="${id}"]`)!.closest('details')).toBeNull()
  }
})

test('search opens More options for a setting inside it', async () => {
  open('general')
  fireEvent.change(screen.getByRole('combobox', { name: en.settings.search }), {
    target: { value: 'pet' }
  })
  fireEvent.click(screen.getByRole('option', { name: new RegExp(`^${en.settings.pet.title}`) }))
  expect(useSettings.getState().section).toBe('appearance')
  await waitFor(() => expect(fold(en.settings.more).open).toBe(true))
})

test('a row that opens in place loads nothing until it is opened; search opens it too', async () => {
  loginSettings.mockClear()
  open('browser')
  expect(fold(en.settings.passwords.saved).open).toBe(false)
  expect(loginSettings).not.toHaveBeenCalled()
  fireEvent.change(screen.getByRole('combobox', { name: en.settings.search }), {
    target: { value: en.settings.passwords.offer }
  })
  fireEvent.click(screen.getAllByRole('option')[0])
  await waitFor(() =>
    expect(document.querySelector('[data-setting="offer"]')).toHaveClass(
      'settings-target-highlight'
    )
  )
  expect(fold(en.settings.passwords.saved).open).toBe(true)
})

test('one sound for every notification, or one for each', async () => {
  open('notifications')
  const all = screen.getByRole('button', { name: new RegExp(`^${en.notify.sound}:`) })
  await userEvent.click(all)
  await userEvent.click(await screen.findByRole('menuitemradio', { name: en.notify.sounds.chime }))
  expect(new Set(Object.values(loadPrefs().sounds))).toEqual(new Set(['chime']))
  expect(all).toHaveTextContent(en.notify.sounds.chime)
  // One that differs says so in the common row.
  await userEvent.click(fold(en.notify.soundEach).querySelector('summary')!)
  await userEvent.click(
    screen.getByRole('button', {
      name: en.notify.soundOf
        .replace('{{name}}', en.notify.reply)
        .replace('{{sound}}', en.notify.sounds.chime)
    })
  )
  await userEvent.click(await screen.findByRole('menuitemradio', { name: en.notify.sounds.none }))
  expect(all).toHaveTextContent(en.notify.soundMixed)
})

test('switching accounts at a limit is under More options, with which accounts may be used', () => {
  useApp.setState({ accounts: [account, { ...account, id: 'a2', name: 'Personal' }] })
  open('accounts')
  const more = fold(en.settings.more)
  const name = `${en.clients.claude}: ${en.settings.accounts.switch}`
  expect(within(more).getByRole('switch', { name })).toBeInTheDocument()
  expect(
    within(more).getByRole('switch', { name: `Personal: ${en.settings.accounts.canBeUsed}` })
  ).toBeInTheDocument()
})
