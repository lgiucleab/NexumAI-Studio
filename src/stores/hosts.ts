/**
 * The SSH hosts (Phase 4 §6.8.2) as the backend keeps them, read again whenever it says one
 * changed, and the questions about a host: its key the first time, and the helper it needs.
 */
import { create } from 'zustand'
import * as api from '../lib/api'
import { sshReconnect, systemSsh } from '../lib/ssh'
import { toastError } from '../lib/toast'
import { useApp } from './app'

/** A host that is new here: is this its key? */
export type NewHost = { id: string; name: string; fingerprint: string }

/** A connected host without the helper, or with one of another version. */
export type NoHelper = { id: string; name: string; old: boolean }

/** The list, and connecting. */
type Hosts = {
  /** null until first read. */
  list: api.HostRow[] | null
  asking: NewHost | null
  /** The host whose helper the user is asked about. */
  installing: NoHelper | null
  load(): Promise<void>
  /** Connects to a host; one that is new here asks first, unless `trust` is the user's yes. */
  connect(id: string, trust?: string): Promise<void>
  /** Closes the question about a key. */
  dismiss(): void
  /** Asks to put the helper on a host. */
  askInstall(host: NoHelper | null): void
  /** Asks a connected host for its agents and whether each is signed in there. */
  loadAccounts(id: string): Promise<void>
  /** Connects the hosts that were in use when the app closed, if the user wants that. */
  reconnect(): Promise<void>
}

export const useHosts = create<Hosts>()((set, get) => ({
  list: null,
  asking: null,
  installing: null,
  async load() {
    try {
      set({ list: await api.sshHosts() })
    } catch (e) {
      toastError(e as api.ApiError)
    }
  },
  async connect(id, trust) {
    // A failure stands in the host's row, where the backend put it.
    const fingerprint = await api.sshConnect(id, systemSsh(), trust ?? null).catch(() => null)
    await get().load()
    const row = get().list?.find((h) => h.host.id === id)
    if (!row) {
      return
    }
    const { name } = row.host
    if (fingerprint) {
      set({ asking: { id, name, fingerprint } })
    } else if (row.helper === 'missing' || row.helper === 'old') {
      set({ installing: { id, name, old: row.helper === 'old' } })
    }
  },
  dismiss: () => set({ asking: null }),
  askInstall: (installing) => set({ installing }),
  async loadAccounts(id) {
    try {
      const found = await api.sshAccounts(id)
      const ids = new Set(found.map((f) => f.account.id))
      useApp.setState((s) => ({
        hostAccounts: [
          ...s.hostAccounts.filter((a) => !ids.has(a.id)),
          ...found.map((f) => f.account)
        ],
        status: {
          ...s.status,
          ...Object.fromEntries(found.map((f) => [f.account.id, f.status ?? 'unknown']))
        }
      }))
    } catch (e) {
      toastError(e as api.ApiError)
    }
  },
  async reconnect() {
    await get().load()
    if (sshReconnect()) {
      const used = (get().list ?? []).filter((h) => h.host.inUse && h.state === 'off')
      // Not `connect`: nobody asked for these just now, so none may open a question.
      used.forEach((h) => void api.sshConnect(h.host.id, systemSsh(), null).catch(() => null))
    }
  }
}))
