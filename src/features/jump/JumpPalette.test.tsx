/** Tests for the Jump palette (Phase 3 item 2): ⌘K, recents, Enter, ⌘digits, the Create row, the filter. */
import { act, fireEvent, render, screen, within } from '@testing-library/react'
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
const { JumpPalette } = await import('./JumpPalette')

const j = en.jump
const chat = (id: string, at: number, extra: Partial<Session> = {}) =>
  ({
    id,
    projectId: 'p1',
    client: 'claude',
    title: `Chat ${id}`,
    status: 'stopped',
    unread: false,
    archivedAt: null,
    snoozedUntil: null,
    parentSessionId: null,
    lastActivityAt: at,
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
const open = vi.fn(async () => {})
const setOptions = vi.fn(async () => {})

beforeEach(() => {
  localStorage.clear()
  open.mockClear()
  setOptions.mockClear()
  useApp.setState({
    ...initialState,
    projects: [
      { id: 'p1', name: 'demo', path: '/demo' } as never,
      { id: 'p2', name: 'api', path: '/api' } as never
    ],
    sessions: {
      p1: [chat('a', 3), chat('b', 2), chat('c', 1)],
      p2: [chat('d', 4, { projectId: 'p2' })]
    },
    activeProject: 'p1',
    open,
    setOptions
  })
})

const mount = () =>
  render(
    <TooltipProvider>
      <JumpPalette />
    </TooltipProvider>
  )
const press = (key: string, extra: object = {}) =>
  act(() => {
    fireEvent.keyDown(document.activeElement ?? window, {
      key,
      metaKey: true,
      ctrlKey: true,
      ...extra
    })
  })
const items = () =>
  within(screen.getByRole('listbox'))
    .getAllByRole('option')
    .map((o) => o.getAttribute('data-value'))

test('⌘K opens it on recent chats, newest first, then projects; ⌘K again closes', () => {
  mount()
  expect(screen.queryByRole('combobox', { name: j.placeholder })).toBeNull()
  press('k')
  expect(screen.getByRole('combobox', { name: j.placeholder })).toBeInTheDocument()
  expect(screen.getByText(j.sections.recent)).toBeInTheDocument()
  expect(items()).toEqual([
    'session:d',
    'session:a',
    'session:b',
    'session:c',
    'project:p2',
    'action:new-chat',
    'action:new-terminal',
    'action:add-project',
    'action:search-files',
    'action:settings'
  ])
  press('k')
  expect(screen.queryByRole('combobox', { name: j.placeholder })).toBeNull()
})

test('Enter opens the highlighted chat; ⌘2 opens the second recent one', async () => {
  mount()
  press('k')
  await userEvent.keyboard('{Enter}')
  expect(open).toHaveBeenLastCalledWith({ kind: 'session', id: 'd', view: 'chat' })
  press('k')
  press('2')
  expect(open).toHaveBeenLastCalledWith({ kind: 'session', id: 'a', view: 'chat' })
})

test('free text never creates on Enter; moving onto Create starts a worktree chat with the text', async () => {
  mount()
  press('k')
  await userEvent.type(screen.getByRole('combobox', { name: j.placeholder }), 'zebra')
  await userEvent.keyboard('{Enter}')
  expect(open).not.toHaveBeenCalled()
  await userEvent.keyboard('{ArrowDown}{Enter}')
  expect(setOptions).toHaveBeenCalledWith(null, { useWorktree: true })
  expect(open).toHaveBeenCalledWith({ kind: 'draft', projectId: 'p1' })
  expect(useApp.getState().prefill.p1).toBe('zebra')
})

test('typing finds a chat by title and a setting by name', async () => {
  mount()
  press('k')
  await userEvent.type(screen.getByRole('combobox', { name: j.placeholder }), 'chat b')
  expect(items()[0]).toBe('session:b')
  await userEvent.clear(screen.getByRole('combobox', { name: j.placeholder }))
  await userEvent.type(screen.getByRole('combobox', { name: j.placeholder }), 'notifications')
  expect(items()).toContain('action:settings:notifications')
})

test('Tab opens the project filter; picking a project scopes the list and shows a chip', async () => {
  mount()
  press('k')
  await userEvent.keyboard('{Tab}')
  await userEvent.click(screen.getByRole('menuitemcheckbox', { name: 'api' }))
  await userEvent.keyboard('{Escape}')
  expect(items().slice(0, 3)).toEqual(['session:d', 'project:p2', 'action:new-chat'])
  expect(
    screen.getByRole('button', { name: j.filter.remove.replace('{{name}}', 'api') })
  ).toBeInTheDocument()
})
