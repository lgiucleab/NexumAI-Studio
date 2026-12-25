/** Tests for Create PR in one click (Orca's): commit, push, write and create, and going on after a failure. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import type { ChangedFile, GitStatus, Session } from '../../lib/api'
import { layoutOf } from '../../stores/layout'

vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false }
}))
vi.mock('../scm/prToast', () => ({ toastPrOpened: vi.fn() }))
/** What ran, in order. */
const calls = vi.hoisted(() => [] as unknown[][])
const scm = vi.hoisted(() => ({
  scmPaths: vi.fn(async (op: string, _t: unknown, paths: string[]) => void calls.push([op, paths])),
  gitWriteMessage: vi.fn(async (_id: string) => {
    calls.push(['message'])
    return 'feat: rows'
  }),
  scmCommit: vi.fn(async (_t: unknown, message: string) => void calls.push(['commit', message])),
  scmPush: vi.fn(async (_t: unknown, mode: string): Promise<void> => {
    calls.push(['push', mode])
  }),
  scmWritePr: vi.fn(async (_id: string, base: string) => {
    calls.push(['details', base])
    return '# Rows\n\nAdds rows.'
  }),
  scmPrCreate: vi.fn(async (_t: unknown, pr: unknown) => {
    calls.push(['create', pr])
    return 'https://x/pull/7'
  }),
  scmStackParent: vi.fn(async () => null),
  scmPrInfo: vi.fn(async () => null),
  scmPrBase: vi.fn(async () => 'main')
}))
vi.mock('../../lib/api', async (orig) => ({ ...(await orig<object>()), ...scm }))
const { useApp, initialState } = await import('../../stores/app')
const { TooltipProvider } = await import('../../components/ui/tooltip')
const { ChangesTab } = await import('./ChangesTab')

const status = (extra: Partial<GitStatus> = {}): GitStatus => ({
  branch: 'fix',
  upstream: null,
  ahead: 0,
  behind: 0,
  hasCommits: true,
  files: [],
  merging: null,
  ...extra
})
const file = (path: string, index?: string, work?: string): ChangedFile =>
  ({ path, code: work ?? index, staged: !!index, unstaged: !!work, index, work }) as ChangedFile
const chat = { id: 's1', projectId: 'p1', client: 'claude', status: 'stopped', repos: [] }

/** The tab for the chat's folder (or the project's, without a chat). */
function show(st: GitStatus, session = true) {
  useApp.setState({
    git: { [session ? 's:s1' : 'p:p1']: st },
    ...(session && {
      sessions: { p1: [chat as unknown as Session] },
      layouts: { p1: layoutOf({ kind: 'session', id: 's1', view: 'chat' }) }
    })
  })
  render(
    <TooltipProvider>
      <ChangesTab />
    </TooltipProvider>
  )
}
const button = () => screen.findByRole('button', { name: 'Create pull request' })
const names = () => calls.map((c) => c[0])

beforeEach(() => {
  calls.length = 0
  localStorage.clear()
  useApp.setState({ ...initialState, refreshGit: async () => {}, activeProject: 'p1' })
})

test('one click stages everything, commits, pushes and creates it', async () => {
  show(status({ files: [file('a.rs', undefined, 'M'), file('new.rs', undefined, '?')] }))
  fireEvent.click(await button())
  await waitFor(() => expect(names()).toContain('create'))
  expect(calls).toEqual([
    ['stage', ['a.rs', 'new.rs']],
    ['message'],
    ['commit', 'feat: rows'],
    ['push', 'plain'],
    ['details', 'main'],
    ['create', { title: 'Rows', body: 'Adds rows.', base: 'main', draft: false }]
  ])
})

test('a file that is not ticked stays out', async () => {
  show(status({ files: [file('a.rs', undefined, 'M'), file('b.rs', undefined, 'M')] }))
  fireEvent.click(await screen.findByRole('checkbox', { name: 'b.rs' }))
  fireEvent.click(await button())
  await waitFor(() => expect(names()).toContain('create'))
  expect(calls[0]).toEqual(['stage', ['a.rs']])
})

test('once something is staged only that goes in, with the typed message', async () => {
  localStorage.setItem('nexum.scm.draft', '1')
  show(status({ files: [file('a.rs', 'M'), file('b.rs', undefined, 'M')] }))
  fireEvent.change(await screen.findByLabelText('What changed'), { target: { value: 'fix: mine' } })
  fireEvent.click(await button())
  await waitFor(() => expect(names()).toContain('create'))
  expect(names()).toEqual(['commit', 'push', 'details', 'create'])
  expect(calls[0]).toEqual(['commit', 'fix: mine'])
  expect(calls.at(-1)![1]).toMatchObject({ draft: true })
})

test('the step that runs shows under the button, and the button waits', async () => {
  let go = () => {}
  scm.scmPush.mockImplementationOnce(() => new Promise<void>((done) => (go = done)))
  show(status({ files: [file('a.rs', 'M')] }))
  fireEvent.click(await button())
  expect(await screen.findByText('Sending…')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Working…' })).toBeDisabled()
  expect(screen.queryByRole('button', { name: 'Create pull request' })).toBeNull()
  go()
  await waitFor(() => expect(screen.queryByText('Sending…')).toBeNull())
})

test('a hook stops the commit: Try again takes the fixed files, and keeps the message', async () => {
  scm.scmCommit.mockRejectedValueOnce({ code: 'git.failed', message: 'husky hook\neslint: 2' })
  show(status({ files: [file('a.rs', undefined, 'M')] }))
  fireEvent.click(await button())
  expect(await screen.findByText('Not saved')).toBeInTheDocument()
  expect(names()).toEqual(['stage', 'message'])
  expect(screen.getByDisplayValue('feat: rows')).toBeInTheDocument()
  // Fixed since, and another file was taken out on purpose.
  useApp.setState({
    git: { 's:s1': status({ files: [file('a.rs', 'M', 'M'), file('no.rs', undefined, 'M')] }) }
  })
  calls.length = 0
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(names()).toContain('create'))
  expect(names()).toEqual(['stage', 'commit', 'push', 'details', 'create'])
  expect(calls[0]).toEqual(['stage', ['a.rs']])
})

test('a refused push: Try again does not commit what was left out', async () => {
  scm.scmPush.mockRejectedValueOnce({ code: 'git.failed', message: 'rejected (fetch first)' })
  show(status({ files: [file('a.rs', 'M'), file('left.rs', undefined, 'M')] }))
  fireEvent.click(await button())
  expect(await screen.findByText('Not sent')).toBeInTheDocument()
  useApp.setState({ git: { 's:s1': status({ files: [file('left.rs', undefined, 'M')] }) } })
  calls.length = 0
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(names()).toContain('create'))
  expect(names()).toEqual(['push', 'details', 'create'])
})

test('without a chat it waits for a message, which is also the pull request’s text', async () => {
  show(status({ files: [file('a.rs', 'M')] }), false)
  expect(await button()).toBeDisabled()
  fireEvent.change(screen.getByLabelText('What changed'), { target: { value: 'fix: x\n\nWhy' } })
  fireEvent.click(await button())
  await waitFor(() => expect(names()).toContain('create'))
  expect(names()).toEqual(['commit', 'push', 'create'])
  expect(calls.at(-1)![1]).toMatchObject({ title: 'fix: x', body: 'Why' })
})

test('without a chat or anything to commit, the form asks for the title', async () => {
  show(status({ upstream: 'origin/fix', ahead: 1 }), false)
  fireEvent.click(await button())
  expect(await screen.findByText('New pull request')).toBeInTheDocument()
  expect(calls).toEqual([])
})

test('a branch that went a separate way is not forced', async () => {
  show(status({ upstream: 'origin/fix', ahead: 1, behind: 2 }))
  expect(await button()).toBeDisabled()
})
