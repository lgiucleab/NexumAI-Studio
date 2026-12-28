/** Tests for Settings → Agents: each agent's state and its one next step. */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Account, AgentInfo, ClientKind } from '../../../lib/api'
import en from '../../../i18n/en.json' with { type: 'json' }
import { usePolicy } from '../../../lib/policy'

const api = vi.hoisted(() => ({
  agentsList: vi.fn(),
  clientsCheck: vi.fn(),
  clientsInstall: vi.fn(async () => 'pty'),
  accountsLogin: vi.fn(async () => 'pty'),
  openLink: vi.fn(async () => undefined)
}))
vi.mock('../../../lib/api', () => api)
/** The live fake terminal's exit callback. */
const term = { exit: (() => {}) as (code: number | null) => void }
vi.mock('../../../components/Terminal', async () => {
  const { useEffect } = await import('react')
  return {
    Terminal: (p: {
      open: (c: number, r: number, ch: unknown) => Promise<string>
      onExit?: (code: number | null) => void
    }) => {
      const { open, onExit } = p
      useEffect(() => {
        void open(80, 24, {})
        term.exit = onExit ?? (() => {})
      }, [open, onExit])
      return null
    }
  }
})

await import('../../../i18n')
const { AgentsSection: Section } = await import('./Agents')
const { TooltipProvider } = await import('../../../components/ui/tooltip')
const { useApp } = await import('../../../stores/app')
const { useSetup } = await import('../../../stores/setup')

/** The section, with the app's tooltip provider. */
const AgentsSection = () => (
  <TooltipProvider>
    <Section />
  </TooltipProvider>
)

const T = en.settings.agents
const info = (client: ClientKind, over: Partial<AgentInfo> = {}): AgentInfo => ({
  client,
  binary: client,
  updates: false,
  installed: true,
  version: '1.0.0',
  needs: null,
  severalAccounts: true,
  loginSlash: null,
  steers: true,
  terminal: true,
  docs: 'https://example.com',
  ...over
})
const claude: Account = {
  id: 'a1',
  client: 'claude',
  name: 'Work',
  color: '#fff',
  configDir: null,
  icon: null,
  createdAt: 1
}
/** The row naming `name`. */
const row = (name: string) => screen.getByText(name).closest('li')!

beforeEach(() => {
  vi.clearAllMocks()
  api.agentsList.mockResolvedValue([
    info('claude'),
    info('gemini', { needs: '0.68.0', version: '0.60.0' }),
    info('open_code'),
    info('grok', { installed: false, version: null })
  ])
  useApp.setState({ accounts: [claude], status: {} })
  useSetup.setState({ agents: {} })
})

test('each agent shows its state and only its next step', async () => {
  render(<AgentsSection />)
  await screen.findByText('Claude')
  expect(row('Claude')).toHaveTextContent(T.ready)
  expect(row('Claude')).not.toHaveTextContent(T.beta)
  expect(row('Gemini')).toHaveTextContent('Needs 0.68.0 or later')
  expect(within(row('Gemini')).getByRole('button', { name: /Update/ })).toBeInTheDocument()
  expect(within(row('OpenCode')).getByRole('button', { name: /Sign in/ })).toBeInTheDocument()
  expect(row('Grok')).toHaveTextContent(T.beta)
  expect(within(row('Grok')).getByRole('button', { name: /Install/ })).toBeInTheDocument()
})

test('an account known to be signed out offers Sign in', async () => {
  useApp.setState({ status: { a1: { signedIn: false, method: null } } })
  render(<AgentsSection />)
  await screen.findByText('Claude')
  expect(within(row('Claude')).getByRole('button', { name: /Sign in/ })).toBeInTheDocument()
})

test('the search narrows the list', async () => {
  render(<AgentsSection />)
  await screen.findByText('Grok')
  await userEvent.type(screen.getByRole('searchbox'), 'gro')
  expect(screen.getAllByRole('listitem')).toHaveLength(1)
  await userEvent.type(screen.getByRole('searchbox'), 'zzz')
  expect(screen.getByText(T.none)).toBeInTheDocument()
})

test('Install shows the command first, runs it, then reads the agents again', async () => {
  api.clientsCheck.mockResolvedValue({
    installed: false,
    method: { kind: 'script', command: 'curl grok' },
    node: 'ok',
    commands: ['curl grok']
  })
  render(<AgentsSection />)
  await screen.findByText('Grok')
  fireEvent.click(within(row('Grok')).getByRole('button', { name: /Install/ }))
  expect(await screen.findByText('curl grok')).toBeInTheDocument()
  expect(api.clientsInstall).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.market.runAndInstall }))
  await waitFor(() => expect(api.clientsInstall).toHaveBeenCalled())
  api.agentsList.mockResolvedValue([info('grok')])
  term.exit(0)
  await waitFor(() => expect(row('Grok')).toHaveTextContent(en.setup.installed))
})

test('without an install command it links the vendor page', async () => {
  api.clientsCheck.mockResolvedValue({
    installed: false,
    method: null,
    node: 'ok',
    commands: []
  })
  render(<AgentsSection />)
  await screen.findByText('Grok')
  fireEvent.click(within(row('Grok')).getByRole('button', { name: /Install/ }))
  fireEvent.click(await screen.findByRole('button', { name: T.docs }))
  expect(api.openLink).toHaveBeenCalledWith('https://example.com')
})

test('an agent the organization does not allow says so and offers nothing', async () => {
  usePolicy.setState({ allowed: ['claude'] })
  render(<AgentsSection />)
  await screen.findByText('Claude')
  expect(row('Claude')).toHaveTextContent(T.ready)
  expect(row('Grok')).toHaveTextContent(en.policy.notAllowed)
  expect(within(row('Grok')).queryByRole('button')).toBeNull()
  usePolicy.setState({ allowed: null })
})
