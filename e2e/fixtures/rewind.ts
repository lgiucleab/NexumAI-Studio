/** The mocked backend's "Rewind to here" (Phase 4 §6.2.3), which cuts the history and puts it
 * back, and its forks and side questions (§6.2.6). */
import type { AgentEvent } from '../../src/lib/api'
import { session } from './data'

/** The chats made by `sessions_fork`. */
export const forks: unknown[] = []

/** What the last rewind removed. */
let removed: AgentEvent[] = []

/** The replies of its commands. */
export const rewindReplies: Record<string, (args: Record<string, unknown>) => unknown> = {
  sessions_fork: ({ id, side }) => {
    const made = {
      ...session,
      id: `fork-${forks.length + 1}`,
      title: side ?? `${session.title} (fork)`,
      parentSessionId: side ? id : null,
      permissionMode: side ? 'plan' : null
    }
    forks.push(made)
    return made
  },
  rewind_check: () => ({ files: 4, kept: null }),
  rewind_run: ({ index }) => {
    const all = (window.__history ?? []) as AgentEvent[]
    const sent = all.flatMap((e, i) => (e.type === 'user_message' ? [i] : []))
    removed = all.slice(sent[Number(index)])
    window.__history = all.slice(0, sent[Number(index)])
    return []
  },
  rewind_undo: () => {
    window.__history = [...(window.__history ?? []), ...removed]
    return null
  }
}
