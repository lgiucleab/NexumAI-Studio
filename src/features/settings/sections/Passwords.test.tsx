/** Tests for Settings → Passwords: the list, adding, CSV files, and what is offered and synced. */
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import '../../../i18n'
import en from '../../../i18n/en.json'
import type { BrowserLogin, BrowserLoginInput, LoginSettings } from '../../../lib/api'

const LUCIA: BrowserLogin = {
  id: 'l1',
  profile: 'default',
  origin: 'https://github.com',
  username: 'lucia'
}
const WORK: BrowserLogin = {
  id: 'l2',
  profile: 'w1',
  origin: 'http://localhost:3000',
  username: ''
}
let list = [LUCIA, WORK]
let settings: LoginSettings = { offer: true, never: [], sync: false }
const did: unknown[][] = []
let refuse = ''
vi.mock('../../../lib/api', async (real) => ({
  ...(await real<object>()),
  browserProfiles: async () => [
    { id: 'default', name: '', imported: null },
    { id: 'w1', name: 'Work', imported: null }
  ],
  browserLogins: async () => list,
  browserLoginSettings: async () => settings,
  browserLoginPassword: async (id: string) => `password of ${id}`,
  browserLoginSave: async (login: BrowserLoginInput) => {
    if (refuse) {
      throw { code: refuse, message: '' }
    }
    did.push(['save', login])
    return 'l9'
  },
  browserLoginsRemove: async (ids: string[]) => {
    did.push(['remove', ...ids])
    list = list.filter((l) => !ids.includes(l.id))
  },
  browserLoginsImport: async (profile: string) => {
    did.push(['import', profile])
    return { imported: 3, duplicates: 1, conflicts: 2, invalid: 0 }
  },
  browserLoginsExport: async () => {
    did.push(['export'])
    return true
  },
  browserLoginsOffer: async (site: string | null, on: boolean) => {
    did.push(['offer', site, on])
    settings = site
      ? { ...settings, never: settings.never.filter((s) => s !== site) }
      : { ...settings, offer: on }
  },
  browserLoginsSync: async (on: boolean) => {
    did.push(['sync', on])
    settings = { ...settings, sync: on }
  }
}))
const said = vi.fn()
vi.mock('sonner', () => ({ toast: { success: (...a: unknown[]) => said(...a), error: said } }))
const { useSync } = await import('../../../stores/sync')
const { setBrowserPrefs } = await import('../../../lib/browserPrefs')
const { PasswordsSection } = await import('./Passwords')
const T = en.settings.passwords
/** A text about one login. */
const of = (text: string, name: string) => text.replace('{{name}}', name)
const GITHUB = 'github.com · lucia'

beforeEach(() => {
  did.length = 0
  said.mockReset()
  refuse = ''
  list = [LUCIA, WORK]
  settings = { offer: true, never: [], sync: false }
  setBrowserPrefs({ profile: 'default' })
  useSync.setState({ status: null })
})

test('logins are listed by site, never with a password, which is copied on request', async () => {
  render(<PasswordsSection />)
  const rows = within(await screen.findByRole('list', { name: T.saved }))
  expect(await rows.findByText('github.com')).toBeInTheDocument()
  expect(rows.getByText('lucia')).toBeInTheDocument()
  // The one that isn't https, or the default profile's, says so.
  expect(rows.getByText('http://localhost:3000')).toBeInTheDocument()
  expect(rows.getByText(new RegExp(`${en.browser.login.noName}.*Work`))).toBeInTheDocument()
  const copied = vi.spyOn(navigator.clipboard, 'writeText')
  await userEvent.click(rows.getByRole('button', { name: of(T.copyOf, GITHUB) }))
  await waitFor(() => expect(copied).toHaveBeenCalledWith('password of l1'))
  expect(document.body).not.toHaveTextContent('password of')
})

test('a login is added in the picked profile, and what is wrong is said in the dialog', async () => {
  render(<PasswordsSection />)
  await userEvent.click(await screen.findByRole('button', { name: T.add }))
  const dialog = within(screen.getByRole('dialog', { name: T.addTitle }))
  await userEvent.type(dialog.getByRole('textbox', { name: T.site }), 'gitlab.com')
  await userEvent.type(dialog.getByRole('textbox', { name: en.browser.login.username }), 'me')
  await userEvent.type(dialog.getByLabelText(en.browser.login.password), 'pw')
  refuse = 'browser.login_exists'
  await userEvent.click(dialog.getByRole('button', { name: en.common.save }))
  expect(await dialog.findByRole('alert')).toHaveTextContent(en.errors.browser.login_exists)
  refuse = ''
  await userEvent.click(dialog.getByRole('button', { name: en.common.save }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  const login = { id: null, profile: 'default', url: 'gitlab.com', username: 'me', password: 'pw' }
  expect(did).toEqual([['save', login]])
})

test('editing keeps the password unless another one is typed', async () => {
  render(<PasswordsSection />)
  await userEvent.click(await screen.findByRole('button', { name: of(T.editOf, GITHUB) }))
  const dialog = within(screen.getByRole('dialog', { name: T.editTitle }))
  expect(dialog.getByRole('textbox', { name: T.site })).toHaveValue('https://github.com')
  expect(dialog.getByText(T.keep)).toBeInTheDocument()
  await userEvent.type(dialog.getByRole('textbox', { name: en.browser.login.username }), '2')
  await userEvent.click(dialog.getByRole('button', { name: en.common.save }))
  const login = {
    id: 'l1',
    profile: 'default',
    url: 'https://github.com',
    username: 'lucia2',
    password: null
  }
  await waitFor(() => expect(did).toEqual([['save', login]]))
})

test('deleting one or all asks first', async () => {
  render(<PasswordsSection />)
  await userEvent.click(await screen.findByRole('button', { name: of(T.deleteOf, GITHUB) }))
  let ask = within(screen.getByRole('alertdialog', { name: of(T.deleteTitle, GITHUB) }))
  expect(did).toEqual([])
  await userEvent.click(ask.getByRole('button', { name: en.common.delete }))
  await waitFor(() => expect(screen.queryByText('github.com')).toBeNull())
  list = [LUCIA, WORK]
  await userEvent.click(screen.getByRole('button', { name: T.deleteAll }))
  ask = within(screen.getByRole('alertdialog', { name: T.deleteAllTitle }))
  await userEvent.click(ask.getByRole('button', { name: en.common.delete }))
  await waitFor(() =>
    expect(did).toEqual([
      ['remove', 'l1'],
      ['remove', 'l2']
    ])
  )
})

test('a CSV file goes into the profile new tabs open in, and says what happened', async () => {
  setBrowserPrefs({ profile: 'w1' })
  render(<PasswordsSection />)
  await screen.findByText('github.com')
  await userEvent.click(screen.getByRole('button', { name: T.import }))
  await waitFor(() => expect(said).toHaveBeenCalled())
  expect(did).toEqual([['import', 'w1']])
  expect(said).toHaveBeenCalledWith(T.imported.replace('{{n}}', '3'), {
    description: T.skipped
      .replace('{{same}}', '1')
      .replace('{{other}}', '2')
      .replace('{{bad}}', '0')
  })
  await userEvent.click(screen.getByRole('button', { name: T.export }))
  await waitFor(() => expect(did).toContainEqual(['export']))
})

test('offers can be turned off, and a site left alone can be asked about again', async () => {
  settings = { offer: true, never: ['https://bank.com'], sync: false }
  render(<PasswordsSection />)
  await userEvent.click(
    await screen.findByRole('button', { name: T.askAgain.replace('{{site}}', 'bank.com') })
  )
  await waitFor(() => expect(screen.queryByText('bank.com')).toBeNull())
  await userEvent.click(screen.getByRole('switch', { name: T.offer }))
  await waitFor(() => expect(screen.getByRole('switch', { name: T.offer })).not.toBeChecked())
  expect(did).toEqual([
    ['offer', 'https://bank.com', true],
    ['offer', null, false]
  ])
})

test('sync is off until turned on, which needs sync set up on this device', async () => {
  const { unmount } = render(<PasswordsSection />)
  const toggle = await screen.findByRole('switch', { name: T.sync })
  expect(toggle).not.toBeChecked()
  expect(toggle).toBeDisabled()
  expect(screen.getByText(en.market.syncOff)).toBeInTheDocument()
  unmount()
  useSync.setState({ status: { signedIn: true, deviceReady: true } as never })
  render(<PasswordsSection />)
  await userEvent.click(await screen.findByRole('switch', { name: T.sync }))
  await waitFor(() => expect(screen.getByRole('switch', { name: T.sync })).toBeChecked())
  expect(did).toEqual([['sync', true]])
})

test('a long list is searched, and shows only its first rows', async () => {
  list = Array.from({ length: 130 }, (_, i) => ({
    ...LUCIA,
    id: `x${i}`,
    origin: `https://site${i}.com`
  }))
  render(<PasswordsSection />)
  const rows = await screen.findByRole('list', { name: T.saved })
  await waitFor(() => expect(within(rows).getAllByRole('listitem')).toHaveLength(100))
  expect(screen.getByText(en.browser.import.more.replace('{{n}}', '30'))).toBeInTheDocument()
  await userEvent.type(screen.getByRole('searchbox', { name: T.search }), 'SITE129')
  await waitFor(() => expect(within(rows).getAllByRole('listitem')).toHaveLength(1))
})
