/** Tests for the Activity rail page: Orca's inbox (Phase 3 item 1). */
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { TooltipProvider } from '../../components/ui/tooltip'
import '../../i18n'
import en from '../../i18n/en.json'
import type { Session } from '../../lib/api'
import { mockLayout } from '../../test/layout'

vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false, attach() {}, detach() {} }
}))
const { useApp, initialState } = await import('../../stores/app')
const { DEFAULT_PREFS, setActivityPrefs } = await import('./prefs')
const { ActivityInbox } = await import('./ActivityInbox')

const a = en.activity
const now = Date.now()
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
    lastActivityAt: now - 60_000,
    activityClearedAt: null,
    base: null,
    link: null,
    repos: [],
    outside: false,
    createdAt: 0,
    branch: null,
    worktreePath: null,
    ...extra
  }) as Session
const asking = [
  {
    at: now - 1000,
    event: { type: 'permission_request' as const, id: 'q', tool: 'Bash', input: {} }
  }
]
const open = vi.fn(async () => {})
const updateSession = vi.fn(async () => {})

beforeEach(() => {
  localStorage.clear()
  setActivityPrefs({ ...DEFAULT_PREFS })
  open.mockClear()
  updateSession.mockClear()
  useApp.setState({
    ...initialState,
    projects: [{ id: 'p1', name: 'demo', path: '/demo' } as never],
    sessions: {
      p1: [
        chat('read', { lastActivityAt: now - 5_000 }),
        chat('unread', { unread: true, lastActivityAt: now - 600_000 }),
        chat('ask', { status: 'running' }),
        chat('run', { status: 'running' }),
        chat('err', { status: 'error', lastActivityAt: now - 900_000 })
      ]
    },
    events: { ask: asking },
    open,
    updateSession
  })
})

const wrap = () =>
  render(
    <TooltipProvider>
      <ActivityInbox />
    </TooltipProvider>
  )
const titles = () =>
  within(screen.getByRole('list', { name: a.title }))
    .getAllByRole('listitem')
    .map((r) => r.querySelector('[data-title]')?.textContent)

test('to-dos and unread first, newest first; running chats are left out', () => {
  wrap()
  expect(titles()).toEqual(['Chat ask', 'Chat unread', 'Chat read', 'Chat err'])
  expect(screen.getByText(a.todo)).toBeInTheDocument()
  expect(screen.getByText('Chat unread')).toHaveClass('font-semibold')
  expect(screen.getByText('Chat read')).toHaveClass('font-medium')
})

test('opening a row opens the chat; the hover actions mark read and clear', async () => {
  wrap()
  await userEvent.click(screen.getByText('Chat read'))
  expect(open).toHaveBeenCalledWith({ kind: 'session', id: 'read', view: 'chat' })
  const row = screen.getByText('Chat unread').closest('[role=listitem]') as HTMLElement
  await userEvent.click(within(row).getByRole('button', { name: a.markAsRead }))
  expect(updateSession).toHaveBeenCalledWith('unread', { unread: false })
  await userEvent.click(within(row).getByRole('button', { name: a.clear }))
  expect(updateSession).toHaveBeenCalledWith(
    'unread',
    expect.objectContaining({ activityClearedAt: expect.any(Number) })
  )
  // A to-do can't be read or cleared.
  const ask = screen.getByText('Chat ask').closest('[role=listitem]') as HTMLElement
  expect(within(ask).queryByRole('button', { name: a.clear })).toBeNull()
})

test('Unreads hides read rows but keeps to-dos; the status filter narrows', async () => {
  wrap()
  await userEvent.click(screen.getByRole('button', { name: a.unreads }))
  expect(titles()).toEqual(['Chat ask', 'Chat unread'])
  await userEvent.click(screen.getByRole('button', { name: a.unreads }))
  await userEvent.click(screen.getByRole('button', { name: a.filterStatus }))
  await userEvent.click(screen.getByRole('menuitem', { name: a.statusFilter.failed }))
  expect(titles()).toEqual(['Chat err'])
})

test('ticking rows swaps in the bulk bar', async () => {
  wrap()
  await userEvent.click(screen.getByRole('checkbox', { name: a.selectRows }))
  expect(screen.getByText('3 selected')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: a.markAsRead }))
  expect(updateSession).toHaveBeenCalledWith('unread', { unread: false })
})

test('J moves down, U toggles read', () => {
  wrap()
  const rows = within(screen.getByRole('list', { name: a.title })).getAllByRole('listitem')
  const first = rows[0].querySelector('button[data-row]') as HTMLElement
  first.focus()
  fireEvent.keyDown(first, { key: 'j' })
  expect(document.activeElement).toBe(rows[1].querySelector('button[data-row]'))
  fireEvent.keyDown(document.activeElement as Element, { key: 'u' })
  expect(updateSession).toHaveBeenCalledWith('unread', { unread: false })
})

test('nothing to show: all caught up', () => {
  useApp.setState({ sessions: { p1: [] } })
  wrap()
  expect(screen.getByText(a.caughtUp)).toBeInTheDocument()
})

test('a long inbox renders a window, and J keeps moving past it (Orca virtualizes it)', () => {
  mockLayout()
  const many = Array.from({ length: 300 }, (_, i) =>
    chat(`c${i}`, { lastActivityAt: now - 1_000 * (i + 1) })
  )
  useApp.setState({ sessions: { p1: many }, events: {} })
  wrap()
  const list = screen.getByRole('list', { name: a.title })
  expect(within(list).getAllByRole('listitem').length).toBeLessThan(100)
  const first = list.querySelector<HTMLElement>('[data-activity-inbox-key="c0"] button[data-row]')
  first?.focus()
  for (let i = 0; i < 80; i++) {
    fireEvent.keyDown(document.activeElement ?? list, { key: 'j' })
  }
  expect(document.activeElement?.closest('[data-activity-inbox-key]')).toHaveAttribute(
    'data-activity-inbox-key',
    'c80'
  )
})
