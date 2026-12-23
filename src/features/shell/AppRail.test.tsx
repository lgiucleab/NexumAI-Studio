/**
 * Tests for the app rail (spec step 4.1, Orca's `components/app-rail/`): the
 * 40 px column of page buttons at the window's left edge, with Workspaces, a
 * "More" menu for the pages kept in Settings, and Settings and the profile
 * menu at its foot.
 */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'

vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }))

const { default: en } = await import('../../i18n/en.json')
const { useApp, initialState } = await import('../../stores/app')
const { useSettings } = await import('../../stores/settings')
const { TooltipProvider } = await import('../../components/ui/tooltip')
const { AppRail } = await import('./AppRail')

beforeEach(() => {
  localStorage.clear()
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

test('the pinned pages follow Workspaces, in order, and open as the current page', () => {
  rail()
  const nav = screen.getByRole('navigation', { name: en.rail.label })
  const labels = within(nav)
    .getAllByRole('button')
    .map((b) => b.getAttribute('aria-label'))
  expect(labels.slice(0, 7)).toEqual([
    en.rail.workspaces,
    en.rail.pages.activity,
    en.rail.pages.tasks,
    en.rail.pages.automations,
    en.rail.pages.compare,
    en.rail.pages.teams,
    en.rail.more
  ])
  fireEvent.click(screen.getByRole('button', { name: en.rail.pages.teams }))
  expect(useApp.getState().screen).toBe('teams')
  expect(screen.getByRole('button', { name: en.rail.pages.teams })).toHaveAttribute(
    'aria-current',
    'page'
  )
})

test('More lists the pages not pinned and opens them', async () => {
  rail()
  fireEvent.pointerDown(screen.getByRole('button', { name: en.rail.more }), {
    button: 0,
    pointerType: 'mouse'
  })
  const items = (await screen.findAllByRole('menuitem')).map((i) => i.textContent)
  expect(items).toEqual([
    en.rail.pages.bots,
    en.rail.pages.usage,
    en.rail.pages.plugins,
    en.rail.pages.skills,
    en.rail.pages.phone,
    en.rail.customize
  ])
  fireEvent.click(screen.getByRole('menuitem', { name: en.rail.pages.plugins }))
  expect(useApp.getState().screen).toBe('plugins')
  expect(useSettings.getState().open).toBe(false)
})

test('Customize pins a page to the rail and keeps the menu open', async () => {
  rail()
  fireEvent.pointerDown(screen.getByRole('button', { name: en.rail.more }), {
    button: 0,
    pointerType: 'mouse'
  })
  const customize = await screen.findByRole('menuitem', { name: en.rail.customize })
  fireEvent.keyDown(customize, { key: 'ArrowRight' })
  const skills = await screen.findByRole('menuitemcheckbox', { name: en.rail.pages.skills })
  expect(skills).toHaveAttribute('aria-checked', 'false')
  fireEvent.click(skills)
  expect(screen.getByRole('menuitemcheckbox', { name: en.rail.pages.skills })).toHaveAttribute(
    'aria-checked',
    'true'
  )
  // The open menu hides the rest of the page from the accessibility tree.
  expect(
    screen.getByRole('button', { name: en.rail.pages.skills, hidden: true })
  ).toBeInTheDocument()
})
