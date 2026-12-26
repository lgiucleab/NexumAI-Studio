/** The mocked backend's follow-up queue (Phase 4 §6.2.2), kept in memory. */
import type { FollowUp } from '../../src/lib/api'

/** The queue. */
let followUps: FollowUp[] = []

/** The replies of its commands. */
export const followUpReplies: Record<string, (args: Record<string, unknown>) => unknown> = {
  follow_ups_list: () => followUps,
  follow_ups_add: ({ sessionId, text }) => {
    const id = `f${followUps.length + 1}`
    const added: FollowUp = {
      id,
      sessionId: String(sessionId),
      text: String(text),
      attachments: [],
      paused: followUps.some((f) => f.paused)
    }
    followUps = [...followUps, added]
    return added
  },
  follow_ups_update: ({ id, text }) => {
    followUps = followUps.map((f) => (f.id === id ? { ...f, text: String(text) } : f))
    return null
  },
  follow_ups_remove: ({ id }) => {
    followUps = followUps.filter((f) => f.id !== id)
    return null
  },
  follow_ups_reorder: ({ ids }) => {
    followUps = (ids as string[]).flatMap((id) => followUps.find((f) => f.id === id) ?? [])
    return null
  },
  follow_ups_pause: ({ paused }) => {
    followUps = followUps.map((f) => ({ ...f, paused: !!paused }))
    return null
  },
  follow_ups_send: ({ ids }) => {
    followUps = followUps.filter((f) => !(ids as string[]).includes(f.id))
    return null
  }
}
