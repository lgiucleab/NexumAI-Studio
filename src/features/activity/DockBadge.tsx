/**
 * The Dock (taskbar) badge: Activity's unread chat count, when Settings → Notifications turns it
 * on (off by default, as in Orca). Renders nothing.
 */
import { useEffect } from 'react'
import * as api from '../../lib/api'
import { loadPrefs, PREFS_EVENT } from '../notifications/notify'
import { useThreads } from './parts'

/** The number the badge shows: none for zero, and at most 99. */
export function badgeCount(unread: number): number | null {
  // shortcut: 99 rather than Orca's "99+", since the badge takes a number; use a label API if wanted.
  return unread > 0 ? Math.min(unread, 99) : null
}

/** Keeps the badge in step with the unread chats and the setting. */
export function DockBadge() {
  const unread = useThreads().filter((t) => t.unread && !t.todo).length
  useEffect(() => {
    const show = () =>
      void api.appSetBadge(loadPrefs().dockBadge ? badgeCount(unread) : null).catch(() => undefined)
    show()
    window.addEventListener(PREFS_EVENT, show)
    return () => window.removeEventListener(PREFS_EVENT, show)
  }, [unread])
  return null
}
