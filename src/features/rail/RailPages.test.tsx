/** Tests for the rail pages (spec 4.5): Teams, Compare and Activity in Orca's page frame, and Esc. */
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Team } from '../../lib/api'

vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }))

const { default: en } = await import('../../i18n/en.json')
const { useApp, initialState } = await import('../../stores/app')
const { TooltipProvider } = await import('../../components/ui/tooltip')
const { account, project, session } = await import('../panes/testing')
const { RailPages } = await import('./RailPages')

const team = (id: string, name: string, extra: Partial<Team> = {}): Team => ({
  id,
  projectId: 'p1',
  name,
  auto: true,
  maxRounds: 3,
  reviews: 1,
  createdAt: 1,
  agents: [
    { role: 'planner', sessionId: `${id}-pl` },
    { role: 'builder', sessionId: `${id}-bu` },
    { role: 'reviewer', sessionId: `${id}-re` }
  ],
  handovers: [],
  ...extra
})
const second = { ...account, id: 'a2', name: 'Personal' }
const startCompare = vi.fn(async () => true)
const openTeam = vi.fn()

beforeEach(() => {
  startCompare.mockClear()
  openTeam.mockClear()
  useApp.setState({
    ...initialState,
    ready: 'ok',
    startCompare,
    openTeam,
    projects: [project],
    activeProject: 'p1',
    accounts: [account, second],
    sessions: { p1: [session('s1'), session('s2', { status: 'running', title: 'Add tests' })] },
    teams: { p1: [team('t1', 'Fix the login bug'), team('t2', 'Docs refresh')] }
  })
})

/** Shows the page the store's screen names. */
const show = (screenId: string) => {
  useApp.setState({ screen: screenId as never })
  return render(
    <TooltipProvider>
      <RailPages />
    </TooltipProvider>
  )
}

test("Teams: Orca's frame with a count, every team with its round, Open and New team", () => {
  show('teams')
  const header = screen.getByRole('banner')
  expect(header).toHaveClass('h-13')
  expect(within(header).getByRole('heading', { name: en.rail.pages.teams })).toBeInTheDocument()
  expect(within(header).getByText('2')).toBeInTheDocument()
  const row = screen.getByRole('listitem', { name: 'Fix the login bug' })
  expect(row).toHaveTextContent('review round 1 of 3')
  fireEvent.click(within(row).getByRole('button', { name: en.rail.teams.open }))
  expect(openTeam).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }))
  fireEvent.click(screen.getByRole('button', { name: en.teams.add }))
  expect(screen.getByRole('dialog', { name: en.teams.new.title })).toBeInTheDocument()
})

test('an empty page has its one button in the middle, and no search', () => {
  useApp.setState({ teams: {} })
  show('teams')
  expect(screen.queryByRole('searchbox')).toBeNull()
  const add = screen.getByRole('button', { name: en.teams.add })
  expect(screen.getByRole('banner')).not.toContainElement(add)
})

test("Compare: the page uses the app's own menus, and asks for a project only with several", () => {
  const only = show('compare')
  expect(screen.queryByRole('combobox', { name: en.rail.compare.project })).toBeNull()
  only.unmount()
  useApp.setState({ projects: [project, { ...project, id: 'p2', name: 'other' }] })
  show('compare')
  // Radix keeps a hidden one inside a form.
  expect(document.querySelector('select:not([aria-hidden])')).toBeNull()
  expect(screen.getByRole('combobox', { name: en.rail.compare.project })).toHaveTextContent(
    project.name
  )
})

test('Teams: search narrows the list', () => {
  show('teams')
  fireEvent.change(screen.getByRole('searchbox', { name: en.rail.teams.search }), {
    target: { value: 'docs' }
  })
  expect(screen.getAllByRole('listitem').map((r) => r.getAttribute('aria-label'))).toEqual([
    'Docs refresh'
  ])
})

test('Compare: the open comparison, and a new one started from the page', async () => {
  useApp.setState({ compare: { projectId: 'p1', ids: ['s1', 's2'] } })
  show('compare')
  expect(screen.getByRole('button', { name: en.rail.compare.show })).toBeInTheDocument()
  fireEvent.change(screen.getByRole('textbox', { name: en.compare.prompt }), {
    target: { value: 'Which is faster?' }
  })
  await act(async () => fireEvent.click(screen.getByRole('button', { name: en.compare.start })))
  expect(startCompare).toHaveBeenCalledWith(
    'p1',
    [
      { accountId: 'a1', model: null },
      { accountId: 'a2', model: null }
    ],
    'Which is faster?'
  )
})

test('Activity: the background work is in its Running tab', () => {
  show('activity')
  expect(screen.queryByRole('listitem', { name: 'Add tests' })).toBeNull()
  fireEvent.click(screen.getByRole('radio', { name: en.rail.filters.running }))
  expect(screen.getByRole('listitem', { name: 'Add tests' })).toBeInTheDocument()
})

test('Esc on a page goes back to the workspaces', () => {
  show('teams')
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(useApp.getState().screen).toBe('work')
})
