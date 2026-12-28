/** Tests for the Resources panel: the total, names, order, End asks first, and a failed reading. */
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Resources } from '../../lib/api'

const read = vi.fn<() => Promise<Resources>>()
const ptyKill = vi.fn(async (_id: string) => {})
vi.mock('../../lib/api', async (orig) => ({
  ...(await orig<object>()),
  resourcesRead: () => read(),
  ptyKill: (id: string) => ptyKill(id)
}))

const { default: en } = await import('../../i18n/en.json')
const { useApp, initialState } = await import('../../stores/app')
const { measure, useResources } = await import('./resources')
const { ResourcesSegment } = await import('./ResourcesSegment')

const R = en.statusBar.resources
const GB = 1e9
const load = (cpu: number, memory: number, programs = 1) => ({ cpu, memory, programs })

beforeEach(async () => {
  ptyKill.mockClear()
  read.mockReset()
  read.mockResolvedValue({
    app: load(3, GB / 2),
    chats: [{ sessionId: 's1', idle: 125, load: load(18, GB / 4, 2) }],
    terminals: [{ id: 'pty-9', folder: 'web', load: load(6.4, GB, 3) }]
  })
  useApp.setState({
    ...initialState,
    projects: [{ id: 'p1', name: 'demo-app' } as never],
    sessions: {
      p1: [{ id: 's1', projectId: 'p1', title: 'Fix the login bug', client: 'claude' } as never]
    }
  })
  useResources.setState({ now: null, error: null, open: false })
  await measure()
})

test('the bar shows the memory in use; the panel lists what uses it, the biggest first', async () => {
  render(<ResourcesSegment />)
  const bar = screen.getByRole('button', { name: R.aria.replace('{{memory}}', '1.8 GB') })
  await userEvent.click(bar)
  expect(screen.getByText('1.8 GB · 27% CPU')).toBeInTheDocument()
  const rows = screen.getAllByRole('listitem').map((r) => r.textContent)
  expect(rows).toHaveLength(3)
  expect(rows[0]).toContain('500 MB')
  expect(rows[1]).toContain('Terminal · web · Programs: 3')
  expect(rows[2]).toContain('Fix the login bug')
  expect(rows[2]).toContain('demo-app · Idle: 2 hr')
})

test('End asks first, then ends just that and measures again', async () => {
  const user = userEvent.setup()
  const stop = vi.fn(async () => {})
  useApp.setState({ stop })
  render(<ResourcesSegment />)
  await user.click(screen.getByRole('button', { name: /^Resources/ }))
  await user.click(screen.getByRole('button', { name: 'End Fix the login bug' }))
  let ask = screen.getByRole('dialog', { name: R.ask })
  expect(within(ask).getByText(R.askChat)).toBeInTheDocument()
  await user.click(within(ask).getByRole('button', { name: R.cancel }))
  expect(stop).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'End Fix the login bug' }))
  ask = screen.getByRole('dialog', { name: R.ask })
  const before = read.mock.calls.length
  await user.click(within(ask).getByRole('button', { name: R.end }))
  expect(stop).toHaveBeenCalledWith('s1')
  await waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(before))
  // A terminal that another window shows is ended by its id.
  await user.click(screen.getByRole('button', { name: 'End Terminal' }))
  await user.click(
    within(screen.getByRole('dialog', { name: R.ask })).getByRole('button', { name: R.end })
  )
  expect(ptyKill).toHaveBeenCalledWith('pty-9')
})

test('a failed reading keeps the last one and says why', async () => {
  read.mockRejectedValue({ code: 'resources.failed', message: 'x' })
  await measure()
  render(<ResourcesSegment />)
  await userEvent.click(screen.getByRole('button', { name: /^Resources/ }))
  expect(await screen.findByText(en.errors.resources.failed)).toBeInTheDocument()
  expect(screen.getAllByRole('listitem')).toHaveLength(3)
})
