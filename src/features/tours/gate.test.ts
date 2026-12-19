/** Tests for the contextual-tour gate: which requests start a tour (spec 4.6, Orca's rules). */
import { expect, test } from 'vitest'
import { tourDecision, type TourRequest } from './gate'

const base: TourRequest = {
  id: 'rail',
  force: false,
  seen: [],
  eligible: true,
  startedThisSession: false,
  active: false,
  modalOpen: false,
  targetVisible: true
}

test('an unseen tour starts on a first-run install', () => {
  expect(tourDecision(base)).toBe('start')
})

test('each rule blocks it', () => {
  expect(tourDecision({ ...base, seen: ['rail'] })).toBe('seen')
  expect(tourDecision({ ...base, eligible: false })).toBe('not-eligible')
  expect(tourDecision({ ...base, startedThisSession: true })).toBe('session-used')
  expect(tourDecision({ ...base, active: true })).toBe('busy')
  expect(tourDecision({ ...base, modalOpen: true })).toBe('busy')
  expect(tourDecision({ ...base, targetVisible: false })).toBe('no-target')
})

test('a forced tour skips eligibility, seen and the one-per-session rule, not a missing target', () => {
  const forced = { ...base, force: true, eligible: false, seen: ['rail'], startedThisSession: true }
  expect(tourDecision(forced)).toBe('start')
  expect(tourDecision({ ...forced, targetVisible: false })).toBe('no-target')
})
