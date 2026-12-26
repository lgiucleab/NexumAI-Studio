/** Tests for the sign-in dialog: Claude through the browser, the others in a terminal, and the toast. */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Account } from '../../lib/api'
import { successToasts } from '../../test/toasts'

vi.mock('../../components/LazyTerminal', () => ({
  Terminal: () => <div data-testid="terminal" />
}))
/** The browser sign-in: it waits until a test answers, and what stops it. */
const signInRun = vi.fn<(id: string) => Promise<boolean>>()
const signInStop = vi.fn(async (_id: string) => {})
vi.mock('../../lib/api', async (original) => ({
  ...(await original<object>()),
  accountsSignIn: (id: string) => signInRun(id),
  accountsSignInStop: (id: string) => signInStop(id)
}))
await import('../../i18n')
const { SignInDialog } = await import('./SignInDialog')
const { useApp } = await import('../../stores/app')

const account: Account = {
  id: 'a1',
  client: 'codex',
  name: 'Work',
  color: '#000',
  configDir: null,
  icon: null,
  createdAt: 1
}

/** Closes the dialog after the CLI left the account `signedIn` (or not). */
async function signIn(signedIn: boolean, before: boolean) {
  useApp.setState({
    status: { a1: { signedIn: before, method: null } },
    refreshAccount: async () => useApp.setState({ status: { a1: { signedIn, method: null } } })
  })
  const onClose = vi.fn()
  render(<SignInDialog account={account} onClose={onClose} />)
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  await vi.waitFor(() => expect(onClose).toHaveBeenCalled())
}

beforeEach(() => {
  vi.restoreAllMocks()
  signInStop.mockReset().mockResolvedValue()
  signInRun.mockReset().mockReturnValue(new Promise(() => {}))
})

test('a sign-in that worked says so', async () => {
  await signIn(true, false)
  await vi.waitFor(() => expect(successToasts()).toContain('Signed in to Codex'))
})

test('closing without signing in, or when already signed in, says nothing', async () => {
  const before = successToasts().length
  await signIn(false, false)
  await signIn(true, true)
  await new Promise((r) => setTimeout(r, 0))
  expect(successToasts()).toHaveLength(before)
})

/** A Claude account of this computer. */
const claude: Account = { ...account, client: 'claude' }

/** Opens the dialog for a Claude account that is signed out. */
function openClaude(of: Account = claude) {
  useApp.setState({
    status: { a1: { signedIn: false, method: null } },
    refreshAccount: async () =>
      useApp.setState({ status: { a1: { signedIn: true, method: null } } })
  })
  const onClose = vi.fn()
  const view = render(<SignInDialog account={of} onClose={onClose} />)
  return { onClose, ...view }
}

test('Claude signs in through the browser, and the window closes by itself', async () => {
  signInRun.mockResolvedValueOnce(true)
  const { onClose } = openClaude()
  expect(screen.getByText('Waiting for you to finish in the browser')).toBeTruthy()
  await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  expect(signInRun).toHaveBeenCalledExactlyOnceWith('a1')
  await vi.waitFor(() => expect(successToasts()).toContain('Signed in to Claude'))
})

test('a sign-in that did not finish can be tried again', async () => {
  signInRun.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('no CLI'))
  const { onClose } = openClaude()
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
  expect(screen.queryByText('The sign-in did not finish')).toBeNull()
  expect(await screen.findByText('The sign-in did not finish')).toBeTruthy()
  expect(signInRun).toHaveBeenCalledTimes(2)
  expect(onClose).not.toHaveBeenCalled()
})

test('Cancel stops the sign-in', async () => {
  const { onClose, unmount } = openClaude()
  await vi.waitFor(() => expect(signInRun).toHaveBeenCalledOnce())
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(onClose).toHaveBeenCalledOnce()
  unmount()
  expect(signInStop).toHaveBeenCalledExactlyOnceWith('a1')
})

test('the terminal takes over when asked', async () => {
  openClaude()
  await vi.waitFor(() => expect(signInRun).toHaveBeenCalledOnce())
  fireEvent.click(screen.getByRole('button', { name: 'Use the terminal instead' }))
  expect(signInStop).toHaveBeenCalledExactlyOnceWith('a1')
  expect(screen.getByTestId('terminal')).toBeTruthy()
})

test('other agents and other computers sign in in the terminal', () => {
  openClaude(account).unmount()
  const there = '/nexum-ssh/0190a0a0-0000-7000-8000-000000000001/home/me'
  openClaude({ ...claude, configDir: there })
  expect(screen.getByTestId('terminal')).toBeTruthy()
  expect(signInRun).not.toHaveBeenCalled()
})
