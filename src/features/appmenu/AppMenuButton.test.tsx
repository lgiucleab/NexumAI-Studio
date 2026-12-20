/** Tests for the ≡ menu (Windows and Linux): the five menus, and an item that runs. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'

const { setBar, useBar } = await import('../statusbar/prefs')
const { AppMenuButton } = await import('./AppMenuButton')
const { TooltipProvider } = await import('../../components/ui/tooltip')

test('≡ lists File to Help; View › Appearance › Show Status Bar hides the bar', async () => {
  setBar({ visible: true })
  const user = userEvent.setup()
  render(
    <TooltipProvider>
      <AppMenuButton />
    </TooltipProvider>
  )
  const trigger = screen.getByRole('button', { name: 'Application menu' })
  trigger.focus()
  await user.keyboard('{Enter}')
  const tops = screen.getAllByRole('menuitem').map((i) => i.textContent)
  expect(tops).toEqual(['File', 'Edit', 'View', 'Window', 'Help'])
  screen.getByRole('menuitem', { name: 'View' }).focus()
  await user.keyboard('{ArrowRight}')
  expect(await screen.findByRole('menuitem', { name: /Open Jump Palette/ })).toHaveTextContent(
    'Ctrl+K'
  )
  screen.getByRole('menuitem', { name: 'Appearance' }).focus()
  await user.keyboard('{ArrowRight}')
  const check = await screen.findByRole('menuitemcheckbox', { name: 'Show Status Bar' })
  expect(check).toHaveAttribute('aria-checked', 'true')
  check.focus()
  await user.keyboard('{Enter}')
  expect(useBar.getState().visible).toBe(false)
})
