/** Tests for a chat being created: its steps card, its composer and its sidebar row. */
import { fireEvent, render as rtlRender, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Creation } from '../../stores/creating'

vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false, attach() {}, detach() {} }
}))
const { useApp, initialState } = await import('../../stores/app')
const { useCreating } = await import('../../stores/creating')
const { TooltipProvider } = await import('../../components/ui/tooltip')
const { ChatView } = await import('../chat/ChatView')
const { CreatingRows } = await import('./CreatingRows')
const { account, project } = await import('../panes/testing')

const real = useCreating.getState()
const cancel = vi.fn()
const retry = vi.fn()
const render = (ui: React.ReactElement) => rtlRender(<TooltipProvider>{ui}</TooltipProvider>)
const chat = <ChatView content={{ kind: 'creating', id: 'c1' }} compact={false} />

/** Puts one creation in the store. */
function show(extra: Partial<Creation> = {}) {
  const creation: Creation = {
    id: 'c1',
    request: {
      projectId: 'p1',
      accountId: 'a1',
      client: 'claude',
      title: 'Add rate limiting',
      model: null,
      effort: null,
      permissionMode: null,
      useWorktree: true
    },
    runSetup: null,
    messages: [{ text: 'Add rate limiting please', attachments: [] }],
    typed: { text: '', attachments: [] },
    step: 'worktree',
    percent: null,
    began: { worktree: Date.now() },
    error: null,
    changed: {},
    choice: null,
    ...extra
  }
  useCreating.setState({ list: { c1: creation }, composers: {}, cancel, retry })
}

beforeEach(() => {
  cancel.mockClear()
  retry.mockClear()
  useCreating.setState({ ...real, list: {}, composers: {} })
  useApp.setState({
    ...initialState,
    activeProject: 'p1',
    projects: [project],
    accounts: [account],
    status: { a1: { signedIn: true, method: null } }
  })
})

test('the chat shows the message, git’s percentage and Cancel', () => {
  show({ percent: 62 })
  render(chat)
  expect(screen.getByText('Add rate limiting please')).toBeTruthy()
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('62')
  // Only projects with files to bring over have that step.
  expect(screen.queryByText('Copy shared files')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(cancel).toHaveBeenCalledWith('c1')
})

test('copying files is its own step', () => {
  show({ step: 'files', percent: 100, began: { worktree: 1, files: Date.now() } })
  render(chat)
  expect(screen.getByText('Copy shared files').closest('li')?.getAttribute('aria-current')).toBe(
    'step'
  )
  expect(screen.queryByRole('progressbar')).toBeNull()
})

test('a message sent meanwhile is queued under the card', async () => {
  show()
  render(chat)
  const box = screen.getByRole('textbox')
  expect(box.getAttribute('placeholder')).toBe(
    'Ask anything. Messages you send now wait their turn'
  )
  fireEvent.change(box, { target: { value: 'and tests' } })
  fireEvent.keyDown(box, { key: 'Enter' })
  expect(await screen.findByText('Queued')).toBeTruthy()
  expect(useCreating.getState().list.c1.messages.map((m) => m.text)).toEqual([
    'Add rate limiting please',
    'and tests'
  ])
})

test('a failure shows git’s words with Retry and Dismiss, and blocks sending', () => {
  show({ error: { code: 'git.failed', message: 'fatal: No space left on device' } })
  render(chat)
  expect(screen.getByRole('alert').textContent).toBe('fatal: No space left on device')
  const box = screen.getByRole('textbox')
  expect(box.getAttribute('placeholder')).toBe('Retry creating the worktree to send')
  fireEvent.change(box, { target: { value: 'hello' } })
  fireEvent.keyDown(box, { key: 'Enter' })
  expect(useCreating.getState().list.c1.messages).toHaveLength(1)
  expect(useCreating.getState().list.c1.typed.text).toBe('hello')
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(retry).toHaveBeenCalledWith('c1')
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
  expect(cancel).toHaveBeenCalledWith('c1')
})

test('the sidebar row shows progress, opens the chat and cancels', () => {
  const open = vi.fn(async () => {})
  useApp.setState({ open })
  show({ percent: 62 })
  render(<CreatingRows projectId="p1" />)
  expect(screen.getByText('Creating worktree · 62%')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /^Add rate limiting/ }))
  expect(open).toHaveBeenCalledWith({ kind: 'creating', id: 'c1' })
  fireEvent.click(screen.getByRole('button', { name: 'Cancel creating Add rate limiting' }))
  expect(cancel).toHaveBeenCalledWith('c1')
})

test('a failed row says why; other projects do not show it', () => {
  show({ error: { code: 'git.failed', message: 'fatal: nope' } })
  const { rerender } = render(<CreatingRows projectId="p1" />)
  expect(screen.getAllByText('Creation failed: fatal: nope').length).toBeGreaterThan(0)
  expect(screen.getByRole('button', { name: 'Dismiss Add rate limiting' })).toBeTruthy()
  rerender(
    <TooltipProvider>
      <CreatingRows projectId="p2" />
    </TooltipProvider>
  )
  expect(screen.queryByRole('button')).toBeNull()
})
