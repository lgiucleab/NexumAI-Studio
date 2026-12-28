/** Settings → Accounts: which accounts chats may move to when a limit is reached. */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'
import '../../../i18n'
import en from '../../../i18n/en.json'
import type { Account } from '../../../lib/api'
import { usePolicy } from '../../../lib/policy'
import { saved, useChatPrefs } from '../../../lib/chat-prefs'
import { CanBeUsed, SwitchAccounts } from './AccountSwitching'

const a = en.settings.accounts

beforeEach(() => {
  localStorage.clear()
  useChatPrefs.setState({ switches: ['claude', 'codex'], notUsed: [] })
})

test('both are kept when turned off', () => {
  render(
    <>
      <CanBeUsed account={{ id: 'x', name: 'Work', client: 'claude' } as Account} />
      <SwitchAccounts client="claude" />
    </>
  )
  const used = screen.getByRole('switch', { name: `Work: ${a.canBeUsed}` })
  const all = screen.getByRole('switch', { name: `Claude: ${a.switch}` })
  expect(used).toBeChecked()
  expect(all).toBeChecked()
  fireEvent.click(used)
  expect(used).not.toBeChecked()
  fireEvent.click(all)
  expect(used).toBeDisabled()
  expect(JSON.parse(localStorage.getItem('nexum.chatPrefs')!)).toMatchObject({
    switches: ['codex'],
    notUsed: ['x']
  })
})

test('chats move by themselves only between Codex accounts until the user says so', () => {
  expect(saved().switches).toEqual(['codex'])
  // What versions up to 0.3.0 kept: only what was turned off.
  localStorage.setItem('nexum.chatPrefs', '{"noSwitch":[]}')
  expect(saved().switches).toEqual(['codex'])
  localStorage.setItem('nexum.chatPrefs', '{"noSwitch":["codex"]}')
  expect(saved().switches).toEqual([])
  localStorage.setItem('nexum.chatPrefs', '{"noSwitch":["codex"],"switches":["claude"]}')
  expect(saved().switches).toEqual(['claude'])
})

test('off and locked when the organization forbids it, saying who did', () => {
  usePolicy.setState({ denied: ['autoAccountSwitch'], organization: 'Acme' })
  render(<SwitchAccounts client="claude" />)
  const all = screen.getByRole('switch', { name: `Claude: ${a.switch}` })
  expect(all).toBeDisabled()
  expect(all).not.toBeChecked()
  expect(screen.getByText('Set by Acme')).toBeInTheDocument()
  usePolicy.setState({ denied: [], organization: null })
})
