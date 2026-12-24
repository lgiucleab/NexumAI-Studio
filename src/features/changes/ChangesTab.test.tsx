/** Tests for the Changes tab (Orca's Source Control): init offer, commit box, adaptive button, rows, confirms, PR. */
import { act, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import type { ChangedFile, GitStatus, Session } from '../../lib/api'
import { layoutOf } from '../../stores/layout'

vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false }
}))
const scm = vi.hoisted(() => ({
  scmCommit: vi.fn(async (..._a: unknown[]) => {}),
  scmPaths: vi.fn(async (..._a: unknown[]) => {}),
  scmPush: vi.fn(async (..._a: unknown[]) => {}),
  scmPrInfo: vi.fn(async (..._a: unknown[]): Promise<unknown> => null),
  scmPrBase: vi.fn(async (..._a: unknown[]) => 'main')
}))
vi.mock('../../lib/api', async (orig) => ({ ...(await orig<object>()), ...scm }))
const { useApp, initialState } = await import('../../stores/app')
const { TooltipProvider } = await import('../../components/ui/tooltip')
const { ChangesTab } = await import('./ChangesTab')

const render = (ui: React.ReactElement) => rtlRender(<TooltipProvider>{ui}</TooltipProvider>)
const status = (extra: Partial<GitStatus> = {}): GitStatus => ({
  branch: 'main',
  upstream: 'origin/main',
  ahead: 0,
  behind: 0,
  hasCommits: true,
  files: [],
  merging: null,
  ...extra
})
const session: Session = {
  id: 's1',
  projectId: 'p1',
  accountId: 'a1',
  client: 'claude',
  title: 't',
  model: null,
  mode: 'chat',
  worktreePath: null,
  branch: null,
  cliSessionId: null,
  status: 'stopped',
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
  sectionId: null,
  nestParentId: null,
  keepAwake: false,
  activityClearedAt: null,
  base: null,
  link: null,
  repos: [],
  outside: false
}
let calls: unknown[][] = []

beforeEach(() => {
  calls = []
  for (const f of Object.values(scm)) {
    f.mockClear()
  }
  localStorage.clear()
  useApp.setState({
    ...initialState,
    refreshGit: async () => {},
    activeProject: 'p1',
    sessions: { p1: [session] },
    initGit: async (id) => void calls.push(['init', id]),
    writeMessage: async (id) => {
      calls.push(['write', id])
      return 'feat: add rows\n\nBody'
    }
  })
})

/** Focuses a pane showing session s1. */
const focusSession = () =>
  useApp.setState({
    layouts: {
      p1: layoutOf({ kind: 'session', id: 's1', view: 'chat' })
    }
  })

test('beside a new chat, which offers to set up git itself, the tab only says why it is empty', () => {
  useApp.setState({ git: { 'p:p1': null } })
  render(<ChangesTab />)
  expect(screen.getByText('Changes show here once this folder has git.')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Set up git' })).toBeNull()
})

test('not a repo shows the init offer', () => {
  useApp.setState({
    git: { 'p:p1': null },
    layouts: { p1: layoutOf({ kind: 'terminal', id: 't1' }) }
  })
  render(<ChangesTab />)
  expect(screen.getByText(/has no git yet/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Set up git' }))
  expect(calls).toEqual([['init', 'p1']])
})

test('git errors show their text instead of the init offer', () => {
  useApp.setState({ gitOutput: { 'p:p1': { code: 'git.missing', message: 'spawn failed' } } })
  render(<ChangesTab />)
  expect(screen.getByText(/Git isn't installed/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Set up git' })).toBeNull()
})

test('during a merge the tab shows the banner with Resolve and Abort', () => {
  const openReview = vi.fn(async () => {})
  const endMerge = vi.fn(async () => {})
  useApp.setState({
    openReview,
    endMerge,
    git: {
      'p:p1': status({
        merging: 'nexum/x',
        files: [{ path: 'a.txt', code: 'U', staged: true, unstaged: true }]
      })
    }
  })
  render(<ChangesTab />)
  expect(screen.getByText('Merging nexum/x → main')).toBeInTheDocument()
  expect(screen.getByText('1 file with conflicts')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Resolve conflicts' }))
  expect(openReview).toHaveBeenCalledWith({ projectId: 'p1' })
  fireEvent.click(screen.getByRole('button', { name: 'Abort merge' }))
  expect(endMerge).toHaveBeenCalledWith({ projectId: 'p1' }, true)
})

test('git status loading shows only after 200 ms, in a status region', () => {
  vi.useFakeTimers()
  try {
    useApp.setState({ git: { 'p:p1': 'loading' } })
    render(<ChangesTab />)
    expect(screen.queryByText('Reading git status…')).toBeNull()
    act(() => vi.advanceTimersByTime(200))
    expect(screen.getByRole('status')).toHaveTextContent('Reading git status…')
  } finally {
    vi.useRealTimers()
  }
})

/** A changed file with its sides (undefined = no change on that side). */
const file = (path: string, index?: string, work?: string): ChangedFile => ({
  path,
  code: work === '?' ? '?' : (index ?? work ?? 'M'),
  staged: !!index,
  unstaged: !!work,
  index,
  work
})

test('Commit waits for a staged file and a message, then commits the staged side', async () => {
  useApp.setState({ git: { 'p:p1': status({ files: [file('a.rs', 'M')] }) } })
  render(<ChangesTab />)
  const button = screen.getByRole('button', { name: 'Commit' })
  expect(button).toBeDisabled()
  fireEvent.change(screen.getByLabelText(/^Message/), { target: { value: 'feat: x' } })
  fireEvent.click(button)
  await waitFor(() =>
    expect(scm.scmCommit).toHaveBeenCalledWith({ projectId: 'p1' }, 'feat: x', false)
  )
})

test('nothing staged: Stage All stages every unstaged path', async () => {
  useApp.setState({
    git: {
      'p:p1': status({ files: [file('a.rs', undefined, 'M'), file('new.txt', undefined, '?')] })
    }
  })
  render(<ChangesTab />)
  fireEvent.click(screen.getByRole('button', { name: 'Stage All' }))
  await waitFor(() =>
    expect(scm.scmPaths).toHaveBeenCalledWith('stage', { projectId: 'p1' }, ['a.rs', 'new.txt'])
  )
})

test('✦ writes the message with the chat CLI once something is staged', async () => {
  focusSession()
  useApp.setState({ git: { 's:s1': status({ files: [file('a.rs', 'M')] }) } })
  render(<ChangesTab />)
  fireEvent.click(screen.getByRole('button', { name: 'Write the message with Claude' }))
  expect(await screen.findByDisplayValue(/feat: add rows/)).toBeInTheDocument()
  expect(calls).toEqual([['write', 's1']])
})

test('rows open the preview, conflicts the Review screen; Review opens it', () => {
  const openReview = vi.fn(async () => {})
  const openPreview = vi.fn()
  useApp.setState({
    openReview,
    openPreview,
    git: {
      'p:p1': status({
        files: [file('src/a.rs', 'M'), { ...file('b.rs', undefined, 'U'), code: 'U' }]
      })
    }
  })
  render(<ChangesTab />)
  fireEvent.click(screen.getByRole('button', { name: 'Review' }))
  expect(openReview).toHaveBeenLastCalledWith({ projectId: 'p1' })
  fireEvent.click(screen.getByText('a.rs'))
  expect(openPreview).toHaveBeenLastCalledWith({ projectId: 'p1' }, 'src/a.rs', {
    changes: true
  })
  fireEvent.click(screen.getByText('b.rs'))
  expect(openReview).toHaveBeenLastCalledWith({ projectId: 'p1' }, 'b.rs')
})

test("Discard asks first with Orca's copy, then discards", async () => {
  useApp.setState({ git: { 'p:p1': status({ files: [file('src/a.rs', undefined, 'M')] }) } })
  render(<ChangesTab />)
  fireEvent.click(screen.getByRole('button', { name: 'Discard src/a.rs' }))
  expect(await screen.findByText('Discard changes to “a.rs”?')).toBeInTheDocument()
  expect(scm.scmPaths).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
  await waitFor(() =>
    expect(scm.scmPaths).toHaveBeenCalledWith('discard', { projectId: 'p1' }, ['src/a.rs'])
  )
})

test('after a rebase Force Push asks first, then pushes with lease', async () => {
  useApp.setState({ git: { 'p:p1': status({ ahead: 2, behind: 2, behindPatchEquivalent: true }) } })
  render(<ChangesTab />)
  fireEvent.click(screen.getByRole('button', { name: 'Force Push' }))
  expect(await screen.findByText('Force push to origin/main?')).toBeInTheDocument()
  fireEvent.click(screen.getAllByRole('button', { name: 'Force Push' }).at(-1)!)
  await waitFor(() =>
    expect(scm.scmPush).toHaveBeenCalledWith({ projectId: 'p1' }, 'forceWithLease')
  )
})

test('the branch row links the PR, with its checks', async () => {
  scm.scmPrInfo.mockResolvedValueOnce({
    number: 42,
    url: 'https://x/pull/42',
    state: 'open',
    checks: 'pending',
    title: 'T',
    base: 'main',
    runs: []
  })
  useApp.setState({ git: { 'p:p1': status() } })
  render(<ChangesTab />)
  expect(await screen.findByRole('button', { name: 'PR #42' })).toBeInTheDocument()
  // Pushed, clean, PR open: nothing to do.
  expect(screen.getByRole('button', { name: 'Commit' })).toBeDisabled()
})

test('a blocked commit shows the failure card with its pill', async () => {
  scm.scmCommit.mockRejectedValueOnce({
    code: 'git.failed',
    message: 'husky - pre-commit hook failed\neslint: 2 problems\na\nb'
  })
  useApp.setState({ git: { 'p:p1': status({ files: [file('a.rs', 'M')] }) } })
  render(<ChangesTab />)
  fireEvent.change(screen.getByLabelText(/^Message/), { target: { value: 'feat: x' } })
  fireEvent.click(screen.getByRole('button', { name: 'Commit' }))
  expect(await screen.findByText('Commit blocked')).toBeInTheDocument()
  expect(screen.getByText('Lint')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Details' }))
  expect(document.querySelector('pre')?.textContent).toContain('a\nb')
})

test('a blocked commit can go to an agent, with its message and output', async () => {
  const { useSend } = await import('../send/send')
  scm.scmCommit.mockRejectedValueOnce({ code: 'git.failed', message: 'oxlint: no-unused-vars' })
  useApp.setState({ git: { 'p:p1': status({ files: [file('a.rs', 'M')] }) } })
  render(<ChangesTab />)
  fireEvent.change(screen.getByLabelText(/^Message/), { target: { value: 'feat: x' } })
  fireEvent.click(screen.getByRole('button', { name: 'Commit' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Fix with AI' }))
  const request = useSend.getState().request!
  expect(request.target).toEqual({ projectId: 'p1' })
  expect(request.text).toContain('feat: x')
  expect(request.text).toContain('<output>\noxlint: no-unused-vars\n</output>')
})
