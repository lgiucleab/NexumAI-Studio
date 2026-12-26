/** Tests for Settings → Chat: the writing model. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

vi.mock('../../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false, attach() {}, detach() {} }
}))
const { useApp } = await import('../../../stores/app')
const { useChatPrefs, setChatPrefs } = await import('../../../lib/chat-prefs')
const { ChatSection } = await import('./Chat')
const { account } = await import('../../panes/testing')
const { default: en } = await import('../../../i18n/en.json')

test('the writing model is the chat’s own until another account’s model is picked', async () => {
  useApp.setState({ accounts: [account] })
  render(<ChatSection />)
  const box = screen.getByRole('combobox', { name: en.settings.chat.writer })
  expect(box).toHaveTextContent(en.settings.chat.writerOwn)
  await userEvent.click(box)
  await userEvent.click(await screen.findByRole('option', { name: /Haiku 5\.5/ }))
  expect(useChatPrefs.getState().writer).toEqual({
    accountId: account.id,
    model: 'claude-haiku-5-5'
  })
  await userEvent.click(box)
  await userEvent.click(await screen.findByRole('option', { name: en.settings.chat.writerOwn }))
  expect(useChatPrefs.getState().writer).toBeNull()
  // One whose account was removed counts as none.
  setChatPrefs({ writer: { accountId: 'gone', model: null } })
  expect(await screen.findByText(en.settings.chat.writerOwn)).toBeInTheDocument()
})
