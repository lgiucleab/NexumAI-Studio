/** The chat header's gear menu (Orca's): text size steps and the width, from the chat itself. */
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'
import { chatAppearance, setChatAppearance } from '../../lib/chat-appearance'
import { ChatSettingsMenu } from './ChatSettingsMenu'

afterEach(() => localStorage.clear())

const c = en.settings.chat

test('the menu shows the text size, steps it, and picks the width', async () => {
  render(<ChatSettingsMenu />)
  await userEvent.click(screen.getByRole('button', { name: en.chat.settings }))
  expect(screen.getByText('13 px')).toBeInTheDocument()
  expect(screen.getByRole('menuitem', { name: new RegExp(c.reset) })).toHaveAttribute(
    'data-disabled'
  )
  await userEvent.click(screen.getByRole('menuitem', { name: new RegExp(c.increase) }))
  // The menu stays open while stepping.
  expect(screen.getByText('14 px')).toBeInTheDocument()
  expect(chatAppearance().fontSize).toBe(14)
  await userEvent.click(screen.getByRole('menuitemradio', { name: c.full }))
  expect(chatAppearance().width).toBe('full')
})

test('with Match terminal interface the size items are off', async () => {
  act(() => setChatAppearance({ matchTerminal: true }))
  render(<ChatSettingsMenu />)
  await userEvent.click(screen.getByRole('button', { name: en.chat.settings }))
  expect(screen.getByRole('menuitem', { name: new RegExp(c.increase) })).toHaveAttribute(
    'data-disabled'
  )
  expect(screen.getByText(c.terminalControlled)).toBeInTheDocument()
})
