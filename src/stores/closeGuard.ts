/**
 * What may hold a tab open: the file editor asks here before a tab with unsaved text closes
 * (Phase 4 §6.5.1). Apart from both stores, so the tabs don't import the editor.
 */
import type { TabContent } from './layout'

/** True keeps the tab open for now (the guard closes it itself, or asks the user). */
export type CloseGuard = (tab: TabContent) => boolean

let guard: CloseGuard = () => false

/** Sets the guard. */
export const setCloseGuard = (g: CloseGuard) => {
  guard = g
}

/** Whether `tab` stays open for now. */
export const heldOpen = (tab: TabContent) => guard(tab)
