/**
 * In-app updates: asks GitHub's latest release (through Tauri's updater) for
 * a newer Nexum. At startup it installs and restarts by itself when that ends
 * nothing; otherwise, and for later checks, it waits for "Restart to update".
 * What goes on in the background program ends only with a version that restarts
 * that program, which each release says in its feed (`scripts/release-info.ts`).
 * `prefs.ts` has the user's choices: less than that, and only after some days.
 * The update is signed with the owner's update key and checked before install.
 */
import { toastError } from '../../lib/toast'
import { Update } from '@tauri-apps/plugin-updater'
import { relaunch } from '@tauri-apps/plugin-process'
import { create } from 'zustand'
import { z } from 'zod'
import { backgroundWork, updateCheck, type ApiError, type Work } from '../../lib/api'
import { some } from '../quit/store'
import { policyRead } from '../../lib/policy'
import { updateMode, useUpdatePrefs, waitsUntil } from './prefs'

/** Where people download an installer by hand when an update can't install. */
export const RELEASES_URL = 'https://github.com/lgiucleab/NexumAI-Studio/releases/latest'

/**
 * Where an update stands. `held`: it has not been out as long as the user wants. `failed`: the
 * install broke, offer the download page. `package`: a package manager updates this copy.
 */
export type Phase = 'idle' | 'held' | 'found' | 'downloading' | 'upToDate' | 'failed' | 'package'

/** The update state and its actions. */
type Updates = {
  update: Update | null
  phase: Phase
  /** Download progress 0–1, or null when the size is unknown. */
  progress: number | null
  /** "Later" was clicked: hide until the next launch or a manual check. */
  hidden: boolean
  /** The install was started by `autoUpdate`, not by a click. */
  auto: boolean
  /** When a `held` update stops waiting (ms). */
  until: number | null
  /** The version whose wait the user skipped. */
  skipped: string | null
  checkNow: (manual: boolean) => Promise<void>
  install: () => Promise<void>
  autoUpdate: () => Promise<void>
  /** The check of a window left open, unless the user turned updates off. */
  lookAgain: () => Promise<void>
  /** Offers a `held` update now. */
  skipWait: () => void
  later: () => void
}

/** State before any check. */
export const initialUpdates = {
  update: null,
  phase: 'idle' as Phase,
  progress: null,
  hidden: false,
  auto: false,
  until: null,
  skipped: null
}

/** Which background programs a version goes on with: from `oldest` to its own. */
const feedSchema = z.object({ background: z.object({ version: z.number(), oldest: z.number() }) })

/** Whether installing `update` leaves a background program of `version` running. */
function goesOn(update: Update, version: number | null): boolean {
  const feed = feedSchema.safeParse(update.rawJson)
  if (!feed.success || version === null) {
    return false
  }
  const { oldest, version: newest } = feed.data.background
  return oldest <= version && version <= newest
}

/** How many agents and terminals restarting into `update` ends; null when that can't be told. */
export async function whatEnds(update: Update): Promise<Work['all'] | null> {
  const work = await backgroundWork().catch(() => null)
  if (!work || !goesOn(update, work.version)) {
    return work && work.all
  }
  return {
    agents: work.all.agents - work.background.agents,
    terminals: work.all.terminals - work.background.terminals
  }
}

/** Whether installing `update` ends something, or might. */
export async function endsWork(update: Update): Promise<boolean> {
  const ends = await whatEnds(update)
  return !ends || some(ends)
}

/** Puts an update failure in the window's error bar. */
function fail(e: unknown) {
  const message = e instanceof Error ? String(e) : ((e as ApiError).message ?? String(e))
  toastError({ code: 'update.failed', message })
}

/** The newest version, or null when this is it. */
async function check(): Promise<Update | null> {
  const found = await updateCheck(useUpdatePrefs.getState().test)
  if (!found) {
    return null
  }
  const { feed, ...update } = found
  return new Update({ ...update, rawJson: JSON.parse(feed) as Record<string, unknown> })
}

/** The update store. */
export const useUpdates = create<Updates>()((set, get) => ({
  ...initialUpdates,

  async checkNow(manual) {
    try {
      const update = await check()
      if (update) {
        const until =
          update.version === get().skipped
            ? null
            : waitsUntil(update, useUpdatePrefs.getState().wait, Date.now())
        // One that waits is only news to who asks.
        set({ update, until, phase: until ? 'held' : 'found', hidden: !!until && !manual })
      } else if (manual) {
        set({ phase: 'upToDate' })
      }
    } catch (e) {
      if ((e as ApiError).code === 'update.package') {
        set({ phase: 'package' })
        return
      }
      // At startup people are often offline: only a check they asked for reports.
      if (manual) {
        fail(e)
      }
    }
  },

  async install() {
    const { update } = get()
    if (!update) {
      return
    }
    set({ phase: 'downloading', progress: null })
    let total = 0
    let done = 0
    try {
      await update.download((e) => {
        if (e.event === 'Started') {
          total = e.data.contentLength ?? 0
        } else if (e.event === 'Progress') {
          done += e.data.chunkLength
          if (total > 0) {
            set({ progress: Math.min(done / total, 1) })
          }
        }
      })
      // Work started during an automatic download: leave it to "Restart to update".
      // shortcut: that click downloads again; keep the bytes if updates get large.
      if (get().auto && (await endsWork(update))) {
        set({ phase: 'found', auto: false })
        return
      }
      // Windows: this exits the app and its installer starts the new version.
      await update.install()
    } catch (e) {
      set({ phase: 'failed', auto: false })
      fail(e)
      return
    }
    await relaunch()
  },

  async autoUpdate() {
    await get().lookAgain()
    const { update, phase } = get()
    if (phase !== 'found' || !update || updateMode() !== 'install' || (await endsWork(update))) {
      return
    }
    set({ auto: true })
    await get().install()
  },

  async lookAgain() {
    // What the organization decided comes first.
    await policyRead()
    if (updateMode() !== 'off' && get().phase !== 'downloading') {
      await get().checkNow(false)
    }
  },

  skipWait() {
    set({ phase: 'found', until: null, hidden: false, skipped: get().update?.version ?? null })
  },

  later() {
    set({ hidden: true })
  }
}))
