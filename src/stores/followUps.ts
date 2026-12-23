/**
 * Follow-ups (Phase 4 §6.2.2): messages written while the agent works. The first one goes out
 * when a turn ends well; a failed or stopped turn pauses the chat's queue until the user resumes
 * it or sends something. Saved by the backend, so a restart keeps them (paused).
 * Behaviour ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { create } from 'zustand'
import * as api from '../lib/api'
import type { ApiError, AttachmentSource, FollowUp } from '../lib/api'
import { toastError } from '../lib/toast'
import { isMain, MAIN, windowLabel } from '../lib/windowLabel'
import { findSession, hostOfTarget, useApp } from './app'
import { isAway, onConnected } from './hosts'
import { ask, tell } from './windows'

/** The store's data and actions. */
type FollowUps = {
  /** Every waiting message, each chat's in order. */
  list: FollowUp[]
  /** The one open in the composer: nothing after it is sent meanwhile. */
  editing: string | null
  /** The ones open in the other windows' composers, by window. */
  editingElsewhere: Record<string, string | null>
  load(): Promise<void>
  /** Queues a message; false when it failed (the composer keeps it). */
  add(sessionId: string, text: string, attachments: AttachmentSource[]): Promise<boolean>
  /** Opens a message in the composer, or (null) closes it unchanged. */
  edit(id: string | null): void
  /** Saves the open message; false when it failed. */
  save(id: string, text: string, attachments: AttachmentSource[]): Promise<boolean>
  remove(id: string): Promise<void>
  reorder(sessionId: string, ids: string[]): Promise<void>
  /** Sends these now, as one message, into the running turn if there is one. */
  send(sessionId: string, ids: string[]): Promise<boolean>
  pause(sessionId: string, paused: boolean): Promise<void>
  /** Releases a paused queue and sends its first message. */
  resume(sessionId: string): Promise<void>
  /** The chat may be free: sends its next message if it is. */
  next(sessionId: string): Promise<void>
}

/** The messages waiting in one chat. */
export const waiting = (list: FollowUp[], sessionId: string) =>
  list.filter((f) => f.sessionId === sessionId)

export const useFollowUps = create<FollowUps>()((set, get) => {
  /** Runs a call; an error shows as a toast. True when it worked. */
  async function done(call: () => Promise<unknown>): Promise<boolean> {
    try {
      await call()
      return true
    } catch (e) {
      toastError(e as ApiError)
      return false
    }
  }
  /** The other windows read the list again, and know which message is being edited here. */
  const share = () => tell('windows://follow-ups', { from: windowLabel, editing: get().editing })
  /** Changes, then reads the list again (what the backend has is what counts). */
  async function change(call: () => Promise<unknown>): Promise<boolean> {
    const ok = await done(call)
    await get().load()
    share()
    return ok
  }
  /** Chats with a send on its way: a second one would send the same message twice. */
  const sending = new Set<string>()

  return {
    list: [],
    editing: null,
    editingElsewhere: {},

    async load() {
      await done(async () => set({ list: await api.followUpsList() }))
    },

    async add(sessionId, text, attachments) {
      const ok = await change(() => api.followUpsAdd(sessionId, text, attachments))
      // The turn may have ended while it was saved.
      void get().next(sessionId)
      return ok
    },

    edit(id) {
      const open = get().list.find((f) => f.id === get().editing)
      set({ editing: id })
      share()
      if (open) {
        void get().next(open.sessionId)
      }
    },

    async save(id, text, attachments) {
      const ok = await change(() => api.followUpsUpdate(id, text, attachments))
      if (ok) {
        get().edit(null)
      }
      return ok
    },

    async remove(id) {
      await change(() => api.followUpsRemove(id))
      if (get().editing === id) {
        set({ editing: null })
      }
    },

    async reorder(sessionId, ids) {
      set((s) => ({
        list: [
          ...s.list.filter((f) => f.sessionId !== sessionId),
          ...ids.flatMap((id) => s.list.find((f) => f.id === id) ?? [])
        ]
      }))
      await change(() => api.followUpsReorder(sessionId, ids))
    },

    async send(sessionId, ids) {
      if (sending.has(sessionId)) {
        return false
      }
      sending.add(sessionId)
      try {
        const ok = await useApp.getState().sendFollowUps(sessionId, ids)
        await get().load()
        if (!ok) {
          await get().pause(sessionId, true)
        }
        return ok
      } finally {
        sending.delete(sessionId)
        // A turn so short that it ended meanwhile found this send in its way.
        void get().next(sessionId)
      }
    },

    async pause(sessionId, paused) {
      if (waiting(get().list, sessionId).some((f) => f.paused !== paused)) {
        await change(() => api.followUpsPause(sessionId, paused))
      }
    },

    async resume(sessionId) {
      await get().pause(sessionId, false)
      await get().next(sessionId)
    },

    async next(sessionId) {
      // One window sends them, or two could send the same one.
      if (!isMain) {
        return void ask(MAIN, 'windows://next', sessionId)
      }
      const app = useApp.getState()
      const status = findSession(app, sessionId)?.status
      const [first] = waiting(get().list, sessionId)
      if (
        first &&
        !first.paused &&
        first.id !== get().editing &&
        !Object.values(get().editingElsewhere).includes(first.id) &&
        status &&
        status !== 'running' &&
        !isAway(hostOfTarget(app, { sessionId })) &&
        !app.running[`cli:${sessionId}`]
      ) {
        await get().send(sessionId, [first.id])
      }
    }
  }
})

/** From now on, sends what was written while a host was away when it is back; returns the stop. */
export const sendWhenBack = () =>
  onConnected((host) => {
    const { list, next } = useFollowUps.getState()
    for (const id of new Set(list.map((f) => f.sessionId))) {
      if (hostOfTarget(useApp.getState(), { sessionId: id }) === host) {
        void next(id)
      }
    }
  })
