/** Why a worktree is listed: one tag each, the most careful first (Orca's order). */
import type { CleanupRules, Worktree } from '../../lib/api'

/** The dialog's filters besides "All". */
export const TAGS = ['merged', 'idle', 'clean', 'changed'] as const
export type Tag = (typeof TAGS)[number]

const DAY = 86_400_000

/** Every rule on, with the days the user chose: what each worktree would match. */
export const allOn = (rules: CleanupRules): CleanupRules => ({
  ...rules,
  merged: true,
  unchanged: true,
  inactive: true
})

/** A worktree's tag; null when nothing speaks for removing it. */
export function tagOf(w: Worktree, inactiveDays: number, now = Date.now()): Tag | null {
  if (w.changes > 0) {
    return 'changed'
  }
  if (w.merged) {
    return 'merged'
  }
  if (now - w.activeAt >= inactiveDays * DAY) {
    return 'idle'
  }
  return w.untouched ? 'clean' : null
}
