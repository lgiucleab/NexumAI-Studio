/**
 * How Nexum updates (Phase 4 §6.9.2): not at all, looking only, or by itself, and how many days a
 * release has to be out first. Saved on this device. The modes are Orca's
 * (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { Update } from '@tauri-apps/plugin-updater'
import { create } from 'zustand'
import { usePolicy } from '../../lib/policy'

/** `off` never looks by itself; `check` offers what it finds; `install` also installs at startup. */
export const UPDATE_MODES = ['off', 'check', 'install'] as const
export type UpdateMode = (typeof UPDATE_MODES)[number]
/** The waits there are, in days. */
export const WAITS = [0, 1, 3, 7, 14, 30]

/** `test`: test versions too. */
type Prefs = { mode: UpdateMode; wait: number; test: boolean }

const KEY = 'nexum.updates'

/** The saved choice; anything unknown is what Nexum always did. */
export function loadUpdatePrefs(): Prefs {
  let saved: Partial<Prefs> = {}
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>
  } catch {
    // Unreadable: the defaults.
  }
  return {
    mode: UPDATE_MODES.find((m) => m === saved.mode) ?? 'install',
    wait: WAITS.find((d) => d === saved.wait) ?? 0,
    test: saved.test === true
  }
}

/** The choice, kept current. */
export const useUpdatePrefs = create<Prefs>()(() => loadUpdatePrefs())

/** Changes and saves it. */
export function setUpdatePrefs(patch: Partial<Prefs>) {
  useUpdatePrefs.setState(patch)
  localStorage.setItem(KEY, JSON.stringify(useUpdatePrefs.getState()))
}

/** The mode in force: the organization's, else the user's. */
export const updateMode = () => usePolicy.getState().updates ?? useUpdatePrefs.getState().mode

/** The same, kept current. */
export function useUpdateMode(): UpdateMode {
  const own = useUpdatePrefs((s) => s.mode)
  return usePolicy((p) => p.updates) ?? own
}

const DAY = 24 * 60 * 60 * 1000

/** When a release has been out long enough (ms); null when it has, or doesn't say its date. */
export function waitsUntil(update: Update, wait: number, now: number): number | null {
  const out = Date.parse(String(update.rawJson?.pub_date ?? ''))
  const until = out + wait * DAY
  return until > now ? until : null
}
