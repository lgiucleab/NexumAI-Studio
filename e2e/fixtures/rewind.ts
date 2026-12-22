/** The mocked backend's "Rewind to here" (Phase 4 §6.2.3): cuts the history and puts it back. */
import type { AgentEvent } from '../../src/lib/api'

/** What the last rewind removed. */
let removed: AgentEvent[] = []

/** The replies of its commands. */
export const rewindReplies: Record<string, (args: Record<string, unknown>) => unknown> = {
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
