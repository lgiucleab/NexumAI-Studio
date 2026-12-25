/** Tests for the Usage page: what matters first, each account's limits, and the cost last. */
import { act, render, screen, within } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Account, AccountUsage, UsageSnapshot } from '../../lib/api'

const H = 3_600_000
const NOW = Date.now()

/** Every `since` usageHistory was called with, and what it answers. */
const calls: number[] = []
let answer: AccountUsage[] = []
vi.mock('../../lib/api', () => ({
  usageHistory: async (since: number) => {
    calls.push(since)
    return answer
  }
}))

await import('../../i18n')
const { useApp } = await import('../../stores/app')
const { LimitsScreen } = await import('./LimitsScreen')

const acct = (id: string, client: Account['client']): Account => ({
  id,
  client,
  name: id,
  color: '#d97757',
  configDir: null,
  icon: null,
  createdAt: 1
})
/** A five-hour reading `ago` ms before now. */
const snap = (ago: number, pct: number, resetIn: number): UsageSnapshot => ({
  ts: NOW - ago,
  status: null,
  costUsd: null,
  usage: {
    five_hour_pct: pct,
    five_hour_resets_at: new Date(NOW + resetIn).toISOString(),
    seven_day_pct: 41,
    seven_day_resets_at: new Date(NOW + 72 * H).toISOString()
  }
})

beforeEach(() => {
  calls.length = 0
  localStorage.clear()
  answer = [
    // 20% an hour, at 60% now, resets in 3 h: runs out in about 2 h.
    { accountId: 'Main', snapshots: [snap(2 * H, 20, 3 * H), snap(0, 60, 3 * H)], costUsd: 100 },
    { accountId: 'Work', snapshots: [], costUsd: 50 },
    { accountId: 'Cx', snapshots: [], costUsd: 0 }
  ]
  useApp.setState({
    accounts: [acct('Main', 'claude'), acct('Work', 'claude'), acct('Gm', 'gemini')]
  })
})

test('first what matters, then each account with its limits', async () => {
  answer = [
    { accountId: 'Main', snapshots: [snap(0, 96, H)], costUsd: 0 },
    { accountId: 'Work', snapshots: [snap(0, 8, 4 * H)], costUsd: 0 }
  ]
  render(<LimitsScreen />)
  expect(await screen.findByText('Claude · Main is almost full')).toBeInTheDocument()
  expect(
    screen.getByText('It resets in 60 minutes. Claude · Work has the most room now.')
  ).toBeInTheDocument()
  const list = within(screen.getByRole('list', { name: 'Limits' }))
  expect(list.getAllByRole('listitem')).toHaveLength(2)
  expect(list.getByText('96% used')).toBeInTheDocument()
  expect(list.getAllByText('41% used')).toHaveLength(2)
})

test('a warning only when it runs out before it resets', async () => {
  render(<LimitsScreen />)
  expect(await screen.findByText('At this speed it runs out in 2 hours.')).toBeInTheDocument()
  // 30% an hour ago and now 31%: it lasts.
  answer = [{ accountId: 'Main', snapshots: [snap(H, 30, 3 * H), snap(0, 31, 3 * H)], costUsd: 0 }]
  act(() => useApp.setState({ usage: {} }))
  expect(await screen.findByText('31% used')).toBeInTheDocument()
  expect(screen.queryByText(/At this speed/)).toBeNull()
  expect(screen.getByText('No account is close to its limit')).toBeInTheDocument()
})

test('an account with no readings says when they come; an agent that never tells is named', async () => {
  // A bare status has no percent: it counts as no reading.
  const empty = {
    ...snap(0, 0, H),
    usage: { ...snap(0, 0, H).usage, five_hour_pct: null, seven_day_pct: null }
  }
  answer = [{ accountId: 'Main', snapshots: [empty], costUsd: 0 }]
  render(<LimitsScreen />)
  expect(await screen.findAllByText(/after the next message/)).toHaveLength(2)
  expect(screen.getByText('Gemini doesn’t share its limits.')).toBeInTheDocument()
})

test('the cost comes last, in euros at the rate of this device, for the time chosen', async () => {
  localStorage.setItem('nexum.eurPerUsd', '1')
  render(<LimitsScreen />)
  const cost = within(screen.getByRole('region', { name: 'What it would cost without a plan' }))
  expect(await cost.findByText('€150.00')).toBeInTheDocument()
  expect(cost.getByText('Claude · Main').nextSibling).toHaveTextContent('€100.00')
  // Gemini cost nothing: no row.
  expect(cost.queryByText(/Gm/)).toBeNull()
  expect(Math.abs(calls[0] - (Date.now() - 7 * 24 * H))).toBeLessThan(5_000)
})

test('without an account there is one thing to do: add one', () => {
  useApp.setState({ accounts: [] })
  render(<LimitsScreen />)
  expect(screen.getByText('No usage yet')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Add an account' })).toBeInTheDocument()
})
