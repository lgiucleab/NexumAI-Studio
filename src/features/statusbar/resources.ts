/**
 * What the app, its chats and its terminals use (Phase 4 §6.9.5), as last measured: every 2 s
 * while the panel is open, every 30 s for the bar's figure while the window shows.
 */
import { create } from 'zustand'
import { resourcesRead, type ApiError, type Resources } from '../../lib/api'
import { errorText } from '../../lib/toast'
import { useBar } from './prefs'

/** How often the open panel measures, and the bar's figure. */
const OPEN = 2_000
const CLOSED = 30_000

/** The last reading, and why there is no newer one. */
type State = {
  now: Resources | null
  error: string | null
  /** The panel shows, also when the bar has no such item. */
  open: boolean
}

/** The measurements' store. */
export const useResources = create<State>()(() => ({
  now: null,
  error: null,
  open: false
}))

/** The reading under way: a slow one is never overtaken. */
let busy: Promise<void> | null = null

/** Measures once; a failure keeps the last reading. */
export function measure(): Promise<void> {
  busy ??= resourcesRead()
    .then((now) => useResources.setState({ now, error: null }))
    .catch((e: ApiError) => useResources.setState({ error: errorText(e) }))
    .finally(() => (busy = null))
  return busy
}

/** Measures now and then every `every` ms while the window shows and `wanted`; returns the stop. */
function repeat(every: number, wanted: () => boolean): () => void {
  /** One turn. */
  const tick = () => {
    if (document.visibilityState === 'visible' && wanted()) {
      void measure()
    }
  }
  tick()
  const timer = setInterval(tick, every)
  return () => clearInterval(timer)
}

/** Keeps the bar's figure; returns the stop. */
export const startResources = () =>
  repeat(CLOSED, () => useBar.getState().visible && useBar.getState().items.includes('resources'))

/** Keeps the open panel; returns the stop. */
export const watchResources = () => repeat(OPEN, () => true)
