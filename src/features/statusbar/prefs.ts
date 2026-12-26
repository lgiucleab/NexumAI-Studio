/**
 * The status bar's choices, kept per device in localStorage (Orca keeps them
 * in its UI state): whether the bar shows, which items it shows (the
 * right-click menu and Settings › Appearance), and how usage chips read.
 */
import { create } from 'zustand'

const KEY = 'nexum.statusBar'

/** The CLIs whose provider has a usage page that their own sign-in opens. */
export const LIVE_CLIENTS = [
  'claude',
  'codex',
  'cursor',
  'copilot',
  'gemini',
  'grok',
  'kimi'
] as const
export type LiveClient = (typeof LIVE_CLIENTS)[number]

/** The CLIs with a usage chip; the others report nothing it could show. */
export type UsageClient = LiveClient | 'open_code'

/** Items the right-click menu can hide: one usage chip per CLI, resources, ports and sync. */
export type BarItem = UsageClient | 'resources' | 'ports' | 'sync'

/** Every item, in menu order. */
export const BAR_ITEMS: BarItem[] = [...LIVE_CLIENTS, 'open_code', 'resources', 'ports', 'sync']

/** What shows until the person says otherwise: memory in use is for those who ask for it. */
const SHOWN = BAR_ITEMS.filter((id) => id !== 'resources')

/** The items there were before the choices said which ones they knew. */
const FIRST_ITEMS: BarItem[] = ['claude', 'codex', 'gemini', 'open_code', 'ports', 'sync']

/** What the bar keeps. `mode`/`show` are Orca's usage options (View, Show). */
export type BarPrefs = {
  visible: boolean
  items: BarItem[]
  mode: 'compact' | 'detailed'
  show: 'used' | 'left'
}

const DEFAULTS: BarPrefs = { visible: true, items: SHOWN, mode: 'compact', show: 'used' }

/** The saved choices, or the defaults when none or unreadable. */
export function loadBar(): BarPrefs {
  try {
    const { known, ...saved } = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<
      BarPrefs & { known: BarItem[] }
    >
    // An item that is newer than the saved list was never hidden.
    const newer = SHOWN.filter((id) => !(known ?? FIRST_ITEMS).includes(id))
    const items = saved.items && [
      ...saved.items,
      ...newer.filter((id) => !saved.items?.includes(id))
    ]
    return { ...DEFAULTS, ...saved, items: items ?? SHOWN }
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
  localStorage.setItem(KEY, JSON.stringify({ visible, items, mode, show, known: BAR_ITEMS }))
}

/** Shows a hidden item or hides a shown one. */
export function toggleItem(id: BarItem): void {
  const items = useBar.getState().items
  setBar({ items: items.includes(id) ? items.filter((x) => x !== id) : [...items, id] })
}
