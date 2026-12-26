/**
 * The mark a session card shows, and when a session folds into
 * a project's "Settled" row. Both use the same 24-hour threshold.
 */
import { useEffect, useState } from 'react'
import type { Status } from '../../components/StatusGlyph'
import type { Session } from '../../lib/api'
import type { sessionLine } from '../chat/transcript'

/** A turn's mark goes, and a session settles, after this long. */
export const DAY_MS = 86_400_000

/**
 * The card's mark: an open permission question, then working, then how the last turn ended
 * (within 24 h), else idle.
 */
export function cardState(
  s: Session,
  line: ReturnType<typeof sessionLine>,
  lastTurnEndedAt: number | null,
  failed: boolean,
  now: number
): Status {
  if (line?.kind === 'needs') {
    return 'permission'
  }
  if (s.status === 'running') {
    return 'working'
  }
  if (lastTurnEndedAt !== null && now - lastTurnEndedAt < DAY_MS) {
    return failed ? 'failed' : 'done'
  }
  return 'idle'
}

/** True when the session is idle, has no open question and its last activity is over 24 h old. */
export function isSettled(s: Session, open: boolean, now: number): boolean {
  return !open && s.status !== 'running' && now - (s.lastActivityAt ?? s.createdAt) > DAY_MS
}

/** A compact age: the count `n` of whole minutes, hours or days, or "now" under a minute. */
export function formatAge(ms: number): { unit: 'now' | 'm' | 'h' | 'd'; n: number } {
  const m = Math.floor(ms / 60_000)
  if (m < 1) {
    return { unit: 'now', n: 0 }
  }
  if (m < 60) {
    return { unit: 'm', n: m }
  }
  const h = Math.floor(m / 60)
  return h < 24 ? { unit: 'h', n: h } : { unit: 'd', n: Math.floor(h / 24) }
}

/** The current time in Unix ms, refreshed every minute so ages and folds stay current. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(id)
  }, [])
  return now
}
