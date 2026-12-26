/**
 * Opening a file at a line, and going back and forward through the places jumped between
 * (Phase 4 §6.5.2).
 */
import { create } from 'zustand'
import type { GitTarget } from '../../lib/api'
import { useApp } from '../../stores/app'
import { bufferKey } from './buffers'

/** A place in a file, 1-based. */
export type Spot = { target: GitTarget; path: string; line: number; column: number }

/** The place the editor must show next, and the file (its buffer's key) it is in. */
export const useReveal = create<{ at: (Spot & { key: string }) | null }>()(() => ({ at: null }))

/** Opens a file's text, at a line when one is given; `side` puts a new tab in a group beside. */
export function openAt(target: GitTarget, path: string, line?: number, column = 1, side = false) {
  if (line !== undefined) {
    useReveal.setState({ at: { target, path, line, column, key: bufferKey(target, path) } })
  }
  useApp.getState().openPreview(target, path, { side })
}

/** How many places are remembered. */
const MOST = 100
let places: Spot[] = []
let now = -1

/** Remembers a jump, so Back returns to where it began; what was ahead is forgotten. */
export function recordJump(from: Spot, to: Spot) {
  places = [...places.slice(0, Math.max(now, 0)), from, to].slice(-MOST)
  now = places.length - 1
}

/** Shows the place `step` jumps away (-1 is Back); nothing at either end. */
export function goHistory(step: -1 | 1) {
  const to = places[now + step]
  if (to) {
    now += step
    openAt(to.target, to.path, to.line, to.column)
  }
}

/** Forgets every place, for tests. */
export function clearHistory() {
  places = []
  now = -1
}
