/** Tests for stacked pull requests: the map, merging through one, and creating one in a stack. */
import { fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import type { GitStatus, PrInfo, PrStack } from '../../lib/api'
import type { Scm } from './useScm'

const calls = vi.hoisted(() => ({
  scmStack: vi.fn(async (..._a: unknown[]): Promise<unknown> => null),
  scmStackMerge: vi.fn(async (..._a: unknown[]) => true),
  scmStackParent: vi.fn(async (..._a: unknown[]): Promise<unknown> => null),
  scmStackAdd: vi.fn(async (..._a: unknown[]) => {}),
  scmPrCreate: vi.fn(async (..._a: unknown[]) => 'https://github.com/o/r/pull/43')
}))
vi.mock('../../lib/api', async (orig) => ({ ...(await orig<object>()), ...calls }))
vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false }
}))
const { TooltipProvider } = await import('../../components/ui/tooltip')
const { StackMap } = await import('./StackMap')
const { PrComposer } = await import('./PrComposer')

const target = { projectId: 'p1' }
const pr: PrInfo = {
  number: 42,
  url: 'u',
  title: 'Limit logins',
  base: 'nexum/api',
  state: 'open',
  checks: 'passing',
  runs: []
}
const stack = (below: PrStack['entries'][number]['status'] = 'approved'): PrStack => ({
  number: 7,
  base: 'main',
  queue: false,
  method: 'squash',
  entries: [
    { number: 41, title: 'Auth API', url: 'u41', status: below },
    { number: 42, title: 'Limit logins', url: 'u42', status: 'open' },
    { number: 43, title: 'Login screen', url: 'u43', status: 'draft' }
  ]
})
const show = (ui: React.ReactElement) => rtlRender(<TooltipProvider>{ui}</TooltipProvider>)

beforeEach(() => void vi.clearAllMocks())

test('merging through one asks first and names those below it, not those above', async () => {
  calls.scmStack.mockResolvedValue(stack())
  const onChange = vi.fn()
  show(<StackMap target={target} pr={pr} onChange={onChange} />)
  expect(await screen.findByText('2 of 3 · into main')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Merge through #42 · PRs: 2' }))
  const dialog = await screen.findByRole('dialog')
  expect(dialog).toHaveTextContent('#41 Auth API #42 Limit logins')
  expect(dialog).not.toHaveTextContent('#43')
  expect(dialog).toHaveTextContent('Squash and merge')
  expect(calls.scmStackMerge).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Merge' }))
  await waitFor(() => expect(onChange).toHaveBeenCalled())
  expect(calls.scmStackMerge).toHaveBeenCalledWith(target, 42, false, 'squash')
})

test('one below that is a draft blocks it; one merged already is not counted', async () => {
  calls.scmStack.mockResolvedValue(stack('draft'))
  const { unmount } = show(<StackMap target={target} pr={pr} onChange={() => {}} />)
  expect(await screen.findByRole('button', { name: /^Merge through/ })).toBeDisabled()
  unmount()
  calls.scmStack.mockResolvedValue(stack('merged'))
  show(<StackMap target={target} pr={pr} onChange={() => {}} />)
  expect(await screen.findByRole('button', { name: 'Merge through #42 · PRs: 1' })).toBeEnabled()
})

test('outside a stack there is nothing', async () => {
  calls.scmStack.mockResolvedValue(null)
  show(<StackMap target={target} pr={pr} onChange={() => {}} />)
  await waitFor(() => expect(calls.scmStack).toHaveBeenCalled())
  expect(screen.queryByRole('region')).toBeNull()
})

/** The composer, for a branch pushed already. */
function composer(base: string) {
  const scm = {
    base,
    busy: null,
    setComposer: vi.fn(),
    loadPr: vi.fn(async () => {}),
    run: async (_op: string, fn: () => Promise<unknown>) => fn().then(() => true)
  } as unknown as Scm
  const st = {
    branch: 'nexum/login',
    upstream: 'origin/nexum/login',
    ahead: 0,
    files: [] as GitStatus['files']
  } as GitStatus
  show(<PrComposer target={target} st={st} session={undefined} scm={scm} />)
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Login screen' } })
}

test('a base with its own pull request offers a stack, and the new one joins it', async () => {
  calls.scmStackParent.mockResolvedValue({ number: 42, title: 'Limit logins' })
  composer('nexum/api')
  expect(await screen.findByRole('checkbox', { name: /Stack this PR above #42/ })).toBeChecked()
  await userEvent.click(screen.getByRole('button', { name: 'Create PR in stack' }))
  await waitFor(() => expect(calls.scmStackAdd).toHaveBeenCalledWith(target, 42, 43))
})

test('unticked, or with nothing to stack on, it is an ordinary pull request', async () => {
  calls.scmStackParent.mockResolvedValue({ number: 42, title: 'Limit logins' })
  composer('nexum/api')
  await userEvent.click(await screen.findByRole('checkbox', { name: /Stack this PR/ }))
  await userEvent.click(screen.getByRole('button', { name: 'Create pull request' }))
  await waitFor(() => expect(calls.scmPrCreate).toHaveBeenCalled())
  expect(calls.scmStackAdd).not.toHaveBeenCalled()
})
