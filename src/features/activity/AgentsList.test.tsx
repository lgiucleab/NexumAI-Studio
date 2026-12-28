/** Tests for the sidebar's Agents list and its bell (Phase 3 item 1). */
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { TooltipProvider } from '../../components/ui/tooltip'
import '../../i18n'
import en from '../../i18n/en.json'
import type { Session } from '../../lib/api'

vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false, attach() {}, detach() {} }
}))
const { useApp, initialState } = await import('../../stores/app')
const { DEFAULT_PREFS, setActivityPrefs, useActivityPrefs } = await import('./prefs')
const { AgentsList } = await import('./AgentsList')
const { ActivityBell } = await import('./ActivityHeader')

const a = en.activity
const chat = (id: string, extra: Partial<Session> = {}) =>
  ({
    id,
    projectId: 'p1',
    accountId: 'a1',
    client: 'claude',
    title: `Chat ${id}`,
    status: 'stopped',
    unread: false,
    archivedAt: null,
    snoozedUntil: null,
    parentSessionId: null,
    lastActivityAt: Date.now() - 60_000,
    activityClearedAt: null,
    base: null,
    link: null,
    repos: [],
    outside: false,
    createdAt: 0,
    branch: 'main',
    worktreePath: null,
    ...extra
  }) as Session
const open = vi.fn(async () => {})
const updateSession = vi.fn(async () => {})

beforeEach(() => {
  localStorage.clear()
  setActivityPrefs({ ...DEFAULT_PREFS, body: 'agents' })
  open.mockClear()
  updateSession.mockClear()
  useApp.setState({
    ...initialState,
    projects: [{ id: 'p1', name: 'demo', path: '/demo' } as never],
    sessions: {
      p1: [chat('one', { unread: true }), chat('two'), chat('run', { status: 'running' })]
    },
    open,
    updateSession
  })
})

const wrap = (ui: React.ReactNode) => render(<TooltipProvider>{ui}</TooltipProvider>)

test('the bell shows a dot while something needs you and swaps the sidebar body', async () => {
  wrap(<ActivityBell />)
  const bell = screen.getByRole('button', { name: a.hideActivity })
  expect(bell).toHaveAttribute('aria-pressed', 'true')
  expect(bell.querySelector('[data-activity-dot]')).not.toBeNull()
  await userEvent.click(bell)
  expect(useActivityPrefs.getState().body).toBe('projects')
})

test('rows are grouped by status, unread titles bold, and a click opens the chat', async () => {
  wrap(<AgentsList />)
  const list = screen.getByRole('list', { name: a.agents })
  const headers = within(list)
    .getAllByRole('button', { expanded: true })
    .map((h) => h.textContent)
  expect(headers).toEqual([`${a.status.working}1`, `${a.status.done}2`])
  expect(screen.getByText('Chat one')).toHaveClass('font-semibold')
  expect(screen.getByText('Chat two')).toHaveClass('font-medium')
  await userEvent.click(screen.getByText('Chat two'))
  expect(open).toHaveBeenCalledWith({ kind: 'session', id: 'two', view: 'chat' })
})

test('the bell on an unread row marks it read', async () => {
  wrap(<AgentsList />)
  await userEvent.click(screen.getByRole('button', { name: a.markThreadRead }))
  expect(updateSession).toHaveBeenCalledWith('one', { unread: false })
})

test('modifier-click selects without opening; the menu then acts on the whole selection', async () => {
  wrap(<AgentsList />)
  const mod = navigator.userAgent.includes('Mac') ? { metaKey: true } : { ctrlKey: true }
  fireEvent.click(screen.getByText('Chat one'), mod)
  fireEvent.click(screen.getByText('Chat two'), mod)
  expect(open).not.toHaveBeenCalled()
  expect(screen.getByText('Chat one').closest('[role=listitem]')).toHaveAttribute('data-selected')
  fireEvent.contextMenu(screen.getByText('Chat two'))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Mark 2 Agents Read' }))
  expect(updateSession).toHaveBeenCalledWith('one', { unread: false })
})

test('"Show search" filters by title', async () => {
  setActivityPrefs({ showSearch: true })
  wrap(<AgentsList />)
  await userEvent.type(screen.getByPlaceholderText(a.filter), 'two')
  expect(screen.queryByText('Chat one')).toBeNull()
  expect(screen.getByText('Chat two')).toBeInTheDocument()
})
