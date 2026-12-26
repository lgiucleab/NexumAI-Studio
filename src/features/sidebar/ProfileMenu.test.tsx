/** Tests for the sidebar's profile button and menu, and Settings › Accounts (the old rail's job). */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'

vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false, attach() {}, detach() {} }
}))
const { useApp, initialState } = await import('../../stores/app')
const { TooltipProvider } = await import('../../components/ui/tooltip')
const { ProfileMenu } = await import('./ProfileMenu')
const { AccountsSection } = await import('../settings/sections/Accounts')
const { AboutSection } = await import('../settings/sections/About')
const { account } = await import('../panes/testing')
const { default: en } = await import('../../i18n/en.json')
const { useSettings } = await import('../../stores/settings')
const { useSetup } = await import('../../stores/setup')
// Settings › Accounts loads "This device" on mount; the CLI checks aren't part of these tests.
useSetup.setState({ load: async () => {} })
const { LANGUAGES, NATIVE_NAMES } = await import('../../i18n')

beforeEach(() => useApp.setState({ ...initialState, accounts: [account] }))

/** Opens a Radix dropdown the way a mouse does. */
const press = (el: HTMLElement) => fireEvent.pointerDown(el, { button: 0, ctrlKey: false })

test("the profile button shows the user's name and opens Settings from its menu", async () => {
  useSettings.setState({
    open: false,
    section: 'about',
    profile: {
      name: 'Ada Lovelace',
      alias: 'Ada',
      email: null,
      photo: null,
      source: 'own',
      needsSignInAgain: false
    },
    loadProfile: async () => {}
  })
  render(<ProfileMenu />)
  const button = screen.getByRole('button', { name: en.profileMenu.open })
  expect(button).toHaveTextContent('Ada')
  expect(button).not.toHaveTextContent('Lovelace')
  press(button)
  fireEvent.click(await screen.findByRole('menuitem', { name: /Settings/ }))
  expect(useSettings.getState().open).toBe(true)
})

test('the menu holds only the main items; the rest lives in Settings', async () => {
  useSettings.setState({ open: false, loadProfile: async () => {} })
  render(<ProfileMenu />)
  press(screen.getByRole('button', { name: en.profileMenu.open }))
  await screen.findByRole('menuitem', { name: /Settings/ })
  for (const kept of [
    en.profileMenu.usage,
    en.settings.sections.language,
    en.profileMenu.help,
    en.profileMenu.feedback
  ]) {
    expect(screen.getByRole('menuitem', { name: kept })).toBeInTheDocument()
  }
  for (const gone of [en.rail.pages.plugins, en.profileMenu.more]) {
    expect(screen.queryByRole('menuitem', { name: gone })).toBeNull()
  }
})

test('the Language submenu lists System and every language by its own name', async () => {
  useSettings.setState({ open: false, loadProfile: async () => {} })
  render(<ProfileMenu />)
  press(screen.getByRole('button', { name: en.profileMenu.open }))
  const sub = await screen.findByRole('menuitem', { name: en.settings.sections.language })
  fireEvent.keyDown(sub, { key: 'ArrowRight' })
  await screen.findByRole('menuitemradio', { name: en.settings.languageSystem })
  for (const l of LANGUAGES) {
    expect(screen.getByRole('menuitemradio', { name: NATIVE_NAMES[l] })).toBeInTheDocument()
  }
})

test('Settings › About links to the docs, problem reports and release notes', () => {
  render(<AboutSection />)
  for (const name of [
    en.profileMenu.docs,
    en.profileMenu.reportProblem,
    en.profileMenu.releaseNotes
  ]) {
    expect(screen.getByRole('button', { name })).toBeInTheDocument()
  }
})

test('⌘, opens Settings', () => {
  useSettings.setState({ open: false, loadProfile: async () => {} })
  render(<ProfileMenu />)
  fireEvent.keyDown(document, { key: ',', metaKey: true, ctrlKey: true })
  expect(useSettings.getState().open).toBe(true)
})

test('an account without a login here offers Sign in in Settings › Accounts', () => {
  // A synced account arrives with no login on this device.
  useApp.setState({ status: { a1: { signedIn: false, method: null } } })
  render(
    <TooltipProvider>
      <AccountsSection />
    </TooltipProvider>
  )
  expect(screen.getByText(en.accounts.signedOut)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: en.accounts.signIn })).toBeInTheDocument()
})

test('an account with no limits reading yet does not claim 0%', () => {
  useApp.setState({ status: { a1: { signedIn: true, method: null } }, usage: { a1: null } })
  render(
    <TooltipProvider>
      <AccountsSection />
    </TooltipProvider>
  )
  expect(screen.queryAllByText(/0%/)).toHaveLength(0)
})

test('Usage opens the Usage rail page (spec 4.5)', async () => {
  useSettings.setState({ open: false, loadProfile: async () => {} })
  render(<ProfileMenu />)
  press(screen.getByRole('button', { name: en.profileMenu.open }))
  fireEvent.click(await screen.findByRole('menuitem', { name: en.profileMenu.usage }))
  expect(useApp.getState().screen).toBe('usage')
  expect(useSettings.getState().open).toBe(false)
})

test('with personal details hidden the email is not in the page until it is clicked', async () => {
  const { setHidePersonal } = await import('../../lib/privacy')
  useSettings.setState({
    profile: {
      name: null,
      alias: null,
      email: 'ada@example.com',
      photo: null,
      source: 'own',
      needsSignInAgain: false
    },
    loadProfile: async () => {}
  })
  act(() => setHidePersonal(true))
  render(<ProfileMenu />)
  press(screen.getByRole('button', { name: en.profileMenu.open }))
  const dots = await screen.findByRole('button', { name: en.settings.privacy.reveal })
  expect(document.body.innerHTML).not.toContain('ada@example.com')
  fireEvent.click(dots)
  expect(screen.getByText('ada@example.com')).toBeInTheDocument()
  // Hiding again covers what was clicked open.
  act(() => setHidePersonal(true))
  expect(document.body.innerHTML).not.toContain('ada@example.com')
  act(() => setHidePersonal(false))
  expect(screen.getAllByText('ada@example.com').length).toBeGreaterThan(0)
})
