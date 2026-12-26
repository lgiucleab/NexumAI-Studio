/**
 * Live usage (Phase 4 §6.9.3): whether the user lets Nexum ask each provider for the limits with
 * the sign-in its CLI has, which ones, and how it went. Off until they say yes; saved on this
 * device. Asked every 15 minutes while the app is in view, sooner after a failure (Orca's pace).
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { create } from 'zustand'
import { usageLive, usageLiveForget, type ClientKind, type LiveState } from '../../lib/api'
import { useApp } from '../../stores/app'
import { LIVE_CLIENTS, type LiveClient } from './prefs'

type Live = {
  /** Null: not asked yet. */
  on: boolean | null
  /** The ones the user turned off. */
  off: LiveClient[]
  /** How asking went the last time, by account. */
  state: Record<string, LiveState>
}

const KEY = 'nexum.liveUsage'
const EVERY = 15 * 60_000
/** A reading this old is asked again when the user comes back to the window. */
const BACK = 5 * 60_000
/** The first new try after a failure; each one after waits twice as long, up to `EVERY`. */
const AGAIN = 30_000

/** The saved answer; anything unreadable was not asked. */
export function loadLive(): Pick<Live, 'on' | 'off'> {
  let saved: Partial<Live> = {}
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Live>
  } catch {
    // Not asked yet.
  }
  return {
    on: typeof saved.on === 'boolean' ? saved.on : null,
    off: LIVE_CLIENTS.filter((c) => Array.isArray(saved.off) && saved.off.includes(c))
  }
}

/** Live usage, kept current. */
export const useLive = create<Live>()(() => ({ ...loadLive(), state: {} }))

/** Whether this CLI's provider is asked (or would be, before the user was asked). */
export function wantsLive(client: ClientKind, s: Pick<Live, 'on' | 'off'>): boolean {
  const c = LIVE_CLIENTS.find((x) => x === client)
  return !!c && s.on !== false && !s.off.includes(c)
}

/** Saves the user's answer. What was read for a provider that is now off is forgotten. */
export async function setLive(patch: Partial<Pick<Live, 'on' | 'off'>>) {
  useLive.setState({ ...patch, state: {} })
  const { on, off } = useLive.getState()
  localStorage.setItem(KEY, JSON.stringify({ on, off }))
  await usageLiveForget().catch(() => {})
  await askLive(true)
}

let askedAt = 0
/** The accounts whose last asking failed: how often in a row, and when. */
const failures = new Map<string, { times: number; at: number }>()

/** Whether a failed account is due for another try. */
const due = ({ times, at }: { times: number; at: number }) =>
  Date.now() - at >= Math.min(AGAIN * 2 ** (times - 1), EVERY)

/**
 * Asks the providers that are on, each account once, or only those in `only`. `force`: the user
 * clicked just now.
 */
export async function askLive(force: boolean, only?: string[]) {
  if (!useLive.getState().on) {
    return
  }
  if (!only) {
    askedAt = Date.now()
  }
  const { accounts } = useApp.getState()
  await Promise.all(
    accounts.map(async ({ id, client }) => {
      if (!wantsLive(client, useLive.getState()) || (only && !only.includes(id))) {
        return
      }
      const found = await usageLive(id, force).catch((): LiveState => 'failed')
      if (found === 'failed') {
        failures.set(id, { times: (failures.get(id)?.times ?? 0) + 1, at: Date.now() })
      } else {
        failures.delete(id)
      }
      // Turned off while it was being asked.
      if (useLive.getState().on && wantsLive(client, useLive.getState())) {
        useLive.setState((s) => ({ state: { ...s.state, [id]: found } }))
      }
    })
  )
}

/** Asks now and every 15 minutes while the window is in view; returns what stops it. */
export function startLive() {
  askedAt = 0
  failures.clear()
  const look = (every = EVERY) => {
    if (document.hidden) {
      return
    }
    if (Date.now() - askedAt >= every) {
      return void askLive(false)
    }
    const again = [...failures].filter(([, f]) => due(f)).map(([id]) => id)
    if (again.length > 0) {
      void askLive(false, again)
    }
  }
  const back = () => look(BACK)
  // The accounts are there a moment after the start.
  const first = setTimeout(() => look(), 5000)
  // Looks often, so that a computer that slept catches up.
  const timer = setInterval(() => look(), AGAIN)
  document.addEventListener('visibilitychange', back)
  return () => {
    clearTimeout(first)
    clearInterval(timer)
    document.removeEventListener('visibilitychange', back)
  }
}
