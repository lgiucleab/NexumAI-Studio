/**
 * Tests for the app rail (spec step 4.1, Orca's `components/app-rail/`): the
 * 40 px column of page buttons at the window's left edge, with Workspaces, a
 * "More" menu for the pages kept in Settings, and Settings and the profile
 * menu at its foot.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'

vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }))

const { default: en } = await import('../../i18n/en.json')
const { useApp, initialState } = await import('../../stores/app')
const { useSettings } = await import('../../stores/settings')
const { TooltipProvider } = await import('../../components/ui/tooltip')
const { AppRail } = await import('./AppRail')

beforeEach(() => {
  useApp.setState({ ...initialState, ready: 'ok', screen: 'review' })
  useSettings.setState({ open: false, section: 'profile' })
})

/** Renders the rail. */
const rail = () =>
  render(
    <TooltipProvider>
      <AppRail />
    </TooltipProvider>
  )

test('the rail is a 40 px navigation column', () => {
  rail()
  expect(screen.getByRole('navigation', { name: en.rail.label })).toHaveClass('w-10')
})

test('Workspaces shows the work screen and is marked current there', () => {
  rail()
  const button = screen.getByRole('button', { name: en.rail.workspaces })
  expect(button).not.toHaveAttribute('aria-current')
  fireEvent.click(button)
  expect(useApp.getState().screen).toBe('work')
  expect(screen.getByRole('button', { name: en.rail.workspaces })).toHaveAttribute(
    'aria-current',
    'page'
  )
})

test('Settings opens the Settings window, and the profile menu sits at the foot', () => {
  rail()
  fireEvent.click(screen.getByRole('button', { name: en.settings.title }))
  expect(useSettings.getState().open).toBe(true)
  expect(screen.getByRole('button', { name: en.profileMenu.open })).toBeInTheDocument()
})

test('More opens the pages kept in Settings: usage and limits, plugins, phone', async () => {
  rail()
  const more = screen.getByRole('button', { name: en.rail.more })
  fireEvent.pointerDown(more, { button: 0, pointerType: 'mouse' })
  fireEvent.click(await screen.findByRole('menuitem', { name: en.settings.sections.plugins }))
  expect(useSettings.getState()).toMatchObject({ open: true, section: 'plugins' })
})
