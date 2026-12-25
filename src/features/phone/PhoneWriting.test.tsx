/** Tests for the chat's "Writing on your phone…" line. */
import { act, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import en from '../../i18n/en.json'

let say: (e: { payload: { id: string; on: boolean } }) => void
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (_: string, f: typeof say) => {
    say = f
    return () => {}
  }
}))

const { PhoneWriting } = await import('./PhoneWriting')

test('shows while the phone writes in this chat, not in another', async () => {
  render(<PhoneWriting sessionId="a" />)
  act(() => say({ payload: { id: 'b', on: true } }))
  expect(screen.queryByText(en.phone.writing)).toBeNull()
  act(() => say({ payload: { id: 'a', on: true } }))
  expect(screen.getByRole('status')).toHaveTextContent(en.phone.writing)
  act(() => say({ payload: { id: 'b', on: false } }))
  expect(screen.getByText(en.phone.writing)).toBeInTheDocument()
  act(() => say({ payload: { id: 'a', on: false } }))
  expect(screen.queryByText(en.phone.writing)).toBeNull()
})
