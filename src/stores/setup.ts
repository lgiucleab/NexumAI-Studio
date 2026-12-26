/**
 * New-device setup: for every account, is its CLI installed here and is it
 * signed in? Drives Settings → Accounts and agents → "This device", the sidebar notice
 * (spec 3.8: Orca's non-blocking notices, never a modal) and the getting-started step.
 * Rows load after a join or recovery (once the merge is done) and on start.
 */
import { create } from 'zustand'
import * as api from '../lib/api'
import type { Account, AccountStatus, AgentInfo, ClientCheck, ClientKind } from '../lib/api'
import { useApp } from './app'
import { useSettings } from './settings'

/** What a row offers next. */
export type RowState = 'install' | 'steps' | 'installing' | 'signIn' | 'signedIn'
/** One account in the dialog; `status` null = its CLI cannot tell (Gemini, OpenCode). */
export type SetupRow = {
  account: Account
  check: ClientCheck
  status: AccountStatus | null
  state: RowState
}

/** Set when the user dismisses the sidebar notice. */
const OFF_KEY = 'nexum.setupDevice.off'

/** The row's next step from its CLI check and sign-in status. */
export function rowState(check: ClientCheck, status: AccountStatus | null): RowState {
  if (!check.installed) {
    return check.method ? 'install' : 'steps'
  }
  return status?.signedIn === true ? 'signedIn' : 'signIn'
}

/** True when something needs the user: a missing CLI or a known signed-out account. */
export function needsSetup(rows: SetupRow[]): boolean {
  return rows.some(
    (r) =>
      r.state === 'install' || r.state === 'steps' || (r.state === 'signIn' && r.status !== null)
  )
}

/** The setup store's data and actions. */
export type SetupStore = {
  rows: SetupRow[]
  /** Every agent CLI and what this device has of it; empty until read. */
  agents: Partial<Record<ClientKind, AgentInfo>>
  /** Reads `agents` (at start, and after an install). */
  loadAgents(): Promise<void>
  /** The sidebar notice was dismissed on this device. */
  dismissed: boolean
  /** Settings should scroll "This device" into view (set by `show`, cleared by the section). */
  focus: boolean
  /** Checks each distinct CLI once, and asks sign-in status only where the CLI is installed. */
  load(): Promise<void>
  /** Loads the rows after a join, a recovery or a start; the notice shows itself if needed. */
  check(): Promise<void>
  /** Opens Settings → Accounts and agents at "This device". */
  show(): void
  /** Hides the sidebar notice for good on this device. */
  dismiss(): void
  /** Marks a sign-in as done. */
  markSignedIn(accountId: string): void
  /** Re-checks one CLI (after an install ends) and updates its rows. */
  recheck(client: ClientKind): Promise<void>
  /** Whether `client`'s CLI is installed here, asked now. */
  hasCli(client: ClientKind): Promise<boolean>
  /** A sign-in's window closed: a CLI that can't tell whether it worked counts as signed in. */
  signInEnded(accountId: string): Promise<void>
  /**
   * Before a sign-in: true if `client`'s CLI is installed here. If not, opens
   * "This device" (where it can be installed) and returns false.
   */
  readyToSignIn(client: ClientKind): Promise<boolean>
  /** Sets a CLI's rows to `installing` while its install terminal runs. */
  setInstalling(client: ClientKind): void
}

/** Whether the sidebar notice shows: something needs the user and it wasn't dismissed. */
export const showNotice = (s: Pick<SetupStore, 'rows' | 'dismissed'>): boolean =>
  !s.dismissed && needsSetup(s.rows)

/** Status for an account whose CLI is installed; failures count as unknown. */
const statusOf = (check: ClientCheck, id: string) =>
  check.installed ? api.accountsStatus(id).catch(() => null) : Promise.resolve(null)

/** Builds the rows for `accounts` from one check per CLI. */
async function rowsFor(accounts: Account[], checks: Map<ClientKind, ClientCheck>) {
  return Promise.all(
    accounts.map(async (account) => {
      const check = checks.get(account.client)!
      const status = await statusOf(check, account.id)
      return { account, check, status, state: rowState(check, status) }
    })
  )
}

export const useSetup = create<SetupStore>()((set, get) => ({
  rows: [],
  agents: {},
  dismissed: localStorage.getItem(OFF_KEY) === '1',
  focus: false,

  async loadAgents() {
    // Unread, nothing is hidden: a failed read only keeps what was known.
    try {
      const list = await api.agentsList()
      set({ agents: Object.fromEntries(list.map((a) => [a.client, a])) })
    } catch {
      // The Agents page reads them again when it opens.
    }
  },

  async load() {
    const accounts = useApp.getState().accounts
    const clients = [...new Set(accounts.map((a) => a.client))]
    const checks = new Map(
      await Promise.all(clients.map(async (c) => [c, await api.clientsCheck(c)] as const))
    )
    set({ rows: await rowsFor(accounts, checks) })
  },

  check() {
    return get().load()
  },

  show() {
    useSettings.getState().show('accounts')
    set({ focus: true })
    void get().load()
  },

  dismiss() {
    localStorage.setItem(OFF_KEY, '1')
    set({ dismissed: true })
  },

  markSignedIn(accountId) {
    const rows = get().rows.map((r) =>
      r.account.id === accountId ? { ...r, state: 'signedIn' as const } : r
    )
    set({ rows })
  },

  async recheck(client) {
    const check = await api.clientsCheck(client)
    const mine = get().rows.filter((r) => r.account.client === client)
    const fresh = await rowsFor(
      mine.map((r) => r.account),
      new Map([[client, check]])
    )
    const byId = new Map(fresh.map((r) => [r.account.id, r]))
    set({ rows: get().rows.map((r) => byId.get(r.account.id) ?? r) })
  },

  async hasCli(client) {
    return (await api.clientsCheck(client)).installed
  },

  async signInEnded(accountId) {
    await get().load()
    if (get().rows.some((r) => r.account.id === accountId && r.status === null)) {
      get().markSignedIn(accountId)
    }
  },

  async readyToSignIn(client) {
    if (await get().hasCli(client)) {
      return true
    }
    get().show()
    return false
  },

  setInstalling(client) {
    set({
      rows: get().rows.map((r) =>
        r.account.client === client ? { ...r, state: 'installing' as const } : r
      )
    })
  }
}))
