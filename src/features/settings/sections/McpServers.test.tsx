/** Settings → MCP servers: a server for several accounts opens one queue of sign-ins. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import en from '../../../i18n/en.json'
import { useApp } from '../../../stores/app'

const has = vi.hoisted(() => new Set<string>())
const saved = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/api', async (orig) => ({
  ...(await orig<object>()),
  mcpServersList: async () => [],
  mcpServersKnown: async () => [],
  mcpServersSave: async (setup: { name: string }, places: { accountId: string }[], had = []) => {
    saved(setup, places, had)
    const now = places.map((p) => p.accountId).filter((id) => !(had as string[]).includes(id))
    now.forEach((id) => has.add(id))
    return now.map((accountId) => ({ accountId, ok: true, message: '', shownCommand: null }))
  },
  marketItems: async (id: string) => ({
    items: has.has(id)
      ? [{ id: 'docs', name: 'docs', description: 'HTTP · https://x.dev', health: 'needsSignIn' }]
      : []
  })
}))
const queue = vi.hoisted(() => vi.fn())
vi.mock('../../market/TerminalQueueDialog', () => ({
  TerminalQueueDialog: (p: { accounts: { id: string }[]; hint: string }) => {
    queue(
      p.accounts.map((a) => a.id),
      p.hint
    )
    return null
  }
}))
const { McpServersSection } = await import('./McpServers')

const account = (id: string, client: string) => ({ id, client, name: id }) as never

beforeEach(() => {
  has.clear()
  vi.clearAllMocks()
  useApp.setState({
    accounts: [account('work', 'claude'), account('home', 'claude'), account('codex', 'codex')],
    projects: []
  })
})

test('a server added to three accounts asks for the three sign-ins at once, and says why', async () => {
  render(<McpServersSection />)
  fireEvent.click(screen.getByRole('button', { name: en.mcp.add }))
  fireEvent.change(screen.getByLabelText(en.mcp.name), { target: { value: 'docs' } })
  fireEvent.change(screen.getByLabelText(en.mcp.target), { target: { value: 'https://x.dev/mcp' } })
  fireEvent.click(screen.getByText(en.mcp.others))
  fireEvent.click(screen.getByRole('button', { name: en.mcp.save }))
  await waitFor(() =>
    expect(queue).toHaveBeenLastCalledWith(
      ['work', 'home', 'codex'],
      expect.stringContaining(en.mcp.signInEach)
    )
  )
})

test('a server the agents have is taken over without adding it there again', async () => {
  has.add('work')
  render(<McpServersSection />)
  fireEvent.click(screen.getByText(en.mcp.others))
  fireEvent.click(await screen.findByRole('button', { name: en.mcp.manage }))
  const box = (name: string) => screen.getByRole('checkbox', { name: new RegExp(name) })
  expect(box('work')).toBeChecked()
  expect(box('work')).toBeDisabled()
  expect(box('home')).not.toBeChecked()
  fireEvent.click(box('home'))
  fireEvent.change(screen.getByLabelText(en.mcp.target), { target: { value: 'https://x.dev/mcp' } })
  fireEvent.click(screen.getByRole('button', { name: en.mcp.save }))
  await waitFor(() =>
    expect(saved).toHaveBeenCalledWith(
      { name: 'docs', target: 'https://x.dev/mcp', keys: [] },
      [
        { accountId: 'work', projectId: null },
        { accountId: 'home', projectId: null }
      ],
      ['work']
    )
  )
})
