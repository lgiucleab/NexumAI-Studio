/**
 * The status bar's choices, kept per device in localStorage (Orca keeps them
 * in its UI state): whether the bar shows, which items it shows (the
 * right-click menu and Settings › Appearance), and how usage chips read.
 */
import { create } from 'zustand'

const KEY = 'nexum.statusBar'

/** The CLIs with a usage chip; the others report nothing it could show. */
export type UsageClient = 'claude' | 'codex' | 'gemini' | 'open_code'

/** Items the right-click menu can hide: one usage chip per CLI, ports and sync. */
export type BarItem = UsageClient | 'ports' | 'sync'

/** Every item, in menu order; all on by default (as Orca). */
export const BAR_ITEMS: BarItem[] = ['claude', 'codex', 'gemini', 'open_code', 'ports', 'sync']

/** What the bar keeps. `mode`/`show` are Orca's usage options (View, Show). */
export type BarPrefs = {
  visible: boolean
  items: BarItem[]
  mode: 'compact' | 'detailed'
  show: 'used' | 'left'
}

const DEFAULTS: BarPrefs = { visible: true, items: BAR_ITEMS, mode: 'compact', show: 'used' }

/** The saved choices, or the defaults when none or unreadable. */
export function loadBar(): BarPrefs {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }
  } catch {
    return DEFAULTS
  }
}

/** The status bar's choices. */
export const useBar = create<BarPrefs>()(() => loadBar())

/** Changes and saves some choices. */
export function setBar(p: Partial<BarPrefs>): void {
  useBar.setState(p)
  const { visible, items, mode, show } = useBar.getState()
  localStorage.setItem(KEY, JSON.stringify({ visible, items, mode, show }))
}

/** Shows a hidden item or hides a shown one. */
export function toggleItem(id: BarItem): void {
  const items = useBar.getState().items
  setBar({ items: items.includes(id) ? items.filter((x) => x !== id) : [...items, id] })
}
