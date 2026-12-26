/** Live usage (Phase 4 §6.9.3): what each provider would say, once the user says yes. */
import { emit } from '@tauri-apps/api/event'
import type { AccountUsage, ClientKind, LiveState, UsageSnapshot } from '../../src/lib/api'

/** One CLI's account, how asking its provider goes, and the limits. */
export type FakeUsage = { client: ClientKind; state: LiveState; usage: UsageSnapshot['usage'] }

declare global {
  // Merges into the DOM's Window, which only an interface can do.
  // oxlint-disable-next-line typescript/consistent-type-definitions
  interface Window {
    /** One account per entry, in place of the usual one (set by a test). */
    __usage?: FakeUsage[]
    /** What the Usage page reads: each account's readings and cost (set by a test). */
    __usageHistory?: AccountUsage[]
    /** The accounts whose provider was asked. */
    __asked?: string[]
  }
}

/** The entry an account id stands for. */
const of = (id: unknown) => window.__usage?.find((u) => u.client === id)

/** The usage commands. A reading is there only after its provider was asked. */
export const usageReplies: Record<string, (args: Record<string, unknown>) => unknown> = {
  usage_live: ({ accountId }) => {
    window.__asked = [...(window.__asked ?? []), accountId as string]
    const state = of(accountId)?.state ?? 'signed_out'
    if (state === 'ok') {
      void emit('usage://updated', accountId)
    }
    return state
  },
  usage_history: () => window.__usageHistory ?? [],
  usage_live_forget: () => null,
  usage_latest: ({ accountId }) => {
    const found = of(accountId)
    return found?.state === 'ok' && window.__asked?.includes(found.client)
      ? { ts: Date.now(), status: 'live', costUsd: null, usage: found.usage }
      : null
  }
}
