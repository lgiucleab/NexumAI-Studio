/** Asks for a tour once its screen has settled (spec 4.6); the gate decides whether it shows. */
import { useEffect } from 'react'
import { useTours } from './store'
import type { TourId } from './tours'

/** How long a screen settles (layout, lazy pages) before its tour is asked for. */
const SETTLE_MS = 800

/** Requests tour `id` while `enabled`, after the screen settles. */
export function useTour(id: TourId, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) {
      return
    }
    const timer = setTimeout(() => useTours.getState().request(id), SETTLE_MS)
    return () => clearTimeout(timer)
  }, [id, enabled])
}
