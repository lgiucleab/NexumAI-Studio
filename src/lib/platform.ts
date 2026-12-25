/** What the window needs to know about the OS it runs on. */
import { create } from 'zustand'

/** True on macOS, where shortcuts use ⌘ and the title bar overlays the window. */
export const isMac = /Mac/.test(navigator.userAgent)

/** True on Windows (PowerShell commands, `%APPDATA%` paths). */
export const isWindows = /Windows/.test(navigator.userAgent)

/** How the shortcut modifier is written on this OS (keyboard glyphs, not language). */
export const modLabel = isMac ? '⌘' : 'Ctrl+'

/** True when the shortcut modifier (⌘ on macOS, Ctrl elsewhere) is held. */
export const modHeld = (e: { metaKey: boolean; ctrlKey: boolean }) =>
  isMac ? e.metaKey : e.ctrlKey

/** Whether the shortcut modifier has been down for a moment (a quick ⌘C shows nothing). */
export const useModDown = create(() => false)

let waiting = 0
/** Follows the modifier: `down` after a short wait, up at once. */
const modDown = (down: boolean) => {
  clearTimeout(waiting)
  if (down) {
    waiting = window.setTimeout(() => useModDown.setState(true, true), 400)
  } else if (useModDown.getState()) {
    useModDown.setState(false, true)
  }
}
window.addEventListener('keydown', (e) => modDown(e.key === (isMac ? 'Meta' : 'Control')))
window.addEventListener('keyup', () => modDown(false))
window.addEventListener('blur', () => modDown(false))
