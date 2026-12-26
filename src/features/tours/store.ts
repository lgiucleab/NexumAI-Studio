/**
 * Tour state: which tour shows, which step, and which were seen (kept per install in localStorage).
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { create } from 'zustand'
import { pinForNewInstall } from '../rail/pages'
import { tourDecision } from './gate'
import { findTarget, TOURS, type TourId } from './tours'

/** Where seen tours are kept. */
export const SEEN_KEY = 'nexum.toursSeen'
/** Where the first-run decision is kept ("1" eligible, "0" not); unset until the app boots. */
export const ELIGIBLE_KEY = 'nexum.toursEligible'

/** The ids in localStorage, or none when unreadable. */
function readSeen(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** Whether a modal dialog (not a tour) is open. */
function modalOpen(): boolean {
  return !!document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]')
}

type State = {
  active: { id: TourId; step: number } | null
  startedThisSession: boolean
  /** Asks for a tour; it starts only if the gate allows. Returns whether it started. */
  request: (id: TourId, opts?: { force?: boolean }) => boolean
  next: () => void
  back: () => void
  /** Ends the tour (skipped or finished); it stays seen. */
  close: () => void
}

/** Adds `id` to the seen list. */
function markSeen(id: TourId) {
  const seen = readSeen()
  if (!seen.includes(id)) {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...seen, id]))
  }
}

/** The tour store. */
export const useTours = create<State>()((set, get) => ({
  active: null,
  startedThisSession: false,
  request(id, opts) {
    const decision = tourDecision({
      id,
      force: opts?.force ?? false,
      seen: readSeen(),
      eligible: localStorage.getItem(ELIGIBLE_KEY) === '1',
      startedThisSession: get().startedThisSession,
      active: get().active !== null,
      modalOpen: modalOpen(),
      targetVisible: findTarget(TOURS[id][0]) !== null
    })
    if (decision !== 'start') {
      return false
    }
    // Seen as soon as it shows: a crash or a reload never repeats it.
    markSeen(id)
    set({ active: { id, step: 0 }, startedThisSession: true })
    return true
  },
  next() {
    const a = get().active
    if (!a) {
      return
    }
    if (a.step + 1 >= TOURS[a.id].length) {
      set({ active: null })
      return
    }
    set({ active: { ...a, step: a.step + 1 } })
  },
  back() {
    const a = get().active
    if (a && a.step > 0) {
      set({ active: { ...a, step: a.step - 1 } })
    }
  },
  close() {
    set({ active: null })
  }
}))

/** Decides once, when the app has loaded, whether this install is first-run (no projects yet); one that is gets its rail. */
export function decideEligibility(projectCount: number): void {
  if (localStorage.getItem(ELIGIBLE_KEY) === null) {
    localStorage.setItem(ELIGIBLE_KEY, projectCount === 0 ? '1' : '0')
    if (projectCount === 0) {
      pinForNewInstall()
    }
  }
}
