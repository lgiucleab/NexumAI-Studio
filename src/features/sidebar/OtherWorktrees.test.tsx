/** Tests for worktrees made by other tools: hidden until shown, and a chat started in one. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import type { NewSession, OtherWorktree } from '../../lib/api'

const other = (name: string, source: OtherWorktree['source']): OtherWorktree => ({
  path: `/w/${name}`,
  name,
  place: `../${name}`,
  branch: null,
  source
})
const calls = vi.hoisted(() => ({
  sessionsCreate: vi.fn(async (_new: unknown) => {
    throw { code: 'worktree.gone', message: '' }
  })
}))
vi.mock('../../lib/api', async (orig) => ({
  ...(await orig<object>()),
  ...calls,
  projectsOtherWorktrees: async () => [other('agent-a41', 'claude'), other('hotfix', 'other')]
}))
vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false }
}))
const { draftWorktree, initialState, useApp } = await import('../../stores/app')
const { useOthers } = await import('../../stores/others')
const { OtherWorktrees } = await import('./OtherWorktrees')

beforeEach(() => {
  localStorage.clear()
  useOthers.setState({ lists: {}, paths: {}, sources: {} })
  useApp.setState({
    ...initialState,
    projects: [{ id: 'p1', name: 'demo', path: '/p', createdAt: 1 }],
    git: { 'p:p1': { hasCommits: true } as never }
  })
  render(<OtherWorktrees projectId="p1" />)
})

test('a worktree gets a row once shown, and keeps it after a restart', async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Hidden worktrees: 2' }))
  await userEvent.click(screen.getByRole('button', { name: 'Show: hotfix' }))
  expect(screen.getByRole('button', { name: 'Hide: hotfix' })).toBeInTheDocument()
  await userEvent.keyboard('{Escape}')
  expect(await screen.findByRole('button', { name: 'New chat in hotfix' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Hidden worktrees: 1' })).toBeInTheDocument()
  expect(JSON.parse(localStorage.getItem('nexum.otherWorktrees')!).paths).toEqual({
    '/w/hotfix': true
  })
})

test('a source shown by default loses to Hide on one of its worktrees', async () => {
  useOthers.getState().showSource('claude', true)
  expect(await screen.findByRole('button', { name: 'New chat in agent-a41' })).toBeInTheDocument()
  useOthers.getState().show('/w/agent-a41', false)
  expect(await screen.findByRole('button', { name: 'Hidden worktrees: 2' })).toBeInTheDocument()
})

test('its row starts a chat there, without a new worktree', async () => {
  useOthers.getState().show('/w/hotfix', true)
  await userEvent.click(await screen.findByRole('button', { name: 'New chat in hotfix' }))
  const account = { id: 'a1', client: 'claude' } as never
  useApp.setState((s) => ({
    accounts: [account],
    draft: { ...s.draft, accountId: 'a1', useWorktree: true }
  }))
  expect(draftWorktree(useApp.getState(), 'p1')).toBe(false)
  await useApp.getState().send({ draftProjectId: 'p1' }, 'Fix it', [])
  const asked = calls.sessionsCreate.mock.calls[0][0] as NewSession
  expect(asked).toMatchObject({ worktreePath: '/w/hotfix', useWorktree: false })
  // "New session" goes back to a plain chat.
  useApp.getState().detachDraft()
  expect(draftWorktree(useApp.getState(), 'p1')).toBe(false)
  expect(useApp.getState().draft.worktree).toBeNull()
})
