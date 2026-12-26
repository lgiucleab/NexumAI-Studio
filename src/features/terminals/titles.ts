/**
 * What the agents in this window's terminals are doing, by their titles (`agentTitle.ts`): the
 * registry tells each title, the app store hears the changes.
 */
import { titleStatus, type TitleStatus } from '../../lib/terminal/agentTitle'

/** Called with (key, what it does now, what it did before); null is no agent. */
type Listener = (key: string, now: TitleStatus | null, before: TitleStatus | null) => void
const listeners = new Set<Listener>()
const known = new Map<string, TitleStatus>()

/** Keeps `now` for `key` and tells the listeners when it changed. */
function put(key: string, now: TitleStatus | null): void {
  const before = known.get(key) ?? null
  if (now === before) {
    return
  }
  if (now) {
    known.set(key, now)
  } else {
    known.delete(key)
  }
  for (const fn of listeners) {
    fn(key, now, before)
  }
}

export const agentTitles = {
  /** The terminal `key` has the title `title` now. */
  heard: (key: string, title: string) => put(key, titleStatus(title)),
  /** Its program ended, or it went to another window. */
  gone: (key: string) => put(key, null),
  /** Returns the unsubscribe. */
  subscribe(fn: Listener): () => void {
    listeners.add(fn)
    return () => listeners.delete(fn)
  }
}
