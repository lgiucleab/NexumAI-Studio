/** Tests for the accounts list box: its roles, the one Tab stop, and keyboard picking. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import '../../i18n'
import type { Account } from '../../lib/api'
import { switchTargets } from '../chat/switchTargets'
import { AccountListBox } from './AccountListBox'

const acc = (id: string, client: Account['client'], name: string): Account => ({
  id,
  client,
  name,
  color: '#d97757',
  configDir: null,
  icon: null,
  createdAt: 1
})
const signedIn = { signedIn: true, method: null }
// Claude · Work is this chat, Codex is signed out, Claude · Personal and OpenCode can take it.
const targets = switchTargets(
  [
    acc('cw', 'claude', 'Work'),
    acc('cp', 'claude', 'Personal'),
    acc('xw', 'codex', 'Work'),
    acc('ow', 'open_code', 'Home')
  ],
  { cw: signedIn, cp: signedIn, xw: { signedIn: false, method: null }, ow: 'unknown' },
  'cw'
)

test('groups rows by provider and marks the current account selected', () => {
  render(<AccountListBox targets={targets} onSelect={vi.fn()} />)
  expect(screen.getByRole('listbox')).toBeInTheDocument()
  expect(screen.getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual([
    'Claude',
    'Codex',
    'OpenCode'
  ])
  expect(screen.getByRole('option', { name: /Claude · Work/ })).toHaveAttribute(
    'aria-selected',
    'true'
  )
})

test('arrow keys skip rows that cannot be picked, and Enter picks', async () => {
  const onSelect = vi.fn()
  render(<AccountListBox targets={targets} onSelect={onSelect} />)
  await userEvent.tab()
  expect(screen.getByRole('option', { name: /Claude · Work/ })).toHaveFocus()
  await userEvent.keyboard('{ArrowDown}')
  expect(screen.getByRole('option', { name: /Claude · Personal/ })).toHaveFocus()
  await userEvent.keyboard('{ArrowDown}')
  // Codex · Work can't take the chat, so focus goes on to OpenCode.
  expect(screen.getByRole('option', { name: /OpenCode · Home/ })).toHaveFocus()
  await userEvent.keyboard('{Enter}')
  expect(onSelect).toHaveBeenCalledWith('ow')
  await userEvent.keyboard('{Home}')
  await userEvent.keyboard(' ')
  // The current account is no pick.
  expect(onSelect).toHaveBeenCalledTimes(1)
})
