/** Tests for the question asked before another agent goes on with a chat. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { SwitchDialog } from './SwitchDialog'
import en from '../../i18n/en.json'

test('it stays in the chat unless a new one is picked; Cancel does nothing', async () => {
  const [onGo, onClose] = [vi.fn(), vi.fn()]
  const ask = () => render(<SwitchDialog from="claude" to="codex" onGo={onGo} onClose={onClose} />)
  const { unmount } = ask()
  await userEvent.click(screen.getByRole('button', { name: en.chat.switch.go }))
  expect(onGo).toHaveBeenLastCalledWith(true)
  unmount()
  ask()
  await userEvent.click(screen.getByRole('radio', { name: en.chat.switch.fresh }))
  await userEvent.click(screen.getByRole('button', { name: en.chat.switch.go }))
  expect(onGo).toHaveBeenLastCalledWith(false)
  await userEvent.click(screen.getByRole('button', { name: en.common.cancel }))
  expect(onGo).toHaveBeenCalledTimes(2)
  expect(onClose).toHaveBeenCalledTimes(3)
})
