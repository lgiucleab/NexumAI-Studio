/**
 * Keeps the macOS menu bar in step with the app: sends the translated menu
 * at start, again when the language or a checkmark changes, and runs the
 * items Rust reports as clicked. Windows and Linux use the ≡ button instead.
 */
import { z } from 'zod'
import i18n from '../../i18n'
import { appMenuSet, windowShow } from '../../lib/api'
import { listenTo } from '../../lib/ipc'
import { useKeys } from '../../lib/keyboard/shortcuts'
import { isMac } from '../../lib/platform'
import { MAIN } from '../../lib/windowLabel'
import { useBar } from '../statusbar/prefs'
import { ask, focusedExtra } from '../../stores/windows'
import { useQuit } from '../quit/store'
import { runMenuAction } from './actions'
import { buildMenu } from './model'

/** The event Rust sends with a clicked item's id (`app_menu::ACTION_EVENT`). */
export const ACTION_EVENT = 'app-menu://action'

/** The items that act on the window in front; the others are the main window's. */
const ANYWHERE = ['zoomReset', 'zoomIn', 'zoomOut', 'rightPanel', 'quickOpen']

/** Runs a clicked item where the user is looking. */
export function runInFront(id: string) {
  const extra = focusedExtra()
  if (extra && ANYWHERE.includes(id)) {
    return void ask(extra, 'windows://menu', id)
  }
  if (extra) {
    void windowShow(MAIN)
  }
  runMenuAction(id)
}

/** Sends the menu for the current language and state. */
function send() {
  const menu = buildMenu(i18n.t.bind(i18n), {
    mac: true,
    statusBar: useBar.getState().visible,
    quitAsks: !useQuit.getState().told
  })
  void appMenuSet(menu).catch(() => null)
}

/** Starts the macOS menu bar; returns the stop. Nothing on other systems. */
export function startAppMenu(mac = isMac): () => void {
  if (!mac) {
    return () => {}
  }
  send()
  i18n.on('languageChanged', send)
  const offBar = useBar.subscribe((s, prev) => s.visible !== prev.visible && send())
  const offQuit = useQuit.subscribe((s, prev) => s.told !== prev.told && send())
  const offKeys = useKeys.subscribe(
    (s, prev) => (s.changed !== prev.changed || s.recording !== prev.recording) && send()
  )
  const unlisten = listenTo(ACTION_EVENT, z.string(), runInFront)
  return () => {
    i18n.off('languageChanged', send)
    offBar()
    offKeys()
    offQuit()
    void unlisten.then((off) => off())
  }
}
