/** Tests for the sign-in dialog's result toast (Orca: "Signed in to Codex"). */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Account } from '../../lib/api'
import { successToasts } from '../../test/toasts'

vi.mock('../../components/LazyTerminal', () => ({ Terminal: () => null }))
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
