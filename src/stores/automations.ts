/**
 * Automations (Phase 4 §6.7.1) as the backend keeps them, read again whenever it says one
 * changed. `version` grows with each reading, so an open list of runs is read again too.
 */
import { create } from 'zustand'
import * as api from '../lib/api'
import { toastError } from '../lib/toast'

/** The list and what the page does with it. */
type Automations = {
  /** null until first read. */
  list: api.Automation[] | null
  version: number
  load(): Promise<void>
  /** Runs a command; an error becomes a toast. Returns whether it worked. */
  run(command: () => Promise<unknown>): Promise<boolean>
}

export const useAutomations = create<Automations>()((set) => ({
  list: null,
  version: 0,
  async load() {
    try {
      const list = await api.automationsList()
      set((s) => ({ list, version: s.version + 1 }))
    } catch (e) {
      toastError(e as api.ApiError)
    }
  },
  async run(command) {
    try {
      await command()
      return true
    } catch (e) {
      toastError(e as api.ApiError)
      return false
    }
  }
}))
