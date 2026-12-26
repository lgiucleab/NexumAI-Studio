/** Snoozing a chat: the times the menu offers, and whether a chat is put away now. */
import type { Session } from '../../lib/api'

/** "Until I wake it": the last moment a Date can hold. */
export const FOREVER = 8.64e15

/** Whether the chat is put away at `now`. */
export const isSnoozed = (s: Session, now: number) => (s.snoozedUntil ?? 0) > now

/** `days` after `from`, at `hour` o'clock. */
function dayAt(from: Date, days: number, hour: number): number {
  return new Date(from.getFullYear(), from.getMonth(), from.getDate() + days, hour).getTime()
}

/** What the Snooze menu offers at `now`. "This evening" (18:00) goes once it is an hour away. */
export function snoozeTimes(now: Date) {
  const hour = now.getTime() + 3_600_000
  const evening = dayAt(now, 0, 18)
  return [
    { key: 'hour', at: hour } as const,
    ...(evening > hour ? [{ key: 'evening', at: evening } as const] : []),
    { key: 'tomorrow', at: dayAt(now, 1, 9) } as const,
    // The Monday after today.
    { key: 'nextWeek', at: dayAt(now, (8 - now.getDay()) % 7 || 7, 9) } as const,
    { key: 'wake', at: FOREVER } as const
  ]
}
