/** Tests for the plugins screen: banners, the installed rows, their actions and plugin sync. */
import {
  act,
  cleanup,
  fireEvent,
  render as rtlRender,
  screen,
  waitFor
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'
import type * as Api from '../../lib/api'
import { TooltipProvider } from '../../components/ui/tooltip'
import type { Account, ItemsPage, MarketItem } from '../../lib/api'
import { initialState, useApp } from '../../stores/app'
import { initialMarket, useMarket } from '../../stores/market'
import { PluginsScreen } from './PluginsScreen'

/** What plugin sync answers: on or off, and the plugins from other computers. */
const syncReply = vi.hoisted(() => ({
  on: false,
  synced: [] as { itemId: string; name: string }[]
}))
vi.mock('../../lib/api', async (orig) => ({
  ...(await orig<typeof Api>()),
  marketSyncGet: async () => syncReply.on,
  marketSynced: async () => syncReply.synced
}))

/** Renders inside the tooltip provider, as the app does. */
const render = (ui: React.ReactElement) => rtlRender(<TooltipProvider>{ui}</TooltipProvider>)

const account: Account = {
  id: 'a1',
  client: 'claude',
  name: 'Work',
  color: '#d97757',
  configDir: null,
  icon: null,
  createdAt: 1
}
/** An item with overrides. */
const item = (id: string, extra: Partial<MarketItem> = {}): MarketItem => ({
  id,
  name: id,
  description: '',
  kinds: { plugin: true, skill: false, connector: false },
  source: 'market',
  version: null,
  author: null,
  hooks: false,
  setup: false,
  popularity: null,
  updated: null,
  url: null,
  installed: true,
  enabled: true,
  verbs: ['uninstall', 'disable'],
  ...extra
})
/** Shows `page` with the store's loaders stubbed; `only` picks the Skills page. */
function show(page: Partial<ItemsPage>, accounts: Account[] = [account], only?: 'skills') {
  useApp.setState({ ...initialState, ready: 'ok', accounts })
  useMarket.setState({
    ...initialMarket,
    accountByClient: accounts.length ? { claude: 'a1' } : {},
    page: { items: [], total: 0, catalog: null, cliMissing: false, ...page },
    load: async () => {},
    loadMarketplaces: async () => {}
  })
  render(<PluginsScreen only={only} />)
}

/** The actions the screen ran. */
let runs: unknown[] = []

beforeEach(() => {
  useMarket.setState(initialMarket)
  syncReply.on = false
  syncReply.synced = []
  runs = []
})

/** Stubs the store's run so actions are recorded. */
function recordRuns() {
  useMarket.setState({
    run: async (action) => {
      runs.push(action)
      return []
    }
  })
}

test('rows render description as text', () => {
  const evil = '<img src=x onerror=alert(1)>'
  show({ items: [item('p1', { description: evil })], total: 1 })
  expect(screen.getByText(new RegExp(evil.replace(/[()]/g, '\\$&')))).toBeInTheDocument()
  expect(document.querySelector('img[src=x]')).toBeNull()
})

test('a connector says whether it works; how it runs waits in its details', () => {
  const connector = (id: string, health: 'works' | 'failed') =>
    item(id, {
      description: 'stdio · npx',
      source: 'mcp',
      health,
      kinds: { plugin: false, skill: false, connector: true }
    })
  show({ items: [connector('linear', 'works'), connector('postgres', 'failed')], total: 2 })
  expect(screen.getByText('Connector · Works')).toBeInTheDocument()
  expect(screen.getByText("Connector · Doesn't answer")).toBeInTheDocument()
  expect(screen.queryByText(/stdio/)).toBeNull()
  expect(screen.getAllByRole('button', { name: en.market.seeWhy })).toHaveLength(1)
})

test('one menu picks any account of any provider', async () => {
  const codex = { ...account, id: 'x1', client: 'codex' as const, name: 'Side' }
  show({}, [account, codex])
  await userEvent.click(screen.getByRole('button', { name: /Choose account/ }))
  // A provider with no account offers to add one.
  expect(screen.getByRole('menuitem', { name: 'Add a Gemini account' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('menuitem', { name: 'Side' }))
  expect(useMarket.getState().client).toBe('codex')
  expect(useMarket.getState().accountByClient.codex).toBe('x1')
})

test('Add is one button: a connector, or from a source', async () => {
  show({ items: [item('p1')], total: 1 })
  await userEvent.click(screen.getByRole('button', { name: en.market.catalog.add }))
  await userEvent.click(screen.getByRole('menuitem', { name: en.market.addFromSource }))
  expect(screen.getByRole('dialog', { name: en.market.addFromSource })).toBeInTheDocument()
})

test('hooks flag shown only for items with hooks', () => {
  show({ items: [item('p1', { hooks: true }), item('p2')], total: 2 })
  expect(screen.getAllByTestId('hooks-flag')).toHaveLength(1)
})

test('items are grouped, and a known service gets its logo', () => {
  show({
    items: [
      item('github', { kinds: { plugin: false, skill: false, connector: true } }),
      item('my-skill', { kinds: { plugin: false, skill: true, connector: false } }),
      item('not-installed', { installed: false })
    ],
    total: 3
  })
  expect(screen.getByText('Connectors')).toBeInTheDocument()
  expect(screen.getByText('Skills')).toBeInTheDocument()
  expect(screen.queryByText('not-installed')).toBeNull()
  // One installed connector logo; the catalogue below adds one per catalogue connector.
  const catalog = screen.getByRole('region', { name: 'Connector catalogue' })
  const logos = screen.getAllByTestId('service-logo')
  expect(logos.filter((l) => !catalog.contains(l))).toHaveLength(1)
})

test('the switch disables and Remove uninstalls; a connector is removed by name', async () => {
  recordRuns()
  show({
    items: [
      item('p1'),
      item('c1', {
        name: 'Linear',
        kinds: { plugin: false, skill: false, connector: true },
        verbs: ['remove']
      })
    ],
    total: 2
  })
  fireEvent.click(screen.getByRole('switch', { name: 'p1 on' }))
  fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0])
  fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[1])
  await waitFor(() => expect(runs).toHaveLength(3))
  expect(runs).toContainEqual({ kind: 'disable', id: 'p1' })
  expect(runs).toContainEqual({ kind: 'uninstall', id: 'p1' })
  expect(runs).toContainEqual({ kind: 'connectorRemove', name: 'Linear' })
})

test("plugins from other computers that aren't here offer Install", async () => {
  syncReply.on = true
  syncReply.synced = [
    { itemId: 'p1', name: 'p1' },
    { itemId: 'elsewhere@market', name: 'Elsewhere' }
  ]
  show({ items: [item('p1')], total: 1 })
  expect(await screen.findByText('On your other computers')).toBeInTheDocument()
  expect(screen.getByText('Elsewhere')).toBeInTheDocument()
  expect(screen.getAllByRole('button', { name: 'Install' })).toHaveLength(1)
  expect(screen.getByRole('switch', { name: 'Sync to my other computers' })).toBeChecked()
})

test('no accounts shows the add-account banner', () => {
  show({}, [])
  fireEvent.click(screen.getByRole('button', { name: 'Add a Claude account' }))
  expect(screen.getByRole('radio', { name: /^Claude/ })).toHaveAttribute('aria-checked', 'true')
})

test('cli missing shows the banner', () => {
  show({ cliMissing: true })
  expect(screen.getByText(/Claude CLI not found/)).toBeInTheDocument()
})

test('nothing installed says so', () => {
  show({ items: [], total: 0 })
  expect(screen.getByText(/Nothing installed for Claude yet/)).toBeInTheDocument()
})

test('while the first page loads, the list says so after 200 ms', async () => {
  show({})
  act(() => useMarket.setState({ page: null, busy: true }))
  expect(screen.queryByText('Loading…')).toBeNull()
  expect(await screen.findByText('Loading…')).toBeInTheDocument()
})

test('the Skills page lists only the installed skills, with a search box once there are many', () => {
  const skill = (id: string) =>
    item(id, { kinds: { plugin: false, skill: true, connector: false } })
  const few = [item('big-plugin'), skill('pdf-tools'), skill('review-pr')]
  show({ items: few }, [account], 'skills')
  expect(screen.queryByRole('searchbox')).toBeNull()
  cleanup()
  const more = Array.from({ length: 7 }, (_, i) => skill(`other-${i}`))
  show({ items: [...few, ...more] }, [account], 'skills')
  expect(screen.getByRole('heading', { level: 2, name: en.rail.pages.skills })).toBeInTheDocument()
  expect(screen.queryByText('big-plugin')).toBeNull()
  expect(screen.getByText('pdf-tools')).toBeInTheDocument()
  fireEvent.change(screen.getByRole('searchbox', { name: en.rail.skills.search }), {
    target: { value: 'review' }
  })
  expect(screen.queryByText('pdf-tools')).toBeNull()
  expect(screen.getByText('review-pr')).toBeInTheDocument()
  // Browsing and plugin sync stay on the Plugins page.
  expect(screen.queryByRole('switch', { name: en.market.syncTitle })).toBeNull()
})
