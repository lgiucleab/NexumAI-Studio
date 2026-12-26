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
const api = await import('../../lib/api')
const { useSetup } = await import('../../stores/setup')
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
  useSetup.setState({ rows: [] })
  // Signed in, no project yet: 1 of 4 done.
  useApp.setState({
    ...initialState,
    accounts: [account],
    status: { a1: { signedIn: true, method: 'claude.ai' } },
    addProject: vi.fn(async () => {})
  })
})

test('the sidebar row counts the steps, and the first one left has the bright button', async () => {
  render(<GettingStartedRow />)
  const row = screen.getByRole('button', { name: new RegExp(o.title) })
  expect(row).toHaveTextContent('1/4')
  await userEvent.click(row)
  const dialog = within(screen.getByRole('dialog', { name: o.title }))
  expect(dialog.getAllByRole('listitem')).toHaveLength(4)
  expect(dialog.getByRole('button', { name: o.actions.project })).toHaveAttribute(
    'data-variant',
    'default'
  )
  await userEvent.click(dialog.getByRole('button', { name: o.actions.project }))
  expect(useApp.getState().addProject).toHaveBeenCalled()
})

test('Turn on sends a notification, so the system asks now, and the step is done', async () => {
  const notify = vi.spyOn(api, 'notify').mockResolvedValue()
  render(<GettingStartedRow />)
  await userEvent.click(screen.getByRole('button', { name: new RegExp(o.title) }))
  await userEvent.click(screen.getByRole('button', { name: o.actions.notifications }))
  expect(notify).toHaveBeenCalledWith(o.notified.title, o.notified.body, true)
  expect(screen.queryByRole('button', { name: o.actions.notifications })).toBeNull()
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
  localStorage.setItem('nexum.notificationsTried', '1')
  render(<GettingStartedRow />)
  expect(screen.queryByRole('button', { name: new RegExp(o.title) })).toBeNull()
})

test("Settings' footer row shows the count even when the sidebar row is hidden", () => {
  localStorage.setItem(HIDDEN_KEY, '1')
  const onOpen = vi.fn()
  render(<GettingStartedFooter onOpen={onOpen} />)
  expect(screen.getByRole('button', { name: new RegExp(o.title) })).toHaveTextContent('1/4')
})
