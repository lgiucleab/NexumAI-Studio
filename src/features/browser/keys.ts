/**
 * The Browser's shortcuts, for keys pressed beside a page (its bar, the find field). Inside a
 * page the native view takes the same ones (`src-tauri/src/browser/native/mod.rs`).
 */
import type { BrowserKey } from '../../lib/api'
import { isMac, modHeld } from '../../lib/platform'

/** Each shortcut as a Tauri accelerator, for `accelText`. */
export const ACCEL = {
  find: 'CmdOrCtrl+F',
  hard_reload: 'CmdOrCtrl+Shift+R',
  devtools: isMac ? 'Alt+CmdOrCtrl+I' : 'CmdOrCtrl+Shift+I'
}

/** The Browser's shortcut `e` is, if any. */
export function pageKey(e: KeyboardEvent): BrowserKey | null {
  if (!modHeld(e)) {
    return null
  }
  // With ⌥ held a Mac types another character, so the physical key says which it is.
  const key =
    e.altKey && e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : e.key.toLowerCase()
  if (key === 'i' && e.altKey === isMac && e.shiftKey !== isMac) {
    return 'devtools'
  }
  if (e.altKey) {
    return null
  }
  if (key === '=' || key === '+') {
    return 'zoom_in'
  }
  if (key === 'r') {
    return e.shiftKey ? 'hard_reload' : 'reload'
  }
  if (e.shiftKey) {
    return null
  }
  return key === 'f' ? 'find' : key === '-' ? 'zoom_out' : key === '0' ? 'zoom_reset' : null
}
