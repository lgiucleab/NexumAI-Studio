/**
 * What each app-menu item does, for the macOS menu bar and the ≡ menu alike.
 * On Windows and Linux the system items (Copy, Minimize, Exit…) run here too,
 * since there is no native menu to run them.
 */
import { getCurrentWindow } from '@tauri-apps/api/window'
import { openLink, type NativeRole } from '../../lib/api'
import { setZoom, zoomLevel, ZOOM_STEP } from '../../lib/zoom'
import { useApp } from '../../stores/app'
import { useSettings } from '../../stores/settings'
import { useSidebar } from '../../stores/sidebar'
import { setBar, useBar } from '../statusbar/prefs'
import { askQuitAll, quit } from '../quit/store'
import { useTours } from '../tours/store'
import { useUpdates } from '../updates/store'

/** The window event that toggles the Jump palette (it owns its open state). */
export const JUMP_EVENT = 'nexum:jump'
/** The window event that toggles Quick Open. */
export const QUICK_OPEN_EVENT = 'nexum:quick-open'
/** Where problems are reported (the profile menu's Report a problem). */
const ISSUES = 'https://github.com/lgiucleab/NexumAI-Studio/issues/new'

/** Runs one of Nexum's items by id; unknown ids do nothing. */
export function runMenuAction(id: string): void {
  const actions: Record<string, () => unknown> = {
    about: () => useSettings.getState().show('about'),
    updates: () => useUpdates.getState().checkNow(true),
    settings: () => useSettings.getState().show(),
    quit: () => quit(),
    quitAll: () => askQuitAll(),
    zoomReset: () => setZoom(0),
    zoomIn: () => setZoom(zoomLevel() + ZOOM_STEP),
    zoomOut: () => setZoom(zoomLevel() - ZOOM_STEP),
    jump: () => window.dispatchEvent(new Event(JUMP_EVENT)),
    quickOpen: () => window.dispatchEvent(new Event(QUICK_OPEN_EVENT)),
    sidebar: () => useSidebar.getState().toggle(),
    rightPanel: () => useApp.getState().toggleRightPanel(),
    statusBar: () => setBar({ visible: !useBar.getState().visible }),
    report: () => openLink(ISSUES),
    tour: () => useTours.getState().request('rail', { force: true }),
    start: () => useSettings.getState().show('start')
  }
  void actions[id]?.()
}

/** Runs a system item in the page (Windows and Linux); `target` is the field that had focus. */
export async function runNative(role: NativeRole, target: Element | null): Promise<void> {
  const win = getCurrentWindow()
  if (target instanceof HTMLElement) {
    target.focus()
  }
  switch (role) {
    case 'minimize':
      return win.minimize()
    case 'zoom':
      return win.toggleMaximize()
    case 'fullscreen':
      return win.setFullscreen(!(await win.isFullscreen()))
    case 'quit':
      return quit()
    case 'paste': {
      // execCommand('paste') is blocked in webviews; the clipboard API is not.
      const text = await navigator.clipboard.readText()
      document.execCommand('insertText', false, text)
      return
    }
    case 'selectAll':
      document.execCommand('selectAll')
      return
    case 'undo':
    case 'redo':
    case 'cut':
    case 'copy':
      document.execCommand(role)
      break
    default:
    // Services, Hide, Hide Others and Show All exist only on macOS.
  }
}
