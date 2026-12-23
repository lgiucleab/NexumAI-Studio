/**
 * The SSH hosts (Phase 4 §6.8.2) as the backend keeps them, read again whenever it says one
 * changed, and the question about a host's key the first time.
 */
import { create } from 'zustand'
import * as api from '../lib/api'
import { sshReconnect, systemSsh } from '../lib/ssh'
import { toastError } from '../lib/toast'

/** A host that is new here: is this its key? */
export type NewHost = { id: string; name: string; fingerprint: string }

/** The list, and connecting. */
type Hosts = {
  /** null until first read. */
  list: api.HostRow[] | null
  asking: NewHost | null
  load(): Promise<void>
  /** Connects to a host; one that is new here asks first, unless `trust` is the user's yes. */
  connect(id: string, trust?: string): Promise<void>
  /** Closes the question. */
  dismiss(): void
  /** Connects the hosts that were in use when the app closed, if the user wants that. */
  reconnect(): Promise<void>
}

export const useHosts = create<Hosts>()((set, get) => ({
  list: null,
  asking: null,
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
    const name = get().list?.find((h) => h.host.id === id)?.host.name
    if (fingerprint && name !== undefined) {
      set({ asking: { id, name, fingerprint } })
    }
  },
  dismiss: () => set({ asking: null }),
  async reconnect() {
    await get().load()
    if (sshReconnect()) {
      const used = (get().list ?? []).filter((h) => h.host.inUse && h.state === 'off')
      // Not `connect`: nobody asked for these just now, so none may open a question.
      used.forEach((h) => void api.sshConnect(h.host.id, systemSsh(), null).catch(() => null))
    }
  }
}))
