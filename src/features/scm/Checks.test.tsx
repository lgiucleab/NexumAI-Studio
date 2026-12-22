/** Tests for a pull request's checks: the log of a failed one, Fix with AI, and the sidebar's chip. */
import { render as rtlRender, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import type { CheckRun, PrInfo } from '../../lib/api'

const calls = vi.hoisted(() => ({
  scmCheckLog: vi.fn(async (..._a: unknown[]) => 'expected 429'),
  scmCheckRerun: vi.fn(async (..._a: unknown[]) => {}),
  scmOpenPrs: vi.fn(async (..._a: unknown[]): Promise<unknown> => []),
  openLink: vi.fn(async () => {})
}))
vi.mock('../../lib/api', async (orig) => ({ ...(await orig<object>()), ...calls }))
vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false }
}))
const { useApp, initialState } = await import('../../stores/app')
const { TooltipProvider } = await import('../../components/ui/tooltip')
const { session } = await import('../panes/testing')
const { useSend } = await import('../send/send')
const { Checks } = await import('./Checks')
const { refreshPrs, usePrs } = await import('./prs')

const run = (name: string, extra: Partial<CheckRun> = {}): CheckRun => ({
  name,
  workflow: 'CI',
  state: 'passing',
  url: `https://github.com/o/r/actions/runs/1/job/${name}`,
  job: true,
  startedAt: '2026-12-22T10:00:00Z',
  completedAt: '2026-12-22T10:02:14Z',
  ...extra
})
const pr = (...runs: CheckRun[]): PrInfo => ({
  number: 42,
  url: 'https://github.com/o/r/pull/42',
  title: 'Limit logins',
  base: 'main',
  state: 'open',
  checks: runs.some((r) => r.state === 'failing') ? 'failing' : 'passing',
  runs
})
const target = { sessionId: 's1' }
const render = (p: PrInfo, onChange = () => {}) =>
  rtlRender(
    <TooltipProvider>
      <Checks target={target} pr={p} onChange={onChange} />
    </TooltipProvider>
  )

beforeEach(() => {
  vi.clearAllMocks()
  usePrs.setState({ byProject: {} })
  useSend.setState({ request: null })
  useApp.setState({ ...initialState, sessions: { p1: [session('s1', { branch: 'nexum/fix' })] } })
})

test('a failed check shows its log and goes to the dialog, log included', async () => {
  render(pr(run('test', { state: 'failing' }), run('lint'), run('docs', { state: 'none' })))
  expect(calls.scmCheckLog).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: /^test/ }))
  expect(await screen.findByText('expected 429')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Fix with AI' }))
  await waitFor(() => expect(useSend.getState().request).not.toBeNull())
  const request = useSend.getState().request!
  expect(request.target).toEqual(target)
  expect(request.text).toContain('#42 (Limit logins)')
  expect(request.text).toContain('CI / test')
  expect(request.text).toContain('<log>\nexpected 429\n</log>')
})

test('running a check again reads the pull request once more', async () => {
  const onChange = vi.fn()
  render(pr(run('test', { state: 'failing' })), onChange)
  await userEvent.click(screen.getByRole('button', { name: /^test/ }))
  await userEvent.click(await screen.findByRole('button', { name: 'Run again' }))
  await waitFor(() => expect(onChange).toHaveBeenCalled())
  expect(calls.scmCheckRerun).toHaveBeenCalledWith(target, run('test').url)
})

test("another service's check has a page but no log", async () => {
  render(pr(run('deploy', { state: 'failing', job: false, url: 'https://ci.example.com/1' })))
  await userEvent.click(screen.getByRole('button', { name: /^deploy/ }))
  expect(await screen.findByText('GitHub has no log for this check.')).toBeInTheDocument()
  expect(calls.scmCheckLog).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: 'Run again' })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Open its page' }))
  expect(calls.openLink).toHaveBeenCalledWith('https://ci.example.com/1')
})

test('checks that passed are one line until opened', async () => {
  render(pr(run('build'), run('lint')))
  expect(screen.queryByText('lint')).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: /Passed: 2/ }))
  expect(screen.getByText('lint')).toBeInTheDocument()
})

test('a project is asked once for all its branches, and a refusal is not repeated at once', async () => {
  const failing = pr(run('test', { state: 'failing' }))
  calls.scmOpenPrs.mockResolvedValueOnce([{ branch: 'nexum/fix', pr: failing }])
  await refreshPrs()
  expect(calls.scmOpenPrs).toHaveBeenCalledExactlyOnceWith({ projectId: 'p1' })
  expect(usePrs.getState().byProject.p1['nexum/fix']).toEqual(failing)
  calls.scmOpenPrs.mockRejectedValue({ code: 'gh.missing', message: '' })
  await refreshPrs()
  await refreshPrs()
  expect(calls.scmOpenPrs).toHaveBeenCalledTimes(2)
})
