/**
 * Tests for the Settings page: the section nav, the profile avatar and photo
 * link, and the sections that took over the rail's old gear menu (theme,
 * language, updates, shared config and setup).
 */
import userEvent from '@testing-library/user-event'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Profile } from '../../lib/api'
import { usePolicy } from '../../lib/policy'
import type { SectionId } from '../../stores/settings'

let profile: Profile
let saved: [string, string][] = []
let editors: { id: string; name: string }[] = []
let telemetry = {
  enabled: false,
  available: true,
  blockedBy: null as string | null,
  installId: 'id-1'
}
let tracked: unknown[] = []
const cleanupRules = {
  merged: false,
  unchanged: false,
  unchangedDays: 1,
  inactive: false,
  inactiveDays: 30,
  keepIgnored: false
}
let engines: string[] = ['system']
vi.mock('../../lib/api', async (orig) => ({
  ...(await orig<object>()),
  profileGet: async () => profile,
  profileSetNames: async (fullName: string, alias: string) => {
    saved.push([fullName, alias])
    profile = { ...profile, name: fullName.trim() || null, alias: alias.trim() || null }
  },
  listEditors: async () => editors,
  browserEngines: async () => engines,
  uiSetZoom: async (level: number) => level,
  telemetryStatus: async () => telemetry,
  telemetrySet: async (enabled: boolean) => (telemetry = { ...telemetry, enabled }),
  telemetryResetId: async () => (telemetry = { ...telemetry, installId: 'id-2' }),
  telemetryTrack: async (event: unknown) => void tracked.push(event),
  cleanupGet: async () => ({ rules: cleanupRules, log: [] }),
  cleanupScan: async () => [],
  sharedConfigStatus: async () => ({ items: [], targets: [], hooks: [] }),
  syncMergeCandidates: async () => [{ kind: 'project', local: 'l', remote: 'r', name: 'nexum' }]
}))
vi.mock('@tauri-apps/api/app', () => ({ getVersion: async () => '9.8.7' }))
vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false, attach() {}, detach() {} }
}))
const { default: en } = await import('../../i18n/en.json')
const { forgetEditors } = await import('../sidebar/OpenInEditor')
const { useSettings } = await import('../../stores/settings')
const { useApp, initialState } = await import('../../stores/app')
const { useUpdates } = await import('../updates/store')
const { useSetup } = await import('../../stores/setup')
const { useHosts } = await import('../../stores/hosts')
const { TooltipProvider } = await import('../../components/ui/tooltip')
const { ProfileMenu } = await import('../sidebar/ProfileMenu')
const { SettingsWindow } = await import('./SettingsWindow')
const { initials } = await import('./sections/Profile')
const { useSync, initialSync } = await import('../../stores/sync')
const { account } = await import('../panes/testing')
const { setWidth } = await import('../../test/width')

const synced = {
  configured: true,
  signedIn: true,
  email: 'user@example.com',
  deviceReady: true,
  recoveryUnconfirmed: false,
  accountHasData: null,
  syncUrl: 'https://sync.example.dev'
}

const base: Profile = {
  name: null,
  alias: null,
  email: null,
  photo: null,
  source: 'none',
  needsSignInAgain: false
}

beforeEach(() => {
  profile = { ...base }
  forgetEditors()
  useApp.setState({ ...initialState })
  useSettings.setState({ open: true, section: 'general', profile: null })
})

/** Renders the open window on `section`. */
const page = (section: SectionId) => {
  useSettings.setState({ open: true, section })
  return render(<SettingsWindow />)
}

test('Usage, Plugins and Phone are rail pages now, not Settings sections (spec 4.5)', () => {
  page('general')
  const nav = screen.getByRole('navigation', { name: en.settings.title })
  for (const gone of [en.rail.pages.usage, en.rail.pages.plugins, en.rail.pages.phone]) {
    expect(within(nav).queryByRole('button', { name: gone })).toBeNull()
  }
})

test("lists each project under Projects; a click opens its hooks, titled by the project's name", async () => {
  const { project } = await import('../panes/testing')
  const { useHooks } = await import('../../stores/hooks')
  const load = vi.fn(async () => {})
  useHooks.setState({ load })
  useApp.setState({ projects: [project] })
  page('general')
  const nav = screen.getByRole('navigation', { name: en.settings.title })
  expect(within(nav).getByText(en.settings.projects)).toBeInTheDocument()
  await userEvent.click(within(nav).getByRole('button', { name: project.name }))
  expect(useSettings.getState()).toMatchObject({ section: 'project', projectId: 'p1' })
  expect(screen.getByRole('heading', { level: 2, name: project.name })).toBeInTheDocument()
  expect(load).toHaveBeenCalledWith('p1')
})

test('the list marks the page shown, with its icon in the accent', () => {
  page('about')
  const nav = screen.getByRole('navigation', { name: en.settings.title })
  // Getting started is the row at the foot (with its ring and count).
  expect(
    within(nav).getByRole('button', { name: new RegExp(en.onboarding.title) })
  ).toHaveTextContent(/\d+\/\d+/)
  const about = within(nav).getByRole('button', { name: en.settings.sections.about })
  expect(about).toHaveAttribute('aria-current', 'page')
  expect(about.querySelector('svg')).toHaveClass('text-primary')
  const general = within(nav).getByRole('button', { name: en.settings.sections.general })
  expect(general.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  expect(general.querySelector('svg')).not.toHaveClass('text-primary')
})

/** Types `value` in the settings search box. */
function search(value: string) {
  const box = screen.getByRole('combobox', { name: en.settings.search })
  fireEvent.change(box, { target: { value } })
  return box
}

test('search lists matching settings from every section, with their section', () => {
  page('general')
  search('font')
  const list = screen.getByRole('listbox', { name: en.settings.results })
  const options = within(list).getAllByRole('option')
  expect(options[0]).toHaveTextContent(en.settings.chat.fontFamily)
  expect(options[0]).toHaveTextContent(en.settings.sections.appearance)
  expect(options[0]).toHaveAttribute('aria-selected', 'true')
  expect(options.map((o) => o.textContent)).toContainEqual(
    expect.stringContaining(en.settings.chat.matchTerminal)
  )
  // The matched letters are bold.
  expect(options[0].querySelector('mark')).toHaveTextContent('Font')
  // The list of pages is replaced while searching.
  expect(screen.queryByRole('button', { name: en.settings.sections.general })).toBeNull()
})

test('a section name matches its section, opening it at the top', async () => {
  page('general')
  search('priv')
  const option = screen.getAllByRole('option')[0]
  expect(option).toHaveTextContent(en.settings.sections.sync)
  fireEvent.click(option)
  expect(useSettings.getState().section).toBe('sync')
})

test('arrows move through results; Enter opens the setting and tints its row', async () => {
  page('general')
  const box = search('theme')
  fireEvent.keyDown(box, { key: 'ArrowDown' })
  fireEvent.keyDown(box, { key: 'ArrowUp' })
  expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true')
  fireEvent.keyDown(box, { key: 'Enter' })
  expect(useSettings.getState().section).toBe('appearance')
  await waitFor(() =>
    expect(document.querySelector('[data-setting="appColors"]')).toHaveClass(
      'settings-target-highlight'
    )
  )
  // The search stays, so the next result is one click away.
  expect(box).toHaveValue('theme')
})

test('no match offers to clear the search; Esc clears first, then closes', () => {
  page('general')
  const box = search('kubernetes')
  expect(screen.getByRole('status')).toHaveTextContent(
    en.settings.noResults.replace('{{query}}', 'kubernetes')
  )
  // The box's ✕ has the same name; this is the one under the message.
  fireEvent.click(
    within(screen.getByRole('status').parentElement!).getByRole('button', {
      name: en.settings.clearSearch
    })
  )
  expect(box).toHaveValue('')
  expect(screen.getByRole('button', { name: en.settings.sections.about })).toBeInTheDocument()
  search('x')
  fireEvent.keyDown(box, { key: 'Escape' })
  expect(box).toHaveValue('')
  expect(useSettings.getState().open).toBe(true)
  fireEvent.keyDown(box, { key: 'Escape' })
  expect(useSettings.getState().open).toBe(false)
})

test('Settings opens with the cursor in the search box', async () => {
  page('general')
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: en.settings.search })).toHaveFocus()
  )
})

test('every search entry points at a row its section shows', async () => {
  const { SETTING_ENTRIES } = await import('./search/entries')
  // Delete account shows only when signed in to sync.
  useSync.setState({ ...initialSync, status: synced, refresh: async () => {} })
  for (const [section, entries] of Object.entries(SETTING_ENTRIES)) {
    const { unmount } = page(section as SectionId)
    // A row that opens in place makes what it holds then.
    act(() => document.querySelectorAll('details').forEach((d) => (d.open = true)))
    for (const e of entries) {
      await waitFor(() =>
        expect(
          document.querySelector(`[data-setting="${e.id}"]`),
          `${section}/${e.id}`
        ).not.toBeNull()
      )
    }
    unmount()
  }
})

test('closing the window clears the open flag', () => {
  page('general')
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  expect(useSettings.getState().open).toBe(false)
})

test('at phone width the section list is its own screen, with a back button from a section', () => {
  const original = window.matchMedia
  setWidth(375)
  try {
    page('general')
    const nav = screen.getByRole('navigation', { name: en.settings.title })
    const heading = () => screen.queryByRole('heading', { name: en.settings.sections.about })
    expect(heading()).toBeNull()
    fireEvent.click(within(nav).getByRole('button', { name: en.settings.sections.about }))
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(heading()).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: en.settings.back }))
    expect(screen.getByRole('navigation', { name: en.settings.title })).toBeInTheDocument()
    expect(heading()).toBeNull()
  } finally {
    window.matchMedia = original
  }
})

test('avatar falls back to initials', async () => {
  profile = { ...base, name: 'Ada Lovelace' }
  render(
    <TooltipProvider>
      <ProfileMenu />
    </TooltipProvider>
  )
  const avatar = screen.getByRole('button', { name: en.profileMenu.open })
  expect(await within(avatar).findByText('AL')).toBeInTheDocument()
  expect(initials(null, 'ada@example.com')).toBe('A')
  expect(initials('  ', null)).toBe('')
})

test('theme section offers system light dark', () => {
  localStorage.removeItem('nexum.theme')
  page('appearance')
  const group = screen.getByRole('radiogroup', { name: en.settings.theme })
  expect(
    within(group)
      .getAllByRole('radio')
      .map((r) => r.textContent)
  ).toEqual([en.settings.system, en.settings.light, en.settings.dark])
  // Dark is the default; picking Light applies it and moves the mark.
  expect(within(group).getByRole('radio', { name: en.settings.dark })).toHaveAttribute(
    'aria-checked',
    'true'
  )
  fireEvent.click(within(group).getByRole('radio', { name: en.settings.light }))
  expect(document.documentElement.dataset.theme).toBe('light')
  expect(within(group).getByRole('radio', { name: en.settings.light })).toHaveAttribute(
    'aria-checked',
    'true'
  )
  localStorage.removeItem('nexum.theme')
})

test('accounts: This device shows only while it needs something; copying settings opens its dialog', () => {
  const load = vi.fn(async () => {})
  const check = { installed: false, method: null, node: 'ok' as const, commands: [] }
  useSetup.setState({ load, rows: [{ account, check, status: null, state: 'steps' }] })
  page('accounts')
  expect(screen.getByRole('heading', { name: en.setup.section })).toBeInTheDocument()
  act(() => useSetup.setState({ rows: [] }))
  expect(screen.queryByRole('heading', { name: en.setup.section })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.shared.open }))
  expect(
    within(screen.getByRole('dialog', { name: en.shared.title })).getByText(en.shared.from)
  ).toBeInTheDocument()
  expect(load).toHaveBeenCalled()
})

test('about checks for updates', () => {
  const checkNow = vi.fn(async () => {})
  useUpdates.setState({ checkNow })
  page('about')
  fireEvent.click(screen.getByRole('button', { name: en.updates.menu }))
  expect(checkNow).toHaveBeenCalledWith(true)
})

test('updates section chooses the mode and shows an update that waits', () => {
  const until = new Date(2027, 0, 5).getTime()
  useUpdates.setState({ phase: 'held', until, update: { version: '0.4.0' } as never })
  page('general')
  fireEvent.click(screen.getByRole('radio', { name: en.updates.mode.check }))
  expect(JSON.parse(localStorage.getItem('nexum.updates')!)).toMatchObject({
    mode: 'check',
    wait: 0
  })
  expect(screen.getByText(en.updates.mode.checkHint)).toBeInTheDocument()
  expect(screen.getByText('Waits until January 5')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: en.updates.skipWait }))
  expect(useUpdates.getState().phase).toBe('found')
  useUpdates.setState({ phase: 'idle', update: null })
})

test('the agents update by themselves until switched off, or held back by the organization', () => {
  page('general')
  const row = () => screen.getByRole('switch', { name: en.updates.agents.title })
  expect(row()).toBeChecked()
  fireEvent.click(row())
  expect(row()).not.toBeChecked()
  expect(localStorage.getItem('nexum.updateAgents')).toBe('off')
  fireEvent.click(row())
  act(() => usePolicy.setState({ updates: 'check' }))
  expect(row()).toBeDisabled()
  expect(row()).not.toBeChecked()
  act(() => usePolicy.setState({ updates: null }))
})

test('shortcuts section: finds by keys, records, says what clashes, and sets back', async () => {
  const user = userEvent.setup()
  const api = await import('../../lib/api')
  const written = vi.spyOn(api, 'keysWrite').mockResolvedValue(undefined)
  vi.spyOn(api, 'keysRead').mockResolvedValue({ keys: {}, broken: false })
  vi.spyOn(api, 'browserKeys').mockResolvedValue(undefined)
  page('shortcuts')
  const K = en.keys
  const change = (name: string) =>
    screen.getByRole('button', { name: K.changeOf.replace('{{name}}', name) })
  const search = screen.getByRole('textbox', { name: K.search })
  await user.click(search)
  await user.keyboard('{Control>}k{/Control}')
  expect(search).toHaveValue('Ctrl+K')
  expect(screen.getAllByRole('button', { name: /^Change keys/ })).toHaveLength(1)
  await user.clear(search)
  await user.type(search, 'side chat')
  await user.click(change(K.name.sidechat))
  expect(screen.getByRole('status')).toHaveTextContent(K.press)
  await user.keyboard('{Control>}c{/Control}')
  expect(screen.getByRole('status')).toHaveTextContent(K.taken)
  await user.keyboard('{Control>}k{/Control}')
  await waitFor(() => expect(written).toHaveBeenCalledWith({ sidechat: 'CmdOrCtrl+K' }))
  expect(
    await screen.findByText(`${K.changed} · ${K.also.replace('{{names}}', K.name.jump)}`)
  ).toBeInTheDocument()
  await user.click(change(K.name.sidechat))
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('status')).toBeNull()
  await user.click(
    screen.getByRole('button', { name: K.removeOf.replace('{{name}}', K.name.sidechat) })
  )
  await waitFor(() => expect(change(K.name.sidechat)).toHaveTextContent(K.notSet))
  await user.click(screen.getByRole('button', { name: K.resetAll }))
  await waitFor(() => expect(written).toHaveBeenLastCalledWith({}))
})

test('usage section: live usage is off until turned on, then each provider has a switch', async () => {
  localStorage.removeItem('nexum.liveUsage')
  page('accounts')
  expect(screen.queryByRole('switch', { name: en.clients.cursor })).toBeNull()
  await userEvent.click(screen.getByRole('switch', { name: en.usage.live }))
  await userEvent.click(screen.getByRole('switch', { name: en.clients.cursor }))
  expect(JSON.parse(localStorage.getItem('nexum.liveUsage')!)).toEqual({
    on: true,
    off: ['cursor']
  })
  await userEvent.click(screen.getByRole('switch', { name: en.usage.live }))
})

test('sign in again link when needed', async () => {
  profile = { ...base, name: 'Ada', needsSignInAgain: true }
  page('general')
  const link = await screen.findByRole('button', { name: en.settings.profile.signInAgain })
  await act(async () => fireEvent.click(link))
  expect(useSettings.getState().section).toBe('sync')
})

test('no sign in again link otherwise', async () => {
  profile = { ...base, name: 'Ada' }
  page('general')
  expect(await screen.findByDisplayValue('Ada')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: en.settings.profile.signInAgain })).toBeNull()
})

test('sync section refreshes on mount and is seen as open until it unmounts', async () => {
  const refresh = vi.fn(async () => {})
  useSync.setState({ ...initialSync, status: synced, refresh })
  const { unmount } = page('sync')
  expect(refresh).toHaveBeenCalled()
  expect(useSync.getState().pageOpen).toBe(true)
  unmount()
  expect(useSync.getState().pageOpen).toBe(false)
})

test('a merge while the sync section is open shows it there, not in a dialog', async () => {
  useSync.setState({ ...initialSync, status: synced, refresh: async () => {} })
  page('sync')
  await act(() => useSync.getState().loadMerge())
  expect(useSync.getState().mergePairs).toHaveLength(1)
  expect(useSync.getState().dialogOpen).toBe(false)
})

test('the sync section has no Done button', () => {
  useSync.setState({ ...initialSync, status: synced, refresh: async () => {} })
  page('sync')
  expect(screen.getByRole('button', { name: en.sync.now })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: en.sync.done })).toBeNull()
})

test('accounts section lists each account and offers edit and remove', async () => {
  const removeAccount = vi.fn(async () => {})
  const other = { ...account, id: 'a2', name: 'Personal', color: '#22c55e' }
  useApp.setState({ accounts: [account, other], removeAccount })
  page('accounts')
  const list = screen.getByRole('list', { name: en.settings.accounts.title })
  const rows = within(list).getAllByRole('listitem')
  expect(rows).toHaveLength(2)
  expect(screen.getByRole('button', { name: en.accounts.add })).toBeInTheDocument()
  expect(within(rows[0]).getByText(account.name)).toBeInTheDocument()
  expect(within(rows[1]).getByText('Personal')).toBeInTheDocument()
  const menu = (name: string) =>
    fireEvent.pointerDown(screen.getByRole('button', { name: `${name} options` }), {
      button: 0,
      ctrlKey: false
    })
  menu('Personal')
  fireEvent.click(await screen.findByRole('menuitem', { name: en.accounts.remove }))
  expect(removeAccount).toHaveBeenCalledWith('a2')
  menu(account.name)
  fireEvent.click(await screen.findByRole('menuitem', { name: en.accounts.edit }))
  expect(await screen.findByRole('dialog', { name: en.accounts.editTitle })).toBeInTheDocument()
})

test('an account whose sign-in could not be checked says so and checks again', async () => {
  const refreshAccount = vi.fn(async () => {})
  const pi = { ...account, id: 'a2', client: 'pi' as const, name: 'Mine' }
  useApp.setState({ accounts: [account, pi], status: { [account.id]: 'unknown' }, refreshAccount })
  page('accounts')
  expect(screen.getByText(en.accounts.checkFailed)).toBeInTheDocument()
  // An agent with no such command is not a failed check.
  expect(
    screen.getByText(en.accounts.cantTell.replace('{{client}}', en.clients.pi))
  ).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: en.mcp.checkAgain }))
  expect(refreshAccount).toHaveBeenCalledWith(account.id)
  useApp.setState({ status: {} })
})

test('about shows the app version', async () => {
  page('about')
  expect(await screen.findAllByText(/9\.8\.7/)).toHaveLength(2)
})

test('about lists what updates, and leaves a computer at work alone', async () => {
  const list = [
    { host: { id: 'h1', name: 'devbox' }, state: 'on', helper: 'old', running: 2 },
    { host: { id: 'h2', name: 'away' }, state: 'off', helper: null, running: 0 }
  ] as never
  useHosts.setState({ list, load: async () => {} })
  useSetup.setState({
    agents: {
      claude: { client: 'claude', installed: true, version: '5.0.12', updates: true },
      gemini: { client: 'gemini', installed: true, version: '0.41.2', updates: false },
      codex: { client: 'codex', installed: false, version: null, updates: true }
    } as never
  })
  useUpdates.setState({ phase: 'package', update: null })
  page('about')
  const rows = within(screen.getByRole('region', { name: en.updates.list.title }))
    .getAllByRole('listitem')
    .map((r) => r.textContent)
  expect(rows).toEqual([
    'Claude5.0.12',
    `Gemini0.41.2 · ${en.updates.list.own}`,
    `devbox${en.ssh.oldBusy.replace('{{n}}', '2')}`,
    `${en.app.title}${en.errors.update.package}`
  ])
  useUpdates.setState({ phase: 'idle' })
  useSetup.setState({ agents: {} })
  useHosts.setState({ list: null })
})

/** Opens the Delete account dialog from Sync and privacy. */
const openDelete = async () => {
  page('sync')
  fireEvent.click(await screen.findByRole('button', { name: en.settings.deleteAccount.button }))
  return screen.findByRole('alertdialog')
}

test("delete account stays disabled until 'delete' is typed", async () => {
  useSync.setState({ ...initialSync, status: synced })
  const dialog = await openDelete()
  const confirm = within(dialog).getByRole('button', { name: en.settings.deleteAccount.confirm })
  expect(confirm).toBeDisabled()
  fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'delete' } })
  expect(confirm).toBeEnabled()
})

test('deleting calls the server and signs out', async () => {
  const del = vi.spyOn(await import('../../lib/api'), 'syncDeleteAccount').mockResolvedValue()
  const signOut = vi.spyOn(await import('../../lib/api'), 'syncSignOut')
  const status = vi
    .spyOn(await import('../../lib/api'), 'syncStatus')
    .mockResolvedValue({ ...synced, signedIn: false, email: null })
  useSync.setState({ ...initialSync, status: synced })
  const dialog = await openDelete()
  fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'delete' } })
  await act(async () =>
    fireEvent.click(within(dialog).getByRole('button', { name: en.settings.deleteAccount.confirm }))
  )
  expect(del).toHaveBeenCalled()
  expect(signOut).not.toHaveBeenCalled()
  expect(useSync.getState().status?.signedIn).toBe(false)
  expect(useSync.getState().signInNotice).toBeNull()
  del.mockRestore()
  status.mockRestore()
})

test('a failed delete shows the error and keeps the user signed in', async () => {
  const del = vi
    .spyOn(await import('../../lib/api'), 'syncDeleteAccount')
    .mockRejectedValue({ code: 'sync.network', message: '' })
  useSync.setState({ ...initialSync, status: synced })
  const dialog = await openDelete()
  fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'delete' } })
  await act(async () =>
    fireEvent.click(within(dialog).getByRole('button', { name: en.settings.deleteAccount.confirm }))
  )
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(en.errors.sync.network)
  expect(useSync.getState().status?.signedIn).toBe(true)
  del.mockRestore()
})

test('no delete row when signed out', async () => {
  useSync.setState({ ...initialSync, status: { ...synced, signedIn: false } })
  page('sync')
  await screen.findByRole('switch', { name: en.settings.privacy.share })
  expect(screen.queryByRole('button', { name: en.settings.deleteAccount.button })).toBeNull()
})

test('editor section lists editors and saves the choice', async () => {
  editors = [
    { id: 'cursor', name: 'Cursor' },
    { id: 'zed', name: 'Zed' }
  ]
  page('code')
  // Wait for the editor list to load, so the click lands on the final select.
  await screen.findAllByText('Cursor')
  // The nav also has an "Editor" button and the search box; the picker is the other combobox.
  const picker = screen
    .getAllByRole('combobox')
    .find((c) => c.getAttribute('aria-label') !== en.settings.search)!
  await userEvent.click(picker)
  await userEvent.click(await screen.findByRole('option', { name: 'Zed' }))
  expect(localStorage.getItem('nexum.editor')).toBe('zed')
})

test('ssh section turns the system ssh on and off, saved on this device', async () => {
  localStorage.removeItem('nexum.systemSsh')
  page('connections')
  const toggle = screen.getByRole('switch', { name: en.settings.ssh.system })
  expect(toggle).not.toBeChecked()
  await userEvent.click(toggle)
  expect(toggle).toBeChecked()
  expect(localStorage.getItem('nexum.systemSsh')).toBe('true')
  await userEvent.click(toggle)
  expect(localStorage.getItem('nexum.systemSsh')).toBe('false')
})

test('privacy: off by default, lists what is sent, can be turned on and the id reset', async () => {
  telemetry = { enabled: false, available: true, blockedBy: null, installId: 'id-1' }
  page('sync')
  const toggle = await screen.findByRole('switch', { name: en.settings.privacy.share })
  expect(toggle).not.toBeChecked()
  fireEvent.click(screen.getByText(en.settings.privacy.sent.title))
  expect(screen.getByText(en.settings.privacy.sent.messageSent)).toBeInTheDocument()
  expect(screen.getByText('id-1')).toBeInTheDocument()
  await userEvent.click(toggle)
  await waitFor(() => expect(toggle).toBeChecked())
  expect(telemetry.enabled).toBe(true)
  await userEvent.click(screen.getByRole('button', { name: en.settings.privacy.reset }))
  expect(await screen.findByText('id-2')).toBeInTheDocument()
})

test('privacy: blocked on this computer, the switch is off and says why', async () => {
  telemetry = { enabled: true, available: false, blockedBy: 'DO_NOT_TRACK', installId: 'id-1' }
  page('sync')
  const toggle = await screen.findByRole('switch', { name: en.settings.privacy.share })
  expect(toggle).toBeDisabled()
  expect(toggle).not.toBeChecked()
  expect(
    screen.getByText(en.settings.privacy.blocked.replace('{{name}}', 'DO_NOT_TRACK'))
  ).toBeInTheDocument()
})

test('privacy: a build without a key says usage data is not available', async () => {
  telemetry = { enabled: false, available: false, blockedBy: null, installId: 'id-1' }
  page('sync')
  expect(await screen.findByText(en.settings.privacy.noKey)).toBeInTheDocument()
})

test('a fixed-choice setting change is recorded for usage data, with no free text', async () => {
  tracked = []
  page('connections')
  await userEvent.click(screen.getByRole('switch', { name: en.settings.ssh.system }))
  expect(tracked).toContainEqual({
    event: 'setting_changed',
    properties: { setting: 'use_system_ssh', value: true }
  })
})

test("appearance: UI zoom steps by Orca's levels; Reset is off at 100%", async () => {
  localStorage.removeItem('nexum.uiZoom')
  page('appearance')
  const reset = await screen.findByRole('button', { name: en.settings.uiZoom.reset })
  expect(reset).toBeDisabled()
  expect(screen.getByText('100%')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: en.settings.uiZoom.zoomIn }))
  expect(screen.getByText('110%')).toBeInTheDocument()
  expect(reset).toBeEnabled()
  await userEvent.click(reset)
  expect(screen.getByText('100%')).toBeInTheDocument()
})

test('browser: the engine switch starts on System and keeps Chromium on this device', async () => {
  engines = ['system', 'chromium']
  localStorage.removeItem('nexum.browserEngine')
  page('appearance')
  const nav = screen.getByRole('navigation', { name: en.settings.title })
  await userEvent.click(
    await within(nav).findByRole('button', { name: en.settings.sections.browser })
  )
  expect(await screen.findByRole('radio', { name: en.settings.browser.system })).toBeChecked()
  await userEvent.click(screen.getByRole('radio', { name: en.settings.browser.chromium }))
  expect(screen.getByRole('radio', { name: en.settings.browser.chromium })).toBeChecked()
  expect(localStorage.getItem('nexum.browserEngine')).toBe('chromium')
  expect(screen.getByText(en.settings.browser.beta)).toBeInTheDocument()
  engines = ['system']
  localStorage.removeItem('nexum.browserEngine')
})

test('editor section says when no editor is found', async () => {
  editors = []
  page('code')
  expect(await screen.findByText('No code editor found on this computer.')).toBeInTheDocument()
})

test('the alias is saved on leaving its field and replaces the name at the bottom of the sidebar', async () => {
  saved = []
  profile = { ...base, name: 'Ada Lovelace' }
  page('general')
  const alias = await screen.findByRole('textbox', { name: en.settings.profile.alias })
  fireEvent.blur(alias)
  expect(saved).toEqual([]) // unchanged: nothing to save
  fireEvent.change(alias, { target: { value: 'Ada' } })
  fireEvent.blur(alias)
  expect(saved).toEqual([['Ada Lovelace', 'Ada']])
  await waitFor(() => expect(useSettings.getState().profile?.alias).toBe('Ada'))
})
