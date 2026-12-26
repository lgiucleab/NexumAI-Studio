/** The workers of each chat on screen (Phase 4 §6.7.4), read again when the backend says so. */
import { create } from 'zustand'
import * as api from '../lib/api'
import type { Worker } from '../lib/api'

/** The store: workers by their coordinator's chat. */
export const useCrews = create<{
  of: Record<string, Worker[]>
  /** Reads a chat's workers. */
  load: (chat: string) => Promise<void>
}>((set) => ({
  of: {},
  async load(chat) {
    // Shown beside the chat: a failed read leaves what was there.
    const workers = await api.crewWorkers(chat).catch(() => null)
    if (workers) {
      set((s) => ({ of: { ...s.of, [chat]: workers } }))
    }
  }
}))
