/** What is known of each browser page: the ones loaded, and what the interface shows of them. */
import { create } from 'zustand'
import type { ScreenSize } from './sizes'

/** A loaded page. Times are `performance.now()`, which stands still while the computer sleeps. */
export type Loaded = {
  projectId: string
  /** The address the view has (loaded by us, or reported by the page). */
  url: string
  /** How much smaller than its size it is drawn, to fit the tab. */
  fit: number
  /** The engine setting it was opened under. */
  engine: string
  /** The profile it is signed in with. */
  profile: string
  /** Since when no pane shows it; null while one does. */
  hiddenAt: number | null
  /** When it last refused to be freed. */
  refusedAt: number | null
}

/**
 * What the interface shows of pages: freed ones, ones playing sound, their zoom in percent (kept
 * while freed, as is the screen size), the link under the pointer, and how often find was asked for (none: closed).
 */
export const usePages = create<{
  asleep: Record<string, boolean>
  audible: Record<string, boolean>
  zoom: Record<string, number>
  size: Record<string, ScreenSize>
  link: Record<string, string>
  finding: Record<string, number>
}>()(() => ({ asleep: {}, audible: {}, zoom: {}, size: {}, link: {}, finding: {} }))

/** The loaded pages, by tab. */
export const loaded = new Map<string, Loaded>()

/** Sets a tab's `value` in `list`; a falsy one removes it. */
export function mark(
  list: keyof ReturnType<typeof usePages.getState>,
  tab: string,
  value: boolean | number | string | ScreenSize
) {
  if ((usePages.getState()[list][tab] ?? false) === (value || false)) {
    return
  }
  usePages.setState((p) => {
    const { [tab]: _, ...rest } = p[list]
    return { [list]: value ? { ...rest, [tab]: value } : rest }
  })
}
