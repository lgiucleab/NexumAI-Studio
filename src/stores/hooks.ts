/**
 * Worktree hooks (Phase 4 §6.1.1, Orca's setup and archive scripts): runs a new worktree's
 * setup script in a "Setup" terminal tab beside its chat, holds the chat's first message
 * while setup runs when the project waits for it, asks before a repo script that was never
 * approved runs, and decides whether the archive script runs before a worktree is deleted.
 */
import { create } from 'zustand'
import * as api from '../lib/api'
import type {
  ArchiveChoice,
  AttachmentSource,
  HookKind,
  HookSettings,
  HooksView,
  RunPlan,
  Session
} from '../lib/api'
import { terminals } from '../features/terminals/registry'
import { useApp } from './app'

/** The approval prompt's answers: Don't run, Run once, Always trust. */
export type TrustChoice = 'skip' | 'once' | 'trust'

/** What the approval prompt shows. */
export type TrustRequest = {
  kind: HookKind | 'machine'
  project: string
  fileName: string
  script: string
  /** An earlier content of the file was approved: "changed — run the new version?" */
  changed: boolean
}

/** A session's setup run: running, or how it ended (`code` when it exited by itself). */
export type SetupState = { state: 'running' | 'failed' | 'done'; code?: number | null }

/** The hooks store's data and actions. */
export type HooksStore = {
  /** Each project's hooks as Settings shows them, once loaded. */
  views: Record<string, HooksView>
  /** Setup runs, by session. */
  setup: Record<string, SetupState>
  /** Messages waiting, in order, for their session's setup to finish. */
  pending: Record<string, { text: string; attachments: AttachmentSource[] }[]>
  /** The approval prompt, while one is open. */
  trust: (TrustRequest & { resolve: (c: TrustChoice) => void }) | null
  /** Reads a project's hooks. */
  load(projectId: string): Promise<void>
  /** Saves a project's hook settings and reads them back. */
  save(projectId: string, settings: HookSettings): Promise<void>
  /** Approves the current content (`hash`) or the whole project (`always`), then reloads. */
  approve(projectId: string, hash: string | null, always: boolean): Promise<void>
  /** Forgets the project's approvals, then reloads. */
  revoke(projectId: string): Promise<void>
  /** Opens the approval prompt; resolves with the answer (closing it is Don't run). */
  ask(req: TrustRequest): Promise<TrustChoice>
  /** Answers the open prompt. */
  answer(choice: TrustChoice): void
  /**
   * After a worktree session is created: runs its setup script when `run` (the composer's
   * box; null = the project's policy) says so. True when the first message must wait for it.
   */
  runSetup(session: Session, run: boolean | null): Promise<boolean>
  /** Keeps a session's message until its setup finishes. */
  hold(sessionId: string, text: string, attachments: AttachmentSource[]): void
  /** "Start anyway" after a failed setup: sends the held messages. */
  startAnyway(sessionId: string): Promise<void>
  /** Shows a session's Setup tab. */
  openSetup(sessionId: string): Promise<void>
  /** Before a worktree is deleted: whether its archive script runs (asking first if needed). */
  archiveChoice(sessionId: string, projectId: string): Promise<ArchiveChoice>
}

/** Asks for approval when `plan` needs it; the answer as whether it runs, and for which hash. */
export async function approval(
  plan: Pick<RunPlan, 'plan' | 'trusted' | 'changed' | 'fileName'>,
  kind: TrustRequest['kind'],
  projectId: string
): Promise<{ run: boolean; approvedOnce: string | null }> {
  if (plan.trusted) {
    return { run: true, approvedOnce: null }
  }
  const project = useApp.getState().projects.find((p) => p.id === projectId)?.name ?? ''
  const choice = await useHooks.getState().ask({
    kind,
    project,
    fileName: plan.fileName ?? 'nexum.yaml',
    script: plan.plan.fileScript ?? plan.plan.script,
    changed: plan.changed
  })
  if (choice === 'skip') {
    return { run: false, approvedOnce: null }
  }
  if (choice === 'trust') {
    await api.hooksApprove(projectId, null, true)
    return { run: true, approvedOnce: null }
  }
  return { run: true, approvedOnce: plan.plan.hash }
}

/** The hooks store. */
export const useHooks = create<HooksStore>()((set, get) => {
  // Setup tabs report their end here: a clean exit sends the held message.
  terminals.subscribe((key, running, code) => {
    if (running || !key.startsWith('setup:')) {
      return
    }
    const id = key.slice('setup:'.length)
    if (!get().setup[id]) {
      return
    }
    const done = code === 0
    set((s) => ({ setup: { ...s.setup, [id]: { state: done ? 'done' : 'failed', code } } }))
    if (done) {
      void send(id)
    }
  })

  /** Sends a session's held messages, if any. */
  async function send(sessionId: string) {
    const held = get().pending[sessionId]
    if (!held) {
      return
    }
    set((s) => {
      const { [sessionId]: _sent, ...pending } = s.pending
      return { pending }
    })
    for (const m of held) {
      await useApp.getState().send({ sessionId }, m.text, m.attachments)
    }
  }

  return {
    views: {},
    setup: {},
    pending: {},
    trust: null,

    async load(projectId) {
      const view = await api.hooksGet(projectId)
      set((s) => ({ views: { ...s.views, [projectId]: view } }))
    },

    async save(projectId, settings) {
      await api.hooksSave(projectId, settings)
      await get().load(projectId)
    },

    async approve(projectId, hash, always) {
      await api.hooksApprove(projectId, hash, always)
      await get().load(projectId)
    },

    async revoke(projectId) {
      await api.hooksRevoke(projectId)
      await get().load(projectId)
    },

    ask(req) {
      // A prompt left open is answered Don't run before the next one shows.
      get().trust?.resolve('skip')
      return new Promise((resolve) => set({ trust: { ...req, resolve } }))
    },

    answer(choice) {
      const open = get().trust
      set({ trust: null })
      open?.resolve(choice)
    },

    async runSetup(session, run) {
      if (!session.worktreePath) {
        return false
      }
      const plan = await api.hooksSetupPlan(session.id)
      if (!plan || !(run ?? plan.policy !== 'skip')) {
        return false
      }
      const ok = await approval(plan, 'setup', session.projectId)
      if (!ok.run) {
        return false
      }
      set((s) => ({ setup: { ...s.setup, [session.id]: { state: 'running' } } }))
      // The Setup tab opens behind the chat's: the user may be anywhere by now.
      useApp
        .getState()
        .openBehind(session.projectId, `session:${session.id}`, { kind: 'setup', id: session.id })
      await terminals.start(`setup:${session.id}`, (c, r, ch) =>
        api.hooksRunSetup(session.id, ok.approvedOnce, c, r, ch)
      )
      return plan.wait
    },

    hold(sessionId, text, attachments) {
      set((s) => ({
        pending: {
          ...s.pending,
          [sessionId]: [...(s.pending[sessionId] ?? []), { text, attachments }]
        }
      }))
    },

    async startAnyway(sessionId) {
      await send(sessionId)
    },

    async openSetup(sessionId) {
      await useApp.getState().open({ kind: 'setup', id: sessionId })
    },

    async archiveChoice(sessionId, projectId) {
      const plan = await api.hooksArchivePlan(sessionId)
      if (!plan) {
        return { runArchive: false, approvedOnce: null }
      }
      const ok = await approval(plan, 'archive', projectId)
      return { runArchive: ok.run, approvedOnce: ok.approvedOnce }
    }
  }
})
