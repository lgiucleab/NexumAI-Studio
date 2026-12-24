/** Settings → Appearance, the chat's text: Orca's Chat UI group, its controls kept on this device, Match terminal and Reset. */
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import '../../../i18n'
import en from '../../../i18n/en.json'
import { chatAppearance } from '../../../lib/chat-appearance'

vi.mock('../../../lib/api', async (orig) => ({
  ...(await orig<object>()),
  systemFonts: async () => ['Arial', 'Inter', 'Menlo']
}))
const { ChatLook, ChatTextSize } = await import('./ChatLook')

afterEach(() => localStorage.clear())

const c = en.settings.chat
/** The size's row and the others. */
const Look = () => (
  <>
    <ChatTextSize />
    <ChatLook />
  </>
)

test("the rows in Orca's order, with its defaults", async () => {
  render(<Look />)
  expect(screen.getByRole('switch', { name: c.matchTerminal })).not.toBeChecked()
  expect(screen.getByRole('slider', { name: c.contrast })).toHaveAttribute('aria-valuenow', '100')
  expect(screen.getByRole('combobox', { name: c.fontFamily })).toHaveAttribute(
    'placeholder',
    c.sameAsInterface
  )
  expect(screen.getByRole('spinbutton', { name: c.size })).toHaveValue(13)
  expect(screen.getByRole('spinbutton', { name: c.codeTextSize })).toHaveValue(12)
  expect(screen.getByRole('spinbutton', { name: c.lineHeight })).toHaveValue(1.5)
  expect(screen.getByRole('radio', { name: c.comfortable })).toHaveAttribute('aria-checked', 'true')
  // The installed fonts are offered as suggestions.
  const list = document.getElementById(
    screen.getByRole('combobox', { name: c.fontFamily }).getAttribute('list')!
  )!
  await screen.findByText('', { selector: 'option[value="Inter"]' })
  expect([...list.querySelectorAll('option')].map((o) => o.value)).toEqual([
    'Arial',
    'Inter',
    'Menlo'
  ])
})

test('changes are kept in range and saved; Reset restores the defaults', () => {
  render(<Look />)
  const text = screen.getByRole('spinbutton', { name: c.size })
  fireEvent.change(text, { target: { value: '40' } })
  fireEvent.blur(text)
  expect(chatAppearance().fontSize).toBe(28)
  fireEvent.click(screen.getByRole('radio', { name: c.wide }))
  expect(chatAppearance().width).toBe('wide')
  const font = screen.getByRole('combobox', { name: c.fontFamily })
  fireEvent.change(font, { target: { value: 'Inter' } })
  fireEvent.blur(font)
  expect(chatAppearance().fontFamily).toBe('Inter')
  fireEvent.click(screen.getByRole('button', { name: c.reset }))
  expect(chatAppearance()).toMatchObject({ fontSize: 13, width: 'comfortable', fontFamily: '' })
  expect(text).toHaveValue(13)
})

test('Match terminal interface sets font, sizes and contrast by the terminal', () => {
  render(<Look />)
  act(() => screen.getByRole('switch', { name: c.matchTerminal }).click())
  expect(chatAppearance().matchTerminal).toBe(true)
  for (const name of [c.size, c.codeTextSize]) {
    expect(screen.getByRole('spinbutton', { name })).toBeDisabled()
  }
  expect(screen.getByRole('combobox', { name: c.fontFamily })).toBeDisabled()
  expect(screen.getAllByText(c.terminalControlled).length).toBeGreaterThan(0)
  // Line height and width stay the user's.
  expect(screen.getByRole('spinbutton', { name: c.lineHeight })).toBeEnabled()
  expect(
    within(screen.getByRole('radiogroup', { name: c.width })).getAllByRole('radio')[0]
  ).toBeEnabled()
})
