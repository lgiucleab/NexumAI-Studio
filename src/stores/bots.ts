/** Telegram bots (Phase 4 §6.7.8) as the backend keeps them, read again whenever it says one changed. */
import { create } from 'zustand'
import * as api from '../lib/api'
import { toastError } from '../lib/toast'

/** The list and its reading. */
type Bots = {
  /** null until first read. */
  list: api.BotRow[] | null
  load(): Promise<void>
}

export const useBots = create<Bots>()((set) => ({
  list: null,
  async load() {
    try {
      set({ list: await api.botsList() })
    } catch (e) {
      toastError(e as api.ApiError)
    }
  }
}))
