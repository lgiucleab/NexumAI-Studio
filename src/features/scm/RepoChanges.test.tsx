/** Tests for Source Control over several repositories: one commit in each, failures, and PRs. */
import { render as rtlRender, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import type { ChangedFile, GitStatus } from '../../lib/api'

vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false }
}))
const scm = vi.hoisted(() => ({
  gitStatus: vi.fn(async (..._a: unknown[]) => null),
  scmCommit: vi.fn(async (..._a: unknown[]) => {}),
  scmPaths: vi.fn(async (..._a: unknown[]) => {}),
  scmPrInfo: vi.fn(async (t: { repo: string }): Promise<unknown> =>
    t.repo === 'api'
      ? { number: 4, url: 'u', state: 'open', checks: 'passing', title: '', base: 'main', runs: [] }
      : null
  ),
  scmPrBase: vi.fn(async (..._a: unknown[]) => 'develop'),
  scmPrCreate: vi.fn(async (..._a: unknown[]) => 'https://github.com/x/web/pull/9')
}))
vi.mock('../../lib/api', async (orig) => ({ ...(await orig<object>()), ...scm }))
const { useApp, initialState } = await import('../../stores/app')
const { layoutOf } = await import('../../stores/layout')
const { TooltipProvider } = await import('../../components/ui/tooltip')
const { session } = await import('../panes/testing')
const { ChangesTab } = await import('../changes/ChangesTab')

const file = (path: string, extra: Partial<ChangedFile> = {}): ChangedFile => ({
  path,
  code: 'M',
  staged: false,
  unstaged: true,
  work: 'M',
  ...extra
})
const status = (...files: ChangedFile[]) =>
  ({
    branch: 'nexum/x',
    upstream: null,
    hasCommits: true,
    merging: null,
    files
  }) as unknown as GitStatus

beforeEach(() => {
  vi.clearAllMocks()
  const chat = session('s1', { worktreePath: '/t', branch: 'nexum/x', repos: ['api', 'web'] })
  useApp.setState({
    ...initialState,
    activeProject: 'p1',
    sessions: { p1: [chat] },
    layouts: { p1: layoutOf({ kind: 'session', id: 's1', view: 'chat' }) },
    refreshGit: async () => {},
    refreshCounts: async () => {},
    git: {
      's:s1': null,
      's:s1:api': status(file('src/a.rs'), file('b.rs')),
      's:s1:web': status(file('c.ts'))
    }
  })
  rtlRender(
    <TooltipProvider>
      <ChangesTab />
    </TooltipProvider>
  )
})

const api = { sessionId: 's1', repo: 'api' }
const web = { sessionId: 's1', repo: 'web' }
/** Types a message and commits. */
async function commit(button: string) {
  await userEvent.type(screen.getByRole('textbox'), 'Do it')
  await userEvent.click(screen.getByRole('button', { name: button }))
}

test('commits the ticked files of each repository', async () => {
  await userEvent.click(screen.getByRole('checkbox', { name: 'api/b.rs' }))
  await commit('Commit to 2 repos')
  await waitFor(() => expect(scm.scmCommit).toHaveBeenCalledTimes(2))
  expect(scm.scmPaths.mock.calls).toEqual([
    ['stage', api, ['src/a.rs']],
    ['stage', web, ['c.ts']]
  ])
  expect(scm.scmCommit.mock.calls).toEqual([
    [api, 'Do it', false],
    [web, 'Do it', false]
  ])
  await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue(''))
})

test('a repository that fails says why, and the others stay committed', async () => {
  scm.scmCommit.mockImplementationOnce(async () => {
    throw { code: 'git.failed', message: 'hook says no' }
  })
  await commit('Commit to 2 repos')
  expect(await screen.findByText('hook says no')).toBeInTheDocument()
  expect(screen.getByText('api · Commit blocked')).toBeInTheDocument()
  expect(scm.scmCommit).toHaveBeenLastCalledWith(web, 'Do it', false)
  // Unstaged again, and the message kept to try once more.
  expect(scm.scmPaths).toHaveBeenCalledWith('unstage', api, ['src/a.rs', 'b.rs'])
  expect(screen.getByRole('textbox')).toHaveValue('Do it')
})

test('unticking a repository leaves it out', async () => {
  await userEvent.click(screen.getByRole('checkbox', { name: 'web' }))
  await commit('Commit')
  await waitFor(() => expect(scm.scmCommit.mock.calls).toEqual([[api, 'Do it', false]]))
})

test('a chip shows one repository alone', async () => {
  await userEvent.click(screen.getByRole('button', { name: 'web 1' }))
  expect(screen.queryByText('a.rs')).toBeNull()
  expect(screen.getByText('c.ts')).toBeInTheDocument()
})

test('the PR badge creates the missing pull requests', async () => {
  await userEvent.click(await screen.findByRole('button', { name: '1/2 PRs' }))
  expect(await screen.findByRole('menuitem', { name: 'api · PR #4' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('menuitem', { name: 'Create missing PRs: web' }))
  await waitFor(() =>
    expect(scm.scmPrCreate.mock.calls).toEqual([
      [web, { title: 'Title s1', body: '', base: 'develop', draft: false }]
    ])
  )
})
