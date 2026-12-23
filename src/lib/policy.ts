/**
 * What the user's organization decided for this computer (Phase 4 §6.9.6), read once at start.
 * The backend holds to it by itself; here it locks the settings and says why.
 */
import { toast } from 'sonner'
import { create } from 'zustand'
import i18n from '../i18n'
import { policyGet, type Policy } from './api'

/** The policy; until it is read, nothing is decided. */
export const usePolicy = create<Policy>()(() => ({
  noTelemetry: false,
  updates: null,
  allowed: null,
  problem: null
}))

let read: Promise<void> | null = null

/** Resolves once the policy is known; the first call reads it. */
export function policyRead(): Promise<void> {
  read ??= policyGet().then(
    (p) => usePolicy.setState(p),
    // Asked again by the next call.
    () => void (read = null)
  )
  return read
}

/** Says why nothing starts when the policy can't be used; it stays until closed. */
export function tellBrokenPolicy(): void {
  const { problem } = usePolicy.getState()
  if (problem) {
    toast.error(i18n.t('policy.broken'), {
      id: 'policy',
      description: i18n.t('policy.brokenBody', problem),
      duration: Infinity,
      closeButton: true
    })
  }
}
