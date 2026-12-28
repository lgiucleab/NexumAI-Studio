/** Tests for the Changes tab (Orca's Source Control): init offer, commit box, adaptive button, rows, confirms, PR. */
import { act, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, expect, test, vi } from 'vitest'
import en from '../../i18n/en.json'
import type { ChangedFile, GitStatus, Session } from '../../lib/api'
import { layoutOf } from '../../stores/layout'

vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false }
}))
const scm = vi.hoisted(() => ({
  scmCommit: vi.fn(async (..._a: unknown[]) => {}),
  scmPaths: vi.fn(async (..._a: unknown[]) => {}),
  scmPush: vi.fn(async (..._a: unknown[]) => {}),
  scmPublish: vi.fn(async (..._a: unknown[]) => {}),
  scmPrInfo: vi.fn(async (..._a: unknown[]): Promise<unknown> => null),
  scmPrBase: vi.fn(async (..._a: unknown[]) => 'main'),
  gitWriteMessage: vi.fn(async (..._a: unknown[]) => 'fix: written')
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
const PR = {
  number: 42,
  url: 'https://github.com/x/pull/42',
  state: 'open',
  checks: 'pending',
  title: 'T',
  base: 'main',
  runs: []
}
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

/** The box for what changed. */
const what = () => screen.getByLabelText('What changed')
/** A branch of its own, already on the server. */
const own = { branch: 'fix', upstream: 'origin/fix' }
const target = { projectId: 'p1' }

test('every file is ticked; Save and send commits those and pushes', async () => {
  useApp.setState({
    git: {
      'p:p1': status({
        ...own,
        files: [file('a.rs', undefined, 'M'), file('new.txt', undefined, '?')]
      })
    }
  })
  render(<ChangesTab />)
  expect(screen.getByText('2 files changed')).toBeInTheDocument()
  expect(screen.getByRole('checkbox', { name: 'a.rs' })).toBeChecked()
  // Out of this one.
  fireEvent.click(screen.getByRole('checkbox', { name: 'new.txt' }))
  expect(screen.getByRole('checkbox', { name: 'All files' })).toBePartiallyChecked()
  const button = await screen.findByRole('button', { name: 'Save and send' })
  expect(button).toBeDisabled()
  fireEvent.change(what(), { target: { value: 'feat: x' } })
  await waitFor(() => expect(button).toBeEnabled())
  fireEvent.click(button)
  await waitFor(() => expect(scm.scmPush).toHaveBeenCalledWith(target, 'plain'))
  expect(scm.scmPaths.mock.calls).toEqual([['stage', target, ['a.rs']]])
  expect(scm.scmCommit).toHaveBeenCalledWith(target, 'feat: x', false)
})

test('Save only commits and sends nothing; a refused one leaves the files as they were', async () => {
  useApp.setState({
    git: { 'p:p1': status({ ...own, files: [file('a.rs', undefined, 'M')] }) }
  })
  render(<ChangesTab />)
  fireEvent.change(what(), { target: { value: 'feat: x' } })
  scm.scmCommit.mockRejectedValueOnce({ code: 'git.failed', message: 'no' })
  fireEvent.click(await screen.findByRole('button', { name: 'Save only' }))
  await waitFor(() => expect(scm.scmPaths).toHaveBeenLastCalledWith('unstage', target, ['a.rs']))
  expect(what()).toHaveValue('feat: x')
  fireEvent.click(screen.getByRole('button', { name: 'Save only' }))
  await waitFor(() => expect(what()).toHaveValue(''))
  expect(scm.scmPush).not.toHaveBeenCalled()
})

test('the button names the pull request the files go to', async () => {
  scm.scmPrInfo.mockResolvedValueOnce(PR)
  useApp.setState({ git: { 'p:p1': status({ ...own, files: [file('a.rs', undefined, 'M')] }) } })
  render(<ChangesTab />)
  expect(await screen.findByRole('button', { name: 'Save and send to PR 42' })).toBeInTheDocument()
})

test('the shared branch is only saved: sending it is the next step', async () => {
  useApp.setState({ git: { 'p:p1': status({ files: [file('a.rs', undefined, 'M')] }) } })
  render(<ChangesTab />)
  expect(await screen.findByRole('button', { name: 'Save' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Save only' })).toBeNull()
})

test('what git already has staged is what is ticked, and a tick changes that', async () => {
  useApp.setState({
    git: { 'p:p1': status({ files: [file('a.rs', 'M'), file('b.rs', undefined, 'M')] }) }
  })
  render(<ChangesTab />)
  expect(screen.getByRole('checkbox', { name: 'a.rs' })).toBeChecked()
  expect(screen.getByRole('checkbox', { name: 'b.rs' })).not.toBeChecked()
  fireEvent.click(screen.getByRole('checkbox', { name: 'b.rs' }))
  await waitFor(() => expect(scm.scmPaths).toHaveBeenLastCalledWith('stage', target, ['b.rs']))
  // The last one out: nothing goes in, not everything again.
  fireEvent.click(screen.getByRole('checkbox', { name: 'a.rs' }))
  await waitFor(() => expect(scm.scmPaths).toHaveBeenLastCalledWith('unstage', target, ['a.rs']))
  act(() =>
    useApp.setState({
      git: {
        'p:p1': status({ files: [file('a.rs', undefined, 'M'), file('b.rs', undefined, 'M')] })
      }
    })
  )
  expect(screen.getByRole('checkbox', { name: 'All files' })).not.toBeChecked()
})

test('✦ writes the text with the chat CLI', async () => {
  focusSession()
  useApp.setState({ git: { 's:s1': status({ files: [file('a.rs', undefined, 'M')] }) } })
  render(<ChangesTab />)
  fireEvent.click(screen.getByRole('button', { name: 'Write it with Claude' }))
  expect(await screen.findByDisplayValue(/feat: add rows/)).toBeInTheDocument()
  expect(calls).toEqual([['write', 's1']])
})

test('left empty, the chat writes the text as it is saved', async () => {
  focusSession()
  useApp.setState({ git: { 's:s1': status({ files: [file('a.rs', undefined, 'M')] }) } })
  render(<ChangesTab />)
  fireEvent.click(await screen.findByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(scm.scmCommit).toHaveBeenCalledWith({ sessionId: 's1' }, 'fix: written', false)
  )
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

test('Undo changes asks first, then does it', async () => {
  useApp.setState({ git: { 'p:p1': status({ files: [file('src/a.rs', undefined, 'M')] }) } })
  render(<ChangesTab />)
  fireEvent.click(screen.getByRole('button', { name: 'Undo changes src/a.rs' }))
  expect(await screen.findByText('Undo the changes in “a.rs”?')).toBeInTheDocument()
  expect(scm.scmPaths).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Undo changes' }))
  await waitFor(() =>
    expect(scm.scmPaths).toHaveBeenCalledWith('discard', { projectId: 'p1' }, ['src/a.rs'])
  )
})

test('undoing says which repository inside was left, and is no git failure', async () => {
  scm.scmPaths.mockRejectedValueOnce({ code: 'git.nested_repo', message: 'inner' })
  useApp.setState({ git: { 'p:p1': status({ files: [file('inner/', undefined, '?')] }) } })
  render(<ChangesTab />)
  expect(screen.getByTitle('inner/')).toHaveTextContent('inner/')
  fireEvent.click(screen.getByRole('button', { name: 'Undo changes inner/' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Delete' }))
  await waitFor(() =>
    expect(toast.getToasts().map((x) => 'title' in x && x.title)).toContainEqual(
      expect.stringContaining('it was not deleted: inner')
    )
  )
  expect(screen.queryByText('Git stopped with an error')).toBeNull()
})

test('after a rebase Replace asks first, then pushes with lease', async () => {
  useApp.setState({ git: { 'p:p1': status({ ahead: 2, behind: 2, behindPatchEquivalent: true }) } })
  render(<ChangesTab />)
  fireEvent.click(screen.getByRole('button', { name: 'Replace what was sent (force push)' }))
  expect(await screen.findByText('Replace what is on origin/main?')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Replace' }))
  await waitFor(() =>
    expect(scm.scmPush).toHaveBeenCalledWith({ projectId: 'p1' }, 'forceWithLease')
  )
})

test('the pull request has its card: its checks, and it opens here or on GitHub', async () => {
  scm.scmPrInfo.mockResolvedValueOnce(PR)
  const showPr = vi.fn()
  useApp.setState({ showPr, git: { 'p:p1': status(own) } })
  render(<ChangesTab />)
  fireEvent.click(await screen.findByRole('button', { name: 'Pull request 42' }))
  expect(showPr).toHaveBeenCalledWith(target, 42)
  expect(screen.getByText('Checks pending')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Open on GitHub' })).toBeInTheDocument()
  // Pushed, clean, PR open: nothing to do.
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
})

test('where the files are is folded, with the branch in it', () => {
  useApp.setState({ git: { 'p:p1': status({ ahead: 2 }) } })
  render(<ChangesTab />)
  expect(screen.queryByText(/on main/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Files of this project' }))
  expect(screen.getByText('The project folder is on main.')).toBeInTheDocument()
  expect(screen.getByText('2 commits to send')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Git graph' })).toBeInTheDocument()
})

test('a blocked commit shows the failure card with its pill', async () => {
  scm.scmCommit.mockRejectedValueOnce({
    code: 'git.failed',
    message: 'husky - pre-commit hook failed\neslint: 2 problems\na\nb'
  })
  useApp.setState({ git: { 'p:p1': status({ files: [file('a.rs', 'M')] }) } })
  render(<ChangesTab />)
  fireEvent.change(what(), { target: { value: 'feat: x' } })
  fireEvent.click(await screen.findByRole('button', { name: 'Save' }))
  expect(await screen.findByText('Not saved')).toBeInTheDocument()
  expect(screen.getByText('Lint')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Details' }))
  expect(document.querySelector('pre')?.textContent).toContain('a\nb')
})

test('a blocked commit can go to an agent, with its message and output', async () => {
  const { useSend } = await import('../send/send')
  scm.scmCommit.mockRejectedValueOnce({ code: 'git.failed', message: 'oxlint: no-unused-vars' })
  useApp.setState({ git: { 'p:p1': status({ files: [file('a.rs', 'M')] }) } })
  render(<ChangesTab />)
  fireEvent.change(what(), { target: { value: 'feat: x' } })
  fireEvent.click(await screen.findByRole('button', { name: 'Save' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Fix with AI' }))
  const request = useSend.getState().request!
  expect(request.target).toEqual({ projectId: 'p1' })
  expect(request.text).toContain('feat: x')
  expect(request.text).toContain('<output>\noxlint: no-unused-vars\n</output>')
})

test('a project with no copy on GitHub is published there, private unless told', async () => {
  useApp.setState({
    projects: [{ id: 'p1', name: 'My app!', path: '/x' }] as never,
    git: { 'p:p1': status({ upstream: null, noRemote: true }) }
  })
  render(<ChangesTab />)
  fireEvent.click(await screen.findByRole('button', { name: en.scm.action.publishRepo }))
  const name = screen.getByLabelText(en.scm.publish.name)
  expect(name).toHaveValue('My-app')
  const go = screen.getByRole('button', { name: en.scm.publish.confirm })
  fireEvent.change(name, { target: { value: '--public' } })
  expect(go).toBeDisabled()
  fireEvent.change(name, { target: { value: 'my-app' } })
  fireEvent.click(go)
  await waitFor(() =>
    expect(scm.scmPublish).toHaveBeenCalledWith({ projectId: 'p1' }, 'my-app', true)
  )
})
