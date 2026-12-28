/**
 * What the user's organization decided for this computer (Phase 4 §6.9.6), read once at start.
 * The backend holds to it by itself; here it locks the settings and says why.
 */
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { create } from 'zustand'
import i18n from '../i18n'
import { policyGet, type ClientKind, type Policy } from './api'

/** The policy; until it is read, nothing is decided. */
export const usePolicy = create<Policy>()(() => ({
  noTelemetry: false,
  updates: null,
  allowed: null,
  denied: [],
  modes: [],
  organization: null,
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

/** "Set by Acme", or by the organization when its name is not told. */
export function usePolicyText(): string {
  const { t } = useTranslation()
  const name = usePolicy((p) => p.organization)
  return name ? t('policy.setBy', { name }) : t('policy.set')
}

/** The permission mode a chat of `client` gets that wants `mode`, as the backend decides it. */
export function limitMode(client: ClientKind, mode: string | null): string | null {
  const { modes } = usePolicy.getState()
  if (!modes.length) {
    return mode
  }
  const left = modes.find((l) => l.client === client)?.modes
  return left?.includes(mode) ? mode : (left?.at(-1) ?? null)
}

/** Whether a chat of `client` may have `mode`. */
export const modeAllowed = (client: ClientKind, mode: string | null) =>
  limitMode(client, mode) === mode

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
