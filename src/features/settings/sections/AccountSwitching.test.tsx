/** Settings → Accounts: which accounts chats may move to when a limit is reached. */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'
import '../../../i18n'
import en from '../../../i18n/en.json'
import type { Account } from '../../../lib/api'
import { useChatPrefs } from '../../../lib/chat-prefs'
import { CanBeUsed, SwitchAccounts } from './AccountSwitching'

const a = en.settings.accounts

beforeEach(() => {
  localStorage.clear()
  useChatPrefs.setState({ noSwitch: [], notUsed: [] })
})

test('both are on by default and kept when turned off', () => {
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
    noSwitch: ['claude'],
    notUsed: ['x']
  })
})
