/** Tests for the getting-started row in the sidebar, its checklist dialog, and Settings' row. */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'
import type { Account, Project } from '../../lib/api'

vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false, attach() {}, detach() {} }
}))
const { useApp, initialState } = await import('../../stores/app')
const { useSync } = await import('../../stores/sync')
const { HIDDEN_KEY } = await import('./checklist')
const { GettingStartedRow, GettingStartedFooter } = await import('./GettingStarted')

const o = en.onboarding
const account: Account = {
  id: 'a1',
  client: 'claude',
  name: 'Work',
  color: '#d97757',
  configDir: null,
  icon: null,
  createdAt: 1
}

beforeEach(() => {
  localStorage.clear()
  useSync.setState({ status: null })
  // Signed in, no project yet: 2 of 7 done.
  useApp.setState({
    ...initialState,
    accounts: [account],
    status: { a1: { signedIn: true, method: 'claude.ai' } },
    addProject: vi.fn(async () => {})
  })
})

test('the sidebar row counts the steps and opens the checklist at the first one left', async () => {
  render(<GettingStartedRow />)
  const row = screen.getByRole('button', { name: new RegExp(o.title) })
  expect(row).toHaveTextContent('2/7')
  await userEvent.click(row)
  const dialog = screen.getByRole('dialog', { name: o.title })
  expect(within(dialog).getByText(o.setup)).toBeInTheDocument()
  expect(within(dialog).getByText(o.milestones)).toBeInTheDocument()
  expect(
    within(dialog).getByRole('heading', { level: 3, name: o.steps.project.title })
  ).toBeInTheDocument()
  await userEvent.click(within(dialog).getByRole('button', { name: o.actions.project }))
  expect(useApp.getState().addProject).toHaveBeenCalled()
})

test('Hide removes the row and keeps it hidden', async () => {
  render(<GettingStartedRow />)
  await userEvent.click(screen.getByRole('button', { name: o.hide }))
  expect(screen.queryByRole('button', { name: new RegExp(o.title) })).toBeNull()
  expect(localStorage.getItem(HIDDEN_KEY)).toBe('1')
})

test('with every step done the row goes away', () => {
  useApp.setState({
    projects: [{ id: 'p1', name: 'demo', path: '/demo' } as Project],
    sessions: {
      p1: [{ id: 's1', projectId: 'p1', worktreePath: '/demo/.wt' } as never]
    }
  })
  useSync.setState({ status: { signedIn: true, deviceReady: true } as never })
  localStorage.setItem('nexum.reviewedDiff', '1')
  render(<GettingStartedRow />)
  expect(screen.queryByRole('button', { name: new RegExp(o.title) })).toBeNull()
})

test("Settings' footer row shows the count even when the sidebar row is hidden", () => {
  localStorage.setItem(HIDDEN_KEY, '1')
  const onOpen = vi.fn()
  render(<GettingStartedFooter onOpen={onOpen} />)
  expect(screen.getByRole('button', { name: new RegExp(o.title) })).toHaveTextContent('2/7')
})
