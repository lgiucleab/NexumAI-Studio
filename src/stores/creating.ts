/**
 * Worktree chats being created in the background (Phase 4 §6.1.3, Orca's behaviour): sending a
 * draft's first message starts one and returns at once. Its tab and sidebar row show git's
 * progress; messages sent meanwhile wait and go out in order once the chat exists. Finishing
 * never moves the user. Cancel and Dismiss give the messages back to the project's draft.
 */
import { Channel } from '@tauri-apps/api/core'
import { create } from 'zustand'
import { fillComposer } from '../features/chat/mentions'
import * as api from '../lib/api'
import type {
  ApiError,
  AttachmentSource,
  CreationProgress,
  CreationStep,
  NewSession,
  Session
} from '../lib/api'
import { toastError } from '../lib/toast'
import { useApp, type WorktreeChoice } from './app'
import { useHooks } from './hooks'

/** A message as the composer sends it. */
export type Message = { text: string; attachments: AttachmentSource[] }

/** The options that can change while git works. */
type Options = Partial<Pick<NewSession, 'model' | 'effort' | 'permissionMode'>>

/** One chat being created. */
export type Creation = {
  id: string
  request: NewSession
  /** The composer's "Run setup script" box; null = the project's policy. */
  runSetup: boolean | null
  /** The first message, then those sent while waiting. */
  messages: Message[]
  /** What is in the composer, not sent. */
  typed: Message
  step: CreationStep
  /** Git's checkout percentage, once it says one. */
  percent: number | null
  /** When each step began (Unix ms). */
  began: Partial<Record<CreationStep, number>>
  /** Why it failed; null while it runs. */
  error: ApiError | null
  /** Options changed since git started, which the chat gets before its first message. */
  changed: Options
  /** What the draft had chosen for the worktree, given back with the messages. */
  choice: WorktreeChoice | null
}

/** The store's data and actions. */
type CreatingStore = {
  /** The creations running or failed, by id. */
  list: Record<string, Creation>
  /** The creation each new chat came from: its composer keeps that key, so it keeps its text and focus. */
  composers: Record<string, string>
  /** Starts creating `request`'s chat, with its first message; returns the creation's id. */
  start(
    request: NewSession,
    runSetup: boolean | null,
    first: Message,
    choice?: WorktreeChoice | null
  ): string
  /** Runs a failed creation's request again. */
  retry(id: string): void
  /** Stops (or dismisses) a creation; its messages go back to the project's draft. */
  cancel(id: string): void
  /** Sends `message` once the chat exists. */
  queue(id: string, message: Message): void
  /** Remembers what the composer holds, so nothing typed is lost. */
  typed(id: string, message: Message): void
  /** Changes the chat's options. */
  setOptions(id: string, options: Options): void
  /** Stops a removed project's creations. */
  forget(projectId: string): void
}

/** An empty composer. */
const NOTHING: Message = { text: '', attachments: [] }

/** Puts unsent messages in the composer of `id` (a session, or a draft's project), or where it finds them once shown. */
function giveBack(id: string, messages: Message[]) {
  const text = messages
    .map((m) => m.text.trim())
    .filter(Boolean)
    .join('\n\n')
  const paths = messages.flatMap((m) => m.attachments).flatMap((a) => ('path' in a ? [a.path] : []))
  if ((!text && paths.length === 0) || fillComposer(id, text, paths)) {
    return
  }
  useApp.setState((s) => ({
    prefill: { ...s.prefill, [id]: [s.prefill[id], text].filter(Boolean).join('\n\n') },
    prefillFiles: { ...s.prefillFiles, [id]: [...(s.prefillFiles[id] ?? []), ...paths] }
  }))
}

/** The store. */
export const useCreating = create<CreatingStore>()((set, get) => {
  /** Changes one creation, unless it is gone. */
  function patch(id: string, change: (c: Creation) => Partial<Creation>) {
    set((s) => {
      const c = s.list[id]
      return c ? { list: { ...s.list, [id]: { ...c, ...change(c) } } } : s
    })
  }

  /** Takes a creation off the list. */
  function drop(id: string) {
    set((s) => {
      const { [id]: _gone, ...list } = s.list
      return { list }
    })
  }

  /** Runs a creation's request to its end. */
  async function run(id: string, request: NewSession) {
    const channel = new Channel<CreationProgress>()
    channel.onmessage = ({ step, percent }) =>
      patch(id, (c) => ({ step, percent, began: { [step]: Date.now(), ...c.began } }))
    let session: Session
    try {
      session = await api.sessionsCreateWorktree(request, id, channel)
    } catch (e) {
      // Cancelled: already off the list.
      return patch(id, () => ({ error: e as ApiError }))
    }
    const creation = get().list[id]
    if (creation) {
      return finish(creation, session)
    }
    // Cancelled just as it finished: its worktree has nothing in it yet, so no archive script.
    await api
      .sessionsDelete(session.id, true, { runArchive: false, approvedOnce: null })
      .catch(toastError)
  }

  /** Turns a creation into its chat, wherever the user is, and sends what was waiting. */
  async function finish(c: Creation, session: Session) {
    const app = useApp.getState()
    app.addSession(session)
    giveBack(session.id, [c.typed])
    set((s) => ({ composers: { ...s.composers, [session.id]: c.id } }))
    app.swapTab(session.projectId, `creating:${c.id}`, {
      kind: 'session',
      id: session.id,
      view: 'chat'
    })
    drop(c.id)
    const waiting = [...c.messages]
    try {
      if (Object.keys(c.changed).length > 0) {
        await app.setOptions(session.id, c.changed)
      }
      if (await useHooks.getState().runSetup(session, c.runSetup)) {
        waiting.forEach((m) => useHooks.getState().hold(session.id, m.text, m.attachments))
        return
      }
      // One at a time, so they arrive in order.
      while (waiting[0]) {
        if (!(await app.send({ sessionId: session.id }, waiting[0].text, waiting[0].attachments))) {
          break
        }
        waiting.shift()
      }
    } catch (e) {
      toastError(e as ApiError)
    }
    giveBack(session.id, waiting)
  }

  return {
    list: {},
    composers: {},

    start(request, runSetup, first, choice = null) {
      const id = crypto.randomUUID()
      const creation: Creation = {
        id,
        request,
        runSetup,
        messages: [first],
        typed: NOTHING,
        step: 'worktree',
        percent: null,
        began: { worktree: Date.now() },
        error: null,
        changed: {},
        choice
      }
      set((s) => ({ list: { ...s.list, [id]: creation } }))
      void run(id, request)
      return id
    },

    retry(id) {
      const c = get().list[id]
      if (!c?.error) {
        return
      }
      patch(id, () => ({
        step: 'worktree',
        percent: null,
        began: { worktree: Date.now() },
        error: null,
        changed: {}
      }))
      void run(id, c.request)
    },

    cancel(id) {
      const c = get().list[id]
      if (!c) {
        return
      }
      const { projectId } = c.request
      drop(id)
      if (!c.error) {
        api.sessionsCreateCancel(id).catch(toastError)
      }
      giveBack(projectId, [...c.messages, c.typed])
      if (c.choice) {
        void useApp.getState().setOptions(null, { worktree: c.choice })
      }
      useApp.getState().swapTab(projectId, `creating:${id}`, { kind: 'draft', projectId })
    },

    queue(id, message) {
      patch(id, (c) => ({ messages: [...c.messages, message] }))
    },

    typed(id, message) {
      patch(id, () => ({ typed: message }))
    },

    setOptions(id, options) {
      patch(id, (c) => ({
        request: { ...c.request, ...options },
        changed: { ...c.changed, ...options }
      }))
    },

    forget(projectId) {
      for (const c of Object.values(get().list)) {
        if (c.request.projectId === projectId) {
          drop(c.id)
          api.sessionsCreateCancel(c.id).catch(toastError)
        }
      }
    }
  }
})
