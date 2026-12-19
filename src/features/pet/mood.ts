/** The pet's mood (spec 4.6): what the agents are doing, as one word. */
import { needsYou } from '../tasks/rows'
import type { useApp } from '../../stores/app'

/** One mood; the pet animates differently for each. */
export type PetMood = 'idle' | 'running' | 'waiting' | 'review'

/** Waiting (an agent asks you) beats running beats review (an unread reply) beats idle. */
export function petMood(state: ReturnType<typeof useApp.getState>): PetMood {
  const sessions = Object.values(state.sessions).flat()
  if (sessions.some((s) => s.status === 'running' && needsYou(state, s.id))) {
    return 'waiting'
  }
  if (sessions.some((s) => s.status === 'running')) {
    return 'running'
  }
  return sessions.some((s) => s.unread) ? 'review' : 'idle'
}
