/**
 * The contextual-tour gate: whether a request starts a tour now.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */

/** Everything the gate looks at for one request. */
export type TourRequest = {
  id: string
  /** Asked for by the user (a "Show tour" action): skips eligibility, seen and the session rule. */
  force: boolean
  seen: string[]
  /** First-run install (decided once); only those get tours on their own. */
  eligible: boolean
  /** A tour already started since the app opened: one a session, so they never pile up. */
  startedThisSession: boolean
  /** Another tour is showing. */
  active: boolean
  /** A modal dialog is open; a tour waits for it. */
  modalOpen: boolean
  /** The first step's target is on screen. */
  targetVisible: boolean
}

/** Why a request did or did not start, in Orca's order. */
export type TourDecision = 'start' | 'not-eligible' | 'seen' | 'session-used' | 'busy' | 'no-target'

/** Decides one request. */
export function tourDecision(r: TourRequest): TourDecision {
  if (!r.force && !r.eligible) {
    return 'not-eligible'
  }
  if (!r.force && r.seen.includes(r.id)) {
    return 'seen'
  }
  if (!r.force && r.startedThisSession) {
    return 'session-used'
  }
  if (r.active || r.modalOpen) {
    return 'busy'
  }
  return r.targetVisible ? 'start' : 'no-target'
}
