/** Tests for a session row in the sidebar. */
import { act, fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import i18n from '../../i18n'
import en from '../../i18n/en.json'
import type { Account, Session } from '../../lib/api'
import { useBack } from '../../stores/restart'
import { SessionRow } from './SessionRow'

const account: Account = {
  id: 'a1',
  client: 'claude',
  name: 'Work',
  color: '#d97757',
  configDir: null,
  icon: null,
  createdAt: 1
}
const session: Session = {
  id: 's1',
  projectId: 'p1',
  accountId: 'a1',
  client: 'claude',
  title: 'Fix PATH on Finder launch',
  model: null,
  mode: 'chat',
  worktreePath: null,
  branch: null,
  cliSessionId: null,
  status: 'idle',
  createdAt: 1,
  effort: null,
  permissionMode: null,
  originDevice: null,
  handedTo: null,
  lastActivityAt: null,
  parentSessionId: null,
  pinned: false,
  unread: false,
  archivedAt: null,
  snoozedUntil: null,
  sectionId: null,
  nestParentId: null,
  keepAwake: false,
  activityClearedAt: null,
  base: null,
  link: null,
  repos: [],
  outside: false
}

afterEach(() => act(() => void i18n.changeLanguage('en')))

test('the age slot is localised', async () => {
  await act(() => i18n.changeLanguage('es'))
  const row = (now: number) => (
    <SessionRow
      session={{ ...session, lastActivityAt: 1 }}
      now={now}
      account={account}
      line={null}
      shortcut={null}
      active={false}
      onSelect={() => {}}
    />
  )
  const { rerender } = render(row(1))
  expect(screen.getByText('ahora')).toBeInTheDocument()
  rerender(row(1 + 5 * 60_000))
  expect(screen.getByText('5 min')).toBeInTheDocument()
})

test('session row shows the attention line when a permission is pending', () => {
  render(
    <SessionRow
      session={session}
      account={account}
      line={{ kind: 'needs', tool: 'Edit', asks: false }}
      shortcut={null}
      active={false}
      onSelect={() => {}}
    />
  )
  const line = screen.getByText(en.sidebar.needsAnswer)
  expect(line).toHaveClass('text-attention-text')
})

test('session row shows the last reply line otherwise', () => {
  render(
    <SessionRow
      session={session}
      account={account}
      line={{ kind: 'text', text: 'Tests green.' }}
      shortcut={null}
      active={false}
      onSelect={() => {}}
    />
  )
  expect(screen.getByText('Tests green.')).not.toHaveClass('text-attention-text')
})

test('the number that opens a chat shows only while the shortcut key is held', () => {
  vi.useFakeTimers()
  const row = (shortcut: number | null) => (
    <SessionRow
      session={session}
      account={account}
      line={null}
      shortcut={shortcut}
      active={false}
      onSelect={() => {}}
    />
  )
  const { rerender } = render(row(3))
  expect(screen.queryByText(/3$/)).toBeNull()
  fireEvent.keyDown(window, { key: 'Control', ctrlKey: true })
  act(() => void vi.advanceTimersByTime(500))
  expect(screen.getByText(/3$/)).toBeInTheDocument()
  rerender(row(null))
  expect(screen.queryByText(/3$/)).toBeNull()
  rerender(row(3))
  fireEvent.keyUp(window, { key: 'Control' })
  expect(screen.queryByText(/3$/)).toBeNull()
  vi.useRealTimers()
})

test('one plain line says what the chat is doing', () => {
  const row = (more: object, text: string | null = 'Tests green.', failed = false) => (
    <SessionRow
      session={{ ...session, ...more }}
      account={account}
      line={text === null ? null : { kind: 'text', text }}
      shortcut={null}
      active={false}
      onSelect={() => {}}
      lastTurnEndedAt={Date.now()}
      failed={failed}
    />
  )
  const { rerender } = render(row({ status: 'running' }))
  expect(screen.getByText('Working: Tests green.')).toBeInTheDocument()
  rerender(row({ status: 'running' }, null))
  expect(screen.getByText(en.sidebar.working)).toBeInTheDocument()
  rerender(row({}, 'Tests green.', true))
  expect(screen.getByText(en.sidebar.failed)).toHaveClass('text-red-text')
})

test('session row shows a clock badge with the earliest send time', () => {
  const at = new Date(2026, 11, 8, 14, 5).getTime()
  render(
    <SessionRow
      session={session}
      account={account}
      line={null}
      shortcut={null}
      active={false}
      onSelect={() => {}}
      queuedAt={at}
    />
  )
  expect(screen.getByLabelText(/^Queued, sends at (14|2):05/)).toBeInTheDocument()
})

test('the agent, account and branch are said on hover, not in a line of their own', () => {
  const now = 100 * 3_600_000
  render(
    <SessionRow
      session={{ ...session, branch: 'nexum/fix', lastActivityAt: now - 3_600_000 }}
      account={account}
      line={null}
      shortcut={null}
      active={false}
      onSelect={() => {}}
      lastTurnEndedAt={now - 3_600_000}
      now={now}
    />
  )
  expect(screen.getByText('Fix PATH on Finder launch')).toBeInTheDocument()
  expect(screen.getByRole('img', { name: 'Done' })).toBeInTheDocument()
  // The age stays beside every state.
  expect(screen.getByText('1h')).toBeInTheDocument()
  expect(screen.queryByText('Claude · Work · nexum/fix')).toBeNull()
  expect(screen.getByRole('button')).toHaveAttribute('title', 'Claude · Work · nexum/fix')
})

test('failed checks are a red chip that opens them, not the chat', () => {
  const onChecks = vi.fn()
  const onSelect = vi.fn()
  render(
    <SessionRow
      session={session}
      account={account}
      line={null}
      shortcut={null}
      active={false}
      onSelect={onSelect}
      failedChecks={2}
      onChecks={onChecks}
    />
  )
  fireEvent.click(screen.getByRole('img', { name: 'Failed checks: 2' }))
  expect(onChecks).toHaveBeenCalled()
  expect(onSelect).not.toHaveBeenCalled()
})

test('a chat that went on without the app says so until it is opened', () => {
  useBack.setState({ s1: 'working' })
  const row = (more: object, active = false) => (
    <SessionRow
      session={{ ...session, id: 's1', status: 'running', ...more }}
      now={5 * 60_000}
      lastTurnEndedAt={1}
      account={account}
      line={null}
      shortcut={null}
      active={active}
      onSelect={() => {}}
    />
  )
  const { rerender } = render(row({}))
  expect(screen.getByText(en.sidebar.back.working)).toBeInTheDocument()
  // It finished just now, not while the user was away.
  rerender(row({ status: 'idle' }))
  expect(screen.queryByText(en.sidebar.back.done)).toBeNull()
  act(() => useBack.setState({ s1: 'done' }))
  expect(screen.getByText(en.sidebar.back.done)).toBeInTheDocument()
  rerender(row({ status: 'idle' }, true))
  expect(screen.queryByText(en.sidebar.back.done)).toBeNull()
  expect(useBack.getState().s1).toBeUndefined()
})

test('a quiet chat shows its branch, one that waits says so; both name the project if asked', () => {
  const row = (line: ComponentProps<typeof SessionRow>['line']) => (
    <SessionRow
      session={{ ...session, branch: 'nexum/fix-login' }}
      account={account}
      project="demo-app"
      line={line}
      shortcut={null}
      active={false}
      onSelect={() => {}}
    />
  )
  const { rerender } = render(row(null))
  expect(screen.getByText('nexum/fix-login')).toBeInTheDocument()
  expect(screen.getByText('demo-app')).toBeInTheDocument()
  rerender(row({ kind: 'needs', tool: 'Edit', asks: false }))
  expect(screen.queryByText('nexum/fix-login')).toBeNull()
  expect(screen.getByText(en.sidebar.needsAnswer)).toBeInTheDocument()
})
