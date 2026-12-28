/** The messages put aside with ⌘S, for every message box. The backend has them in its database. */
import { create } from 'zustand'
import * as api from '../lib/api'
import type { KeptDraft } from '../lib/api'
import { toastError } from '../lib/toast'

/** The list, the newest first, and what changes it. Each answers whether it worked; if not, a notice says why. */
export const useKeptDrafts = create<{
  list: KeptDraft[]
  load(): Promise<boolean>
  keep(projectId: string, text: string, files: string[]): Promise<boolean>
  forget(id: number): Promise<boolean>
}>()((set, get) => {
  /** Runs `change`, then reads the list again. */
  const then = async (change?: Promise<void>) => {
    try {
      await change
      set({ list: await api.draftsKept() })
      return true
    } catch (e) {
      toastError(e as api.ApiError)
      return false
    }
  }
  return {
    list: [],
    load: () => then(),
    keep: (projectId, text, files) => then(api.draftsKeep(projectId, text, files)),
    async forget(id) {
      const ok = await then(api.draftsForget(id))
      return ok && !get().list.some((d) => d.id === id)
    }
  }
})
