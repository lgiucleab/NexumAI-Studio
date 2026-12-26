/**
 * An extra window's life (Phase 4 §6.8.1): it loads, takes the tabs it was opened with, and gives
 * back what it still has when it closes. Left without tabs it closes by itself.
 */
import { getCurrentWindow } from '@tauri-apps/api/window'
import * as api from '../../lib/api'
import type { ApiError } from '../../lib/api'
import { toastError } from '../../lib/toast'
import { focusedContent, useApp } from '../../stores/app'
import { allTabs } from '../../stores/layout'
import { useSync } from '../../stores/sync'
import { giveBack, routeSettings, settled, take, titleOf, type Cargo } from './moves'
import { startWindows } from './peers'

/** Whether this window has no tab at all. */
const empty = () => Object.values(useApp.getState().layouts).every((l) => allTabs(l).length === 0)

/** Runs the window; returns the stop. */
export function startExtra(): () => void {
  const win = getCurrentWindow()
  let closing = false
  let title = ''
  /** Ends the window. Its tabs go back first, whatever happens to them on the way. */
  const close = async () => {
    if (closing) {
      return
    }
    closing = true
    await settled()
    await giveBack().catch((e: unknown) => console.warn('[windows] tabs not given back:', e))
    await win.destroy()
  }
  const offs = [startWindows(), routeSettings()]
  const unlisten = win.onCloseRequested((e) => {
    e.preventDefault()
    void close()
  })
  void (async () => {
    // The plan and the sign-in, once: only the main window syncs.
    await Promise.all([useApp.getState().load(), useSync.getState().refresh()])
    const start = await api.windowStart()
    await take(JSON.parse(start ?? '[]') as Cargo[])
    const settle = async () => {
      const s = useApp.getState()
      const now = titleOf(s, s.activeProject, focusedContent(s))
      if (now && now !== title) {
        title = now
        void win.setTitle(now)
      }
      if (empty()) {
        // A tab on its way out may still come back.
        await settled()
        if (empty()) {
          void close()
        }
      }
    }
    offs.push(useApp.subscribe(() => void settle()))
    void settle()
  })().catch((e: ApiError) => toastError(e))
  return () => {
    offs.forEach((off) => off())
    void unlisten.then((off) => off())
  }
}
