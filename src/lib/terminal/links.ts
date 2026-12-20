/** What a click on a link in a terminal does (Orca's gestures, spec Phase 3 item 12). */

/** Built-in browser, system browser, ask with the popover, or nothing. */
export type LinkGesture = 'builtin' | 'system' | 'popover' | null

/** The gesture a click makes: ⌘ (Ctrl off the Mac) opens in Nexum, with ⇧ in the system browser. */
export function linkGesture(
  e: Pick<MouseEvent, 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>,
  mac: boolean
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
    return e.shiftKey ? 'system' : 'builtin'
  }
  return e.shiftKey ? null : 'popover'
}
