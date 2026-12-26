/**
 * Which of Nexum's windows this page is (Phase 4 §6.8.1). The main one has the sidebar and does
 * the background work; the others only show tabs taken from it.
 */
import { getCurrentWindow } from '@tauri-apps/api/window'

/** The first window's label. */
export const MAIN = 'main'

/** This window's label; the main one's where there is no Tauri (unit tests, the phone page). */
function own(): string {
  try {
    return getCurrentWindow().label
  } catch {
    return MAIN
  }
}

/** This window's label. */
export const windowLabel = own()

/** Whether this is the main window. */
export const isMain = windowLabel === MAIN
