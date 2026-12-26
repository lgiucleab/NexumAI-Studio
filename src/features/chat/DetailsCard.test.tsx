/** Tests for the chat's details card: its own chat's branch, changes, pull request and workers. */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import type * as Api from '../../lib/api'

vi.mock('../../lib/api', async (original) => ({
  ...(await original<typeof Api>()),
  listEditors: async () => [{ id: 'vscode', name: 'VS Code' }],
  crewWorkers: async () => []
}))

const { initialState, useApp } = await import('../../stores/app')
const { useCrews } = await import('../../stores/crews')
const { usePrs } = await import('../scm/prs')
const { session } = await import('../panes/testing')
const { DetailsCard } = await import('./DetailsCard')

const chat = session('s1', { worktreePath: '/w', branch: 'nexum/fix' })
const git = (branch: string, files: number) => ({
  branch,
  files: Array.from({ length: files }, (_, i) => ({ path: `f${i}`, index: null, work: 'M' }))
})

beforeEach(() => {
  useApp.setState({
    ...initialState,
    activeProject: 'p1',
    sessions: { p1: [chat, session('w1', { title: 'Test writer' })] },
    git: { 's:s1': git('nexum/fix', 3), 'p:p1': git('main', 9) } as never,
    counts: { 's:s1': { added: 42, removed: 6, untracked: 0 } }
  })
  usePrs.setState({ byProject: {} })
  useCrews.setState({ of: {}, load: async () => {} })
})

test("it shows its own chat's branch and changes, and opens the changes", async () => {
  render(<DetailsCard session={chat} />)
  expect(screen.getByText('nexum/fix')).toBeInTheDocument()
  expect(screen.queryByText('main')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /3 files changed/ }))
  expect(useApp.getState().rightPanel).toBe(true)
  expect(await screen.findByRole('button', { name: 'Open in VS Code' })).toBeInTheDocument()
})

test('its pull request and its workers are in it', () => {
  usePrs.setState({
    byProject: { p1: { 'nexum/fix': { number: 42, checks: 'passing', runs: [] } as never } }
  })
  useCrews.setState({ of: { s1: [{ sessionId: 'w1', state: 'asks', question: null }] } })
  render(<DetailsCard session={chat} />)
  expect(screen.getByRole('button', { name: /Pull request 42.*Checks passed/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Test writer.*Needs you/ })).toBeInTheDocument()
})

test('a folder without git has no card', () => {
  useApp.setState({ git: {} })
  const { container } = render(<DetailsCard session={chat} />)
  expect(container).toBeEmptyDOMElement()
})
