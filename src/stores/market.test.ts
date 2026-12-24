/** Tests for the market store, with the backend API and the app store mocked. */
import { successToasts } from '../test/toasts'
import en from '../i18n/en.json'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Account, ItemsPage } from '../lib/api'

/** Every API call made, by wrapper name. */
const calls: Record<string, unknown[][]> = {}
/** What each mocked wrapper does. */
let impl: Record<string, (...args: unknown[]) => unknown> = {}
const NAMES = ['marketItems', 'marketDetails', 'marketMarketplaces', 'marketRun']
/** Errors the store sent to the app store's error bar. */
const appErrors: unknown[] = []
vi.mock('../lib/api', () =>
  Object.fromEntries(
    NAMES.map((name) => [
      name,
      async (...args: unknown[]) => {
        ;(calls[name] ??= []).push(args)
        return impl[name]?.(...args)
      }
    ])
  )
)

/** The accounts the mocked app store holds. */
let accounts: Account[] = []
vi.mock('./app', () => ({
  useApp: {
    getState: () => ({ accounts }),
    setState: (s: { error: unknown }) => void appErrors.push(s.error)
  }
}))

const { useMarket, initialMarket, targetAccounts } = await import('./market')

/** An account of `client` with id `id`. */
const acct = (id: string, client: Account['client']): Account => ({
  id,
  client,
  name: id,
  color: '#d97757',
  configDir: null,
  icon: null,
  createdAt: 1
})
/** An empty items page whose total tags which request it answers. */
const page = (total: number): ItemsPage => ({ items: [], total, catalog: null, cliMissing: false })

beforeEach(() => {
  appErrors.length = 0
  for (const k of Object.keys(calls)) {
    delete calls[k]
  }
  impl = {}
  accounts = [acct('c1', 'claude'), acct('c2', 'claude'), acct('x1', 'codex')]
  useMarket.setState(initialMarket)
})

/** A row of one kind. */
const row = (id: string, kind: 'plugin' | 'skill' | 'connector', enabled = true) =>
  ({
    id,
    enabled,
    kinds: { plugin: false, skill: false, connector: false, [kind]: true }
  }) as ItemsPage['items'][number]
/** A page of rows. */
const rows = (...items: ItemsPage['items']): ItemsPage => ({ ...page(items.length), items })
/** The ids shown. */
const shown = () => useMarket.getState().page?.items.map((i) => i.id)

test('plugins and skills show while the connectors are still tried', async () => {
  let tried: (p: ItemsPage) => void = () => {}
  const all = rows(row('p', 'plugin'), row('s', 'skill'), row('c', 'connector'))
  impl.marketItems = (_a, _v, section) =>
    section === 'plugins'
      ? rows(row('p', 'plugin'))
      : section === 'skills'
        ? rows(row('s', 'skill'))
        : new Promise<ItemsPage>((r) => (tried = r))
  useMarket.getState().setClient('claude')
  const load = useMarket.getState().load()
  await vi.waitFor(() => expect(calls.marketItems).toHaveLength(3))
  expect(shown()).toHaveLength(2)
  expect(useMarket.getState()).toMatchObject({ busy: false, checking: true })
  tried(all)
  await load
  expect(shown()).toEqual(['p', 's', 'c'])
  expect(useMarket.getState().checking).toBe(false)

  // Another account and back: its last list is there at once.
  useMarket.getState().setAccount('c2')
  expect(shown()).toBeUndefined()
  useMarket.getState().setAccount('c1')
  expect(shown()).toEqual(['p', 's', 'c'])
})

test('a switch moves at once, and the connectors stay in the list', async () => {
  useMarket.getState().setClient('claude')
  useMarket.setState({ page: rows(row('p', 'plugin'), row('c', 'connector')) })
  let ran: (r: unknown[]) => void = () => {}
  impl.marketRun = () => new Promise<unknown[]>((r) => (ran = r))
  impl.marketItems = (_a, _v, section) =>
    section === 'all' ? new Promise(() => {}) : rows(row('p', 'plugin', false))
  void useMarket.getState().run({ kind: 'disable', id: 'p' })
  expect(useMarket.getState().page?.items[0].enabled).toBe(false)
  ran([])
  await vi.waitFor(() => expect(useMarket.getState().checking).toBe(true))
  expect(shown()).toEqual(['p', 'c'])
})

test("setClient picks that provider's first account", () => {
  useMarket.getState().setClient('codex')
  const s = useMarket.getState()
  expect(s.client).toBe('codex')
  expect(s.accountByClient.codex).toBe('x1')
})

test('run with allAccounts targets every account of the provider only', async () => {
  impl.marketRun = () => []
  impl.marketItems = () => page(0)
  useMarket.getState().setClient('claude')
  useMarket.getState().setAllAccounts(true)
  expect(targetAccounts(useMarket.getState(), accounts).map((a) => a.id)).toEqual(['c1', 'c2'])
  await useMarket.getState().run({ kind: 'uninstall', id: 'p@m' })
  expect(calls.marketRun[0][0]).toEqual(['c1', 'c2'])
})

test('a slow load does not overwrite a newer search', async () => {
  let release: (p: ItemsPage) => void = () => {}
  impl.marketItems = (_a, _v, _s, search) =>
    search === 'slow' ? new Promise<ItemsPage>((r) => (release = r)) : page(2)
  useMarket.getState().setClient('claude')
  useMarket.setState({ search: 'slow' })
  const slow = useMarket.getState().load()
  useMarket.setState({ search: 'fast' })
  await useMarket.getState().load()
  release(page(1))
  await slow
  expect(useMarket.getState().page?.total).toBe(2)
})

test('run reloads the page and keeps results', async () => {
  const result = { accountId: 'c1', ok: true, message: 'done', shownCommand: null }
  impl.marketRun = () => [result]
  impl.marketItems = () => page(5)
  useMarket.getState().setClient('claude')
  const out = await useMarket.getState().run({ kind: 'install', id: 'p@m', accept: null })
  expect(out).toEqual([result])
  expect(calls.marketRun[0][0]).toEqual(['c1'])
  expect(calls.marketItems.map((c) => c[2])).toEqual(['plugins', 'skills', 'all'])
  expect(useMarket.getState().results).toEqual([result])
  expect(useMarket.getState().page?.total).toBe(5)
})

test('select quietly closes the panel when the item is gone', async () => {
  impl.marketDetails = () => Promise.reject({ code: 'market.invalid_id', message: 'x' })
  useMarket.getState().setClient('gemini')
  useMarket.setState({
    accountByClient: { gemini: 'x1' },
    selected: { item: {} as never, installFlow: 'terminal' }
  })
  await useMarket.getState().select('cloud-run', true)
  expect(useMarket.getState().selected).toBeNull()
  expect(appErrors).toEqual([])
})

test('setAccount clears the selected item and results', () => {
  useMarket.setState({
    selected: { item: {} as never, installFlow: 'direct' },
    results: [{ accountId: 'c1', ok: true, message: '', shownCommand: null }]
  })
  useMarket.getState().setAccount('c2')
  expect(useMarket.getState().selected).toBeNull()
  expect(useMarket.getState().results).toBeNull()
})

test('an install that worked in every account says so; a partial one leaves it to the results bar', async () => {
  const ok = { accountId: 'c1', ok: true, message: 'done', shownCommand: null }
  impl.marketRun = () => [ok]
  impl.marketItems = () => page(1)
  useMarket.getState().setClient('claude')
  await useMarket.getState().run({ kind: 'install', id: 'lint@market', accept: null })
  expect(successToasts()).toEqual([en.toast.installed.replace('{{name}}', 'lint')])
  impl.marketRun = () => [ok, { ...ok, accountId: 'c2', ok: false }]
  await useMarket.getState().run({ kind: 'uninstall', id: 'lint@market' })
  expect(successToasts()).toEqual([en.toast.installed.replace('{{name}}', 'lint')])
})

test('an update that worked in every account says so (Orca: "{name} updated")', async () => {
  impl.marketRun = () => [{ accountId: 'c1', ok: true, message: 'done', shownCommand: null }]
  impl.marketItems = () => page(1)
  useMarket.getState().setClient('claude')
  await useMarket.getState().run({ kind: 'update', id: 'lint@market', accept: null })
  expect(successToasts()).toContain('lint updated')
})
