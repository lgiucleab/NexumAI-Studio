/** How the Browser behaves (Settings → Browser and passwords, Phase 4 §6.6). Kept on this device. */
import { create } from 'zustand'

/** The search engines, and where each takes words. */
export const SEARCH = {
  google: { name: 'Google', url: 'https://www.google.com/search' },
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search' },
  kagi: { name: 'Kagi', url: 'https://kagi.com/search' }
} as const

/** After how many hours out of view a page may be freed; 0: only when too many are loaded. */
export const FREE_AFTER = [1, 4, 12, 24, 72, 168, 0]

/** Where a clicked link opens: asked each time, a browser tab, or the system's browser. */
export const LINK_PLACES = ['ask', 'builtin', 'system'] as const

/** The choices. `profile`: the one new tabs open in. */
export type BrowserPrefs = {
  profile: string
  search: keyof typeof SEARCH
  freeAfter: number
  links: (typeof LINK_PLACES)[number]
}

const KEY = 'nexum.browserPrefs'

/** What nobody has changed yet. */
const DEFAULTS: BrowserPrefs = { profile: 'default', search: 'google', freeAfter: 4, links: 'ask' }

/** Whether a saved value is one of its choices. */
const GOOD: Record<keyof BrowserPrefs, (v: unknown) => boolean> = {
  profile: (v) => typeof v === 'string',
  search: (v) => Object.keys(SEARCH).includes(v as string),
  freeAfter: (v) => FREE_AFTER.includes(v as number),
  links: (v) => LINK_PLACES.includes(v as BrowserPrefs['links'])
}

/** The saved choices over the defaults; one that isn't a choice counts as not saved. */
function saved(): BrowserPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    const good = Object.entries(GOOD).filter(([k, ok]) => ok(v?.[k]))
    return { ...DEFAULTS, ...Object.fromEntries(good.map(([k]) => [k, v[k]])) }
  } catch {
    return DEFAULTS
  }
}

/** The choices, with the hook to read them. */
export const useBrowserPrefs = create<BrowserPrefs>()(() => saved())

/** Changes some choices and keeps them. */
export function setBrowserPrefs(change: Partial<BrowserPrefs>) {
  useBrowserPrefs.setState(change)
  localStorage.setItem(KEY, JSON.stringify(useBrowserPrefs.getState()))
}
