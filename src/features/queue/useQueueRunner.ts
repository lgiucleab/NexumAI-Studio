/**
 * Sends queued prompts when they are due, and goes on with chats whose usage
 * limit reset; wakes snoozed chats; then stops agents idle for long. Checks every 15 seconds while the app is open, one
 * at a time. Mounted once, in `App`.
 */
import { useEffect } from 'react'
import { sessionsSetWriter, sessionsStopIdle } from '../../lib/api'
import { useChatPrefs } from '../../lib/chat-prefs'
import { useApp } from '../../stores/app'
import { useLimits } from '../../stores/limits'
import { dueItems } from './due'

/** How often the runner looks for due items. */
const TICK_MS = 15_000

/** Starts the runner while `active` (the app has loaded). */
export function useQueueRunner(active: boolean) {
  const writer = useChatPrefs((s) => s.writer)
  useEffect(() => {
    if (active) {
      void sessionsSetWriter(writer).catch(() => {})
    }
  }, [active, writer])
  useEffect(() => {
    if (!active) {
      return
    }
    let busy = false
    const tick = async () => {
      // A send can outlast a tick; the next tick picks up what is left.
      if (busy) {
        return
      }
      busy = true
      try {
        const s = useApp.getState()
        const ctx = {
          sessions: Object.values(s.sessions).flat(),
          projects: s.projects,
          status: s.status,
          running: s.running
        }
        for (const item of dueItems(s.queue, ctx, Date.now())) {
          await s.sendQueued(item)
        }
        await useLimits.getState().tick(Date.now())
        await s.wakeDue(Date.now())
        const { stopIdleAfter } = useChatPrefs.getState()
        if (stopIdleAfter > 0) {
          // Only saves memory: a failure is tried again on the next tick.
          await sessionsStopIdle(stopIdleAfter).catch(() => {})
        }
      } finally {
        busy = false
      }
    }
    void tick()
    const timer = setInterval(() => void tick(), TICK_MS)
    return () => clearInterval(timer)
  }, [active])
}
