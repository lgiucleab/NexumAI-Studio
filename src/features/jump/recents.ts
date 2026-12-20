/**
 * When each chat, terminal and project was last on screen, on this device (Orca's
 * `lastFocusedAt`), for the Jump palette's recent lists. Kept in localStorage, newest 200.
 */
import { focusedContent, useApp } from '../../stores/app'

const KEY = 'nexum.jumpRecents'
const KEEP = 200

/** Last focus time by item key (`session:<id>`, `terminal:<id>`, `project:<id>`). */
export function loadRecents(): Record<string, number> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return saved && typeof saved === 'object' ? (saved as Record<string, number>) : {}
  } catch {
    return {}
  }
}

/** Notes that `keys` are on screen now. */
export function noteFocus(...keys: string[]) {
  const all = { ...loadRecents() }
  for (const k of keys) {
    all[k] = Date.now()
  }
  const kept = Object.entries(all)
    .toSorted((a, b) => b[1] - a[1])
    .slice(0, KEEP)
  localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(kept)))
}

/** The palette key of what a pane shows, or null. */
export function contentKey(c: ReturnType<typeof focusedContent>): string | null {
  return c?.kind === 'session'
    ? `session:${c.id}`
    : c?.kind === 'terminal'
      ? `terminal:${c.id}`
      : null
}

/** Records focus as it moves; returns the unsubscribe. */
export function trackRecents(): () => void {
  let last: string | null = null
  return useApp.subscribe((s) => {
    const key = contentKey(focusedContent(s))
    const project = s.activeProject ? `project:${s.activeProject}` : null
    const now = `${key}|${project}`
    if (now !== last) {
      last = now
      noteFocus(...([key, project].filter(Boolean) as string[]))
    }
  })
}
