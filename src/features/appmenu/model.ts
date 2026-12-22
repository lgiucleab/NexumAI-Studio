/**
 * The app menu (Orca's `register-app-menu.ts`), as data: one tree, drawn
 * natively on macOS and by the ≡ button on Windows and Linux. Only what
 * Nexum has: no Quit Completely (needs the nexumd daemon), Reload, DevTools
 * or Move to New Window.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { TFunction } from 'i18next'
import type { MenuNode, NativeRole } from '../../lib/api'

/** What the menu shows that can change while the app runs. */
export type MenuState = { mac: boolean; statusBar: boolean }

/** An item of Nexum's; `checked` makes it a checkbox. */
const item = (
  id: string,
  label: string,
  accel: string | null = null,
  checked: boolean | null = null
): MenuNode => ({
  kind: 'item',
  id,
  label,
  accel,
  checked
})
const native = (role: NativeRole, label: string): MenuNode => ({ kind: 'native', role, label })
const sub = (label: string, items: MenuNode[], window = false): MenuNode => ({
  kind: 'submenu',
  label,
  items,
  window
})
const SEP: MenuNode = { kind: 'separator' }

/** The whole menu bar, translated, for this OS and state. */
export function buildMenu(t: TFunction, s: MenuState): MenuNode[] {
  const app = t('app.title')
  const about = item('about', t('appMenu.about', { app }))
  const updates = item('updates', t('appMenu.checkUpdates'))
  const settings = item('settings', t('appMenu.settings'), 'CmdOrCtrl+,')
  const appMenu = sub(app, [
    about,
    updates,
    settings,
    SEP,
    native('services', t('appMenu.services')),
    SEP,
    native('hide', t('appMenu.hide', { app })),
    native('hideOthers', t('appMenu.hideOthers')),
    native('showAll', t('appMenu.showAll')),
    SEP,
    native('quit', t('appMenu.quit', { app }))
  ])
  const file = sub(t('appMenu.file'), [settings, SEP, native('quit', t('appMenu.exit'))])
  const edit = sub(t('appMenu.edit'), [
    native('undo', t('appMenu.undo')),
    native('redo', t('appMenu.redo')),
    SEP,
    native('cut', t('appMenu.cut')),
    native('copy', t('appMenu.copy')),
    native('paste', t('appMenu.paste')),
    native('selectAll', t('appMenu.selectAll'))
  ])
  const view = sub(t('appMenu.view'), [
    item('zoomReset', t('appMenu.resetSize'), 'CmdOrCtrl+0'),
    item('zoomIn', t('appMenu.zoomIn'), 'CmdOrCtrl+='),
    item('zoomOut', t('appMenu.zoomOut'), 'CmdOrCtrl+-'),
    SEP,
    item('jump', t('appMenu.jump'), 'CmdOrCtrl+K'),
    item('quickOpen', t('appMenu.quickOpen'), 'CmdOrCtrl+P'),
    SEP,
    native('fullscreen', t('appMenu.fullscreen')),
    SEP,
    sub(t('appMenu.appearance'), [
      item('sidebar', t('appMenu.leftSidebar'), 'CmdOrCtrl+B'),
      item('rightPanel', t('appMenu.rightSidebar')),
      item('statusBar', t('appMenu.statusBar'), null, s.statusBar)
    ])
  ])
  const window = sub(
    t('appMenu.window'),
    [
      native('minimize', t('appMenu.minimize')),
      native('zoom', t(s.mac ? 'appMenu.zoom' : 'appMenu.maximize'))
    ],
    s.mac
  )
  const help = sub(t('appMenu.help'), [
    item('report', t('appMenu.report')),
    SEP,
    item('tour', t('appMenu.explore', { app })),
    item('start', t('appMenu.gettingStarted')),
    ...(s.mac ? [] : [SEP, about, updates])
  ])
  return s.mac ? [appMenu, edit, view, window, help] : [file, edit, view, window, help]
}

/** A Tauri accelerator as this OS writes it: ⇧⌘Z on macOS, Ctrl+Shift+Z elsewhere. */
export function accelText(accel: string, mac: boolean): string {
  if (!mac) {
    return accel.replace('CmdOrCtrl', 'Ctrl')
  }
  const parts = accel.split('+')
  const key = parts.pop() ?? ''
  const glyph: Record<string, string> = { Shift: '⇧', Alt: '⌥', CmdOrCtrl: '⌘', Ctrl: '⌃' }
  // macOS lists modifiers as ⌃⌥⇧⌘.
  const order = ['Ctrl', 'Alt', 'Shift', 'CmdOrCtrl']
  return (
    order
      .filter((m) => parts.includes(m))
      .map((m) => glyph[m])
      .join('') + key
  )
}
