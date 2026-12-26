/** What a click on a link does (Orca's gestures, spec Phase 3 item 12, Phase 4 §6.6). */
import type { BrowserPrefs } from '../browserPrefs'

/** Built-in browser, system browser, ask with the popover, or nothing. */
export type LinkGesture = 'builtin' | 'system' | 'popover' | null

/**
 * The gesture a click makes: plain, what Settings → Browser and passwords says (`links`); with ⌘ (Ctrl off the
 * Mac) the same without asking; with ⇧ too, the other place.
 */
export function linkGesture(
  e: Pick<MouseEvent, 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>,
  mac: boolean,
  links: BrowserPrefs['links']
): LinkGesture {
  if (e.button !== 0 || e.altKey) {
    return null
  }
  const mod = mac ? e.metaKey : e.ctrlKey
  // Ctrl-click on the Mac is a right click.
  const other = mac ? e.ctrlKey : e.metaKey
  if (other) {
    return null
  }
  if (mod) {
    return e.shiftKey === (links === 'system') ? 'builtin' : 'system'
  }
  if (e.shiftKey) {
    return null
  }
  return links === 'ask' ? 'popover' : links
}
