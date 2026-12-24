/**
 * The plugin marketplace's state: which provider and account it shows, the
 * section, view and search, the current page of items, the selected item and
 * the results of the last run. Errors show as toasts.
 * Only this file and `app.ts` talk to the backend.
 */
import { toast } from 'sonner'
import i18n from '../i18n'
import { toastError } from '../lib/toast'
import { create } from 'zustand'
import * as api from '../lib/api'
import type {
  Account,
  ApiError,
  ClientKind,
  MarketDetails,
  ItemsPage,
  MarketAction,
  Marketplace,
  RunResult,
  Section,
  View
} from '../lib/api'
import { useApp } from './app'

/** The market store's data. */
export type MarketState = {
  client: ClientKind
  /** The chosen account per provider. */
  accountByClient: Partial<Record<ClientKind, string>>
  /** Runs go to every account of `client` instead of the chosen one. */
  allAccounts: boolean
  section: Section
  view: View
  search: string
  page: ItemsPage | null
  /** Each account's last page, shown at once while it is read again. */
  pages: Record<string, ItemsPage>
  marketplaces: Marketplace[] | null
  showMarketplaces: boolean
  selected: MarketDetails | null
  /** The last run's per-account results, for the results bar. */
  results: RunResult[] | null
  busy: boolean
  /** The rows are there, and the connectors are still being tried. */
  checking: boolean
}

/** The market store's actions. */
export type MarketActions = {
  setClient(client: ClientKind): void
  setAccount(accountId: string): void
  setAllAccounts(all: boolean): void
  setSection(section: Section): void
  setView(view: View): void
  setSearch(search: string): void
  setShowMarketplaces(show: boolean): void
  /** Loads the page for the current filters; `refresh` skips the caches. */
  load(refresh?: boolean): Promise<void>
  loadMarketplaces(): Promise<void>
  /**
   * Opens an item's details; null closes them. `quiet` (a re-read after a
   * run) closes the panel instead of reporting an item that is gone.
   */
  select(id: string | null, quiet?: boolean): Promise<void>
  /**
   * Runs `action` in the target accounts (or only `accountIds`, for a re-run
   * after consent), keeps the results and reloads.
   */
  run(action: MarketAction, accountIds?: string[]): Promise<RunResult[]>
  /** Opens a skill's folder in the system file manager. */
  openFolder(id: string): Promise<void>
  /** Shows results gathered elsewhere (the terminal queue); null hides them. */
  recordResults(results: RunResult[] | null): void
}

/** The state on start and in tests. */
export const initialMarket: MarketState = {
  client: 'claude',
  accountByClient: {},
  allAccounts: false,
  section: 'all',
  view: 'installed',
  search: '',
  page: null,
  pages: {},
  marketplaces: null,
  showMarketplaces: false,
  selected: null,
  results: null,
  busy: false,
  checking: false
}

/** `page` with its plugins (or its loose skills) replaced by those of `fresh`. */
function withRows(page: ItemsPage | null, fresh: ItemsPage, of: 'plugins' | 'skills'): ItemsPage {
  const mine = ({ kinds }: ItemsPage['items'][number]) =>
    of === 'plugins' ? kinds.plugin : !kinds.plugin && !kinds.connector
  const kept = page?.items.filter((i) => !mine(i)) ?? []
  const items = [...fresh.items.filter(mine), ...kept]
  return { ...fresh, items, total: items.length }
}

/** The accounts a run goes to: every account of the provider, or the chosen one. */
export function targetAccounts(state: MarketState, accounts: Account[]): Account[] {
  const mine = accounts.filter((a) => a.client === state.client)
  if (state.allAccounts) {
    return mine
  }
  return mine.filter((a) => a.id === state.accountByClient[state.client])
}

export const useMarket = create<MarketState & MarketActions>()((set, get) => {
  /** Bumped per load; a response for an older number is dropped. */
  let seq = 0
  /** The chosen account of the current provider. */
  const current = () => get().accountByClient[get().client]
  /** Shows a rejection as an error toast and applies `extra`. */
  const fail = (e: unknown, extra: Partial<MarketState> = {}) => {
    toastError(e as ApiError)
    set(extra)
  }

  return {
    ...initialMarket,

    setClient(client) {
      const first = useApp.getState().accounts.find((a) => a.client === client)?.id
      const chosen = get().accountByClient[client] ?? first
      set({
        client,
        accountByClient: { ...get().accountByClient, [client]: chosen },
        page: get().pages[chosen ?? ''] ?? null,
        selected: null,
        results: null,
        marketplaces: null
      })
    },
    setAccount(accountId) {
      // The panel and results belonged to the other account.
      set({
        accountByClient: { ...get().accountByClient, [get().client]: accountId },
        page: get().pages[accountId] ?? null,
        selected: null,
        results: null
      })
    },
    setAllAccounts(allAccounts) {
      set({ allAccounts })
    },
    setSection(section) {
      set({ section })
    },
    setView(view) {
      set({ view })
    },
    setSearch(search) {
      set({ search })
    },
    setShowMarketplaces(showMarketplaces) {
      set({ showMarketplaces })
    },

    async load(refresh = false) {
      const accountId = current()
      const my = ++seq
      if (!accountId) {
        set({ page: null, busy: false, checking: false })
        return
      }
      const { view, section, search } = get()
      /** Shows a page, unless a newer load took over; false then. */
      const show = (page: ItemsPage, more: Partial<MarketState>) => {
        if (my !== seq) {
          return false
        }
        set({ page, pages: { ...get().pages, [accountId]: page }, ...more })
        return true
      }
      set({ busy: true, checking: false })
      try {
        // The whole list tries every connector, which takes seconds: the rest shows first.
        if (view === 'installed' && section === 'all' && !search) {
          for (const part of ['plugins', 'skills'] as const) {
            const fresh = await api.marketItems(accountId, view, part, '', refresh)
            const done = { busy: false, checking: true }
            if (!show(withRows(get().page, fresh, part), done)) {
              return
            }
          }
        }
        const page = await api.marketItems(accountId, view, section, search, refresh)
        show(page, { busy: false, checking: false })
      } catch (e) {
        if (my === seq) {
          fail(e, { busy: false, checking: false })
        }
      }
    },

    async loadMarketplaces() {
      const accountId = current()
      if (!accountId) {
        return
      }
      try {
        set({ marketplaces: await api.marketMarketplaces(accountId) })
      } catch (e) {
        fail(e)
      }
    },

    async select(id, quiet = false) {
      const accountId = current()
      if (!id || !accountId) {
        set({ selected: null })
        return
      }
      try {
        set({ selected: await api.marketDetails(accountId, id) })
      } catch (e) {
        if (quiet && (e as ApiError)?.code === 'market.invalid_id') {
          set({ selected: null })
        } else {
          fail(e)
        }
      }
    },

    async run(action, accountIds) {
      const ids = accountIds ?? targetAccounts(get(), useApp.getState().accounts).map((a) => a.id)
      if (ids.length === 0) {
        return []
      }
      const page = get().page
      set({ busy: true })
      // A switch moves at once; the reload puts it back if the CLI refused.
      if (page && (action.kind === 'enable' || action.kind === 'disable')) {
        const enabled = action.kind === 'enable'
        const items = page.items.map((i) => (i.id === action.id ? { ...i, enabled } : i))
        set({ page: { ...page, items } })
      }
      let results: RunResult[] = []
      try {
        results = await api.marketRun(ids, action)
        set({ results })
        // A partial run is the results bar's to explain; only a clean one gets a toast.
        const done = {
          install: 'toast.installed',
          uninstall: 'toast.removed',
          update: 'toast.updated'
        }[action.kind as string]
        if (done && 'id' in action && results.length > 0 && results.every((r) => r.ok)) {
          toast.success(i18n.t(done, { name: action.id.split('@')[0] }))
        }
      } catch (e) {
        fail(e)
      }
      set({ busy: false })
      await get().load()
      return results
    },

    async openFolder(id) {
      const accountId = current()
      if (!accountId) {
        return
      }
      try {
        await api.marketOpenFolder(accountId, id)
      } catch (e) {
        fail(e)
      }
    },

    recordResults(results) {
      set({ results })
    }
  }
})
