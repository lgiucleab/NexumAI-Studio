/** `/mcp`: the chat's servers, signing in, reconnecting and turning one off. */
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import * as api from '../../lib/api'
import '../../i18n'
import { McpTray } from './McpTray'

vi.mock('../../lib/api', () => ({ sessionsMcp: vi.fn(), openLink: vi.fn(async () => {}) }))

const row = (name: string, status: api.McpServer['status'], more: Partial<api.McpServer> = {}) => ({
  name,
  status,
  tools: null,
  error: null,
  can_sign_in: false,
  can_reconnect: false,
  can_toggle: true,
  ...more
})
const servers = [
  row('figma', 'needs_auth', { can_sign_in: true, can_reconnect: true }),
  row('linear', 'connected', { tools: 24, can_reconnect: true }),
  row('postgres', 'failed', { can_reconnect: true, error: 'refused' })
]
const mcp = vi.mocked(api.sessionsMcp)

beforeEach(() => {
  mcp.mockReset().mockResolvedValue({ servers, url: null })
  vi.mocked(api.openLink).mockClear()
})
afterEach(() => vi.useRealTimers())

const item = (name: string) => screen.getByRole('listitem', { name })

test('each server says how it is and offers what helps', async () => {
  render(<McpTray sessionId="s" running={false} onClose={() => {}} />)
  expect(await screen.findByText('Connected · Tools: 24')).toBeInTheDocument()
  expect(within(item('linear')).queryByRole('button')).toBeNull()
  expect(within(item('postgres')).getByText(/refused/)).toBeInTheDocument()
  await userEvent.click(within(item('postgres')).getByRole('button', { name: 'Reconnect' }))
  expect(mcp).toHaveBeenLastCalledWith('s', { type: 'reconnect', server: 'postgres' })
  await userEvent.click(within(item('linear')).getByRole('switch'))
  expect(mcp).toHaveBeenLastCalledWith('s', { type: 'toggle', server: 'linear', enabled: false })
})

test('signing in opens the page the CLI named, then looks again until it is done', async () => {
  render(<McpTray sessionId="s" running={false} onClose={() => {}} />)
  await screen.findByText('figma')
  vi.useFakeTimers({ shouldAdvanceTime: true })
  mcp.mockResolvedValueOnce({ servers, url: 'https://figma.test/in' })
  await userEvent.click(within(item('figma')).getByRole('button', { name: 'Sign in' }))
  expect(api.openLink).toHaveBeenCalledWith('https://figma.test/in')
  mcp.mockResolvedValue({ servers: [row('figma', 'connected', { tools: 2 })], url: null })
  await act(() => vi.advanceTimersByTimeAsync(3100))
  expect(screen.getByText('Connected · Tools: 2')).toBeInTheDocument()
  const calls = mcp.mock.calls.length
  await act(() => vi.advanceTimersByTimeAsync(9000))
  expect(mcp.mock.calls.length).toBe(calls)
})

test('an agent that is not running, and one that refuses, say so', async () => {
  mcp.mockResolvedValue(null)
  const { rerender } = render(<McpTray sessionId="s" running={false} onClose={() => {}} />)
  expect(await screen.findByText(/Send a message first/)).toBeInTheDocument()
  // It started: its servers are asked for again.
  mcp.mockRejectedValue({ code: 'cli.failed', message: 'Server not found' })
  rerender(<McpTray sessionId="s" running onClose={() => {}} />)
  expect(await screen.findByRole('alert')).toBeInTheDocument()
})
