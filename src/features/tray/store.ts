/**
 * The icon beside the clock (Windows, Linux) or in the menu bar (macOS): with "Keep running when I
 * close the window" on, closing the main window only hides it, so the phone, automations and chats
 * waiting for a limit go on. It also shows when the app opens at sign-in, which it does with no
 * window. Rust draws the icon (`tray.rs`); its menu is made here, where the texts and chats are.
 */
import type { TFunction } from 'i18next'
import { z } from 'zod'
import { create } from 'zustand'
import i18n from '../../i18n'
import { loginStart, loginStartSet, traySet, windowShow } from '../../lib/api'
import type { ApiError, MenuNode, Session } from '../../lib/api'
import { listenTo } from '../../lib/ipc'
import { toastError } from '../../lib/toast'
import { MAIN } from '../../lib/windowLabel'
import { useApp } from '../../stores/app'
import { ACTION_EVENT } from '../appmenu/native'
import { quit } from '../quit/store'
import { asking, newChat } from '../sidebar/chats'

const KEY = 'nexum.tray'
/** Most waiting chats in the menu, and most letters of a title. */
const CHATS = 10
const LETTERS = 50

/** Whether closing the window keeps the app running (off until chosen), and whether it opens at sign-in. */
export const useTray = create<{ keep: boolean; login: boolean }>()(() => ({
  keep: localStorage.getItem(KEY) === 'on',
  login: false
}))

/** Changes whether closing the window keeps the app running. */
export function setKeep(keep: boolean): void {
  localStorage.setItem(KEY, keep ? 'on' : 'off')
  useTray.setState({ keep })
}

/** Changes whether the app opens at sign-in. */
export async function setLogin(login: boolean): Promise<void> {
  await loginStartSet(login).then(
    () => useTray.setState({ login }),
    (e: ApiError) => toastError(e)
  )
}

/** The chats that wait for the user's answer. */
function waiting(): Pick<Session, 'id' | 'title'>[] {
  const s = useApp.getState()
  return Object.values(s.sessions)
    .flat()
    .filter((x) => s.titles[`cli:${x.id}`] === 'permission' || asking(s.events[x.id]))
}

/** The icon's menu: the chats that wait, New chat, Open and Quit. */
export function trayMenu(t: TFunction, chats: Pick<Session, 'id' | 'title'>[]): MenuNode[] {
  const item = (id: string, label: string): MenuNode => ({
    kind: 'item',
    id: `tray:${id}`,
    label,
    accel: null,
    checked: null
  })
  const short = (text: string) =>
    text.length > LETTERS ? `${text.slice(0, LETTERS - 1).trimEnd()}…` : text
  return [
    ...(chats.length
      ? [
          item('waiting', t('tray.waiting')),
          ...chats.slice(0, CHATS).map((c) => item(`chat:${c.id}`, short(c.title))),
          { kind: 'separator' } as const
        ]
      : []),
    item('new', t('sidebar.newSession')),
    item('open', t('tray.open')),
    { kind: 'separator' },
    item('quit', t('tray.quit'))
  ]
}

/** Does what a clicked item of the icon's menu says; other menus' items are not ours. */
export async function runTray(id: string): Promise<void> {
  if (!id.startsWith('tray:')) {
    return
  }
  if (id === 'tray:quit') {
    return quit()
  }
  await windowShow(MAIN)
  const { activeProject, projects, open } = useApp.getState()
  const project = activeProject ?? projects[0]?.id
  if (id === 'tray:new' && project) {
    newChat(project)
  } else if (id.startsWith('tray:chat:')) {
    await open({ kind: 'session', id: id.slice('tray:chat:'.length), view: 'chat' })
  }
}

/** Keeps the icon and its menu in step with the app; returns the stop. */
export function startTray(): () => void {
  let sent = 'null'
  const send = () => {
    const { keep, login } = useTray.getState()
    const chats = keep || login ? waiting() : []
    const menu = keep || login ? trayMenu(i18n.t.bind(i18n), chats) : null
    const now = JSON.stringify(menu)
    if (now !== sent) {
      sent = now
      void traySet(menu, chats.length > 0).catch((e: ApiError) => {
        // Without an icon the window can't hide (`tray.rs`), so the switch must not say it does.
        setKeep(false)
        toastError(e)
      })
    }
  }
  send()
  void loginStart().then(
    (login) => useTray.setState({ login }),
    () => {}
  )
  i18n.on('languageChanged', send)
  const offTray = useTray.subscribe(send)
  const offApp = useApp.subscribe(send)
  const unlisten = listenTo(ACTION_EVENT, z.string(), (id) => void runTray(id))
  return () => {
    i18n.off('languageChanged', send)
    offTray()
    offApp()
    void unlisten.then((off) => off())
  }
}
