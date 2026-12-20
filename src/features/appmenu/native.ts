/**
 * Keeps the macOS menu bar in step with the app: sends the translated menu
 * at start, again when the language or a checkmark changes, and runs the
 * items Rust reports as clicked. Windows and Linux use the ≡ button instead.
 */
import { z } from 'zod'
import i18n from '../../i18n'
import { appMenuSet } from '../../lib/api'
import { listenTo } from '../../lib/ipc'
import { isMac } from '../../lib/platform'
import { useBar } from '../statusbar/prefs'
import { runMenuAction } from './actions'
import { buildMenu } from './model'

/** The event Rust sends with a clicked item's id (`app_menu::ACTION_EVENT`). */
export const ACTION_EVENT = 'app-menu://action'

/** Sends the menu for the current language and state. */
function send() {
  const menu = buildMenu(i18n.t.bind(i18n), { mac: true, statusBar: useBar.getState().visible })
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
  const unlisten = listenTo(ACTION_EVENT, z.string(), runMenuAction)
  return () => {
    i18n.off('languageChanged', send)
    offBar()
    void unlisten.then((off) => off())
  }
}
