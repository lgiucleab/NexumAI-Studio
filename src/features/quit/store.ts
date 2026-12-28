/**
 * Leaving the app (Phase 5 row 1): the first time agents go on without it, the user is told; Quit
 * Completely and Stop all ask first. `QuitDialog` shows the question.
 */
import { getCurrentWindow } from '@tauri-apps/api/window'
import { exit } from '@tauri-apps/plugin-process'
import { create } from 'zustand'
import {
  backgroundStop,
  backgroundWork,
  quitCompletely,
  trayHide,
  windowShow,
  type Work
} from '../../lib/api'
import type { ApiError } from '../../lib/api'
import { useKeepRunning } from '../../lib/terminal/keepRunning'
import { toastError } from '../../lib/toast'
import { MAIN } from '../../lib/windowLabel'
import { saveUnsent } from '../chat/unsent'
import { useTray } from '../tray/store'

const TOLD = 'nexum.quitTold'

/** What is asked: about the first quit, quitting for good, or stopping what is in the background. */
export type Asked = { what: 'first' | 'all' | 'stop'; count: Work['all'] }

/** The open question, and whether the user knows that agents go on. */
export const useQuit = create<{ asked: Asked | null; told: boolean }>()(() => ({
  asked: null,
  told: localStorage.getItem(TOLD) === 'yes'
}))

/** Whether anything is in `count`. */
export const some = (count: Work['all']) => count.agents + count.terminals > 0

/** Whether the user has to be told first that agents go on; asks them then. */
async function mustTell(): Promise<boolean> {
  if (useQuit.getState().told || !useKeepRunning.getState().on) {
    return false
  }
  // Leaving always works, whatever the backend says.
  const work = await backgroundWork().catch(() => null)
  if (!work?.background.agents) {
    return false
  }
  useQuit.setState({ asked: { what: 'first', count: work.background } })
  // Asked from the icon's menu, the window with the question may be hidden.
  void windowShow(MAIN).catch(() => {})
  return true
}

/** Quits; what may go on without the app does. */
export async function quit(): Promise<void> {
  if (!(await mustTell())) {
    await saveUnsent()
    await exit(0)
  }
}

/** The user has read that agents go on: quits, and never says it again. */
export async function quitTold(): Promise<void> {
  localStorage.setItem(TOLD, 'yes')
  useQuit.setState({ told: true })
  await saveUnsent()
  await exit(0)
}

/** Quit Completely: asks first when that ends something. */
export async function askQuitAll(): Promise<void> {
  await saveUnsent()
  const work = await backgroundWork().catch(() => null)
  if (work && some(work.all)) {
    useQuit.setState({ asked: { what: 'all', count: work.all } })
  } else {
    await quitCompletely()
  }
}

/** Does what was asked about in `what`. */
export async function confirmed(what: 'all' | 'stop'): Promise<void> {
  await (what === 'all' ? quitCompletely() : backgroundStop()).catch((e: ApiError) => toastError(e))
}

/**
 * Closing the main window hides it when the app keeps running beside the clock. Else it quits:
 * keeps what is typed, and tells first, as `quit` does. Returns the stop.
 */
export function startQuit(): () => void {
  const unlisten = getCurrentWindow().onCloseRequested(async (e) => {
    await saveUnsent()
    const hidden = useTray.getState().keep && (await trayHide().catch(() => false))
    if (hidden || (await mustTell())) {
      e.preventDefault()
    }
  })
  return () => void unlisten.then((off) => off())
}
