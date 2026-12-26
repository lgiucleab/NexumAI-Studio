/**
 * Nexum's other windows as this one knows them (Phase 4 §6.8.1): each tells the rest which tabs it
 * has, so a tab is never open twice, and the main one saves them all. The moves themselves are in
 * `features/windows/moves.ts`.
 */
import { emit, emitTo } from '@tauri-apps/api/event'
import { create } from 'zustand'
import { windowShow, type StoredLayout } from '../lib/api'
import { isMain, MAIN, windowLabel } from '../lib/windowLabel'
import { addBehind, focusedTab, groupOf, openTab, tabKey } from './layout'
import type { ProjectLayout, TabContent } from './layout'
import { toStored } from './layoutStorage'

/** What a window tells the others about itself. */
export type OtherWindow = {
  title: string
  /** Whether it has the keyboard. */
  focused: boolean
  tabs: { projectId: string; tab: TabContent }[]
  /** The keys of the tabs on screen. */
  shown: string[]
  /** The keys of the terminals running there. */
  running: string[]
}

/** The messages between windows, and what each carries. */
export type WindowMessages = {
  /** What a window has now. */
  'windows://tabs': { from: string; state: OtherWindow }
  /** A window has just loaded: the others answer with `windows://tabs`. */
  'windows://hello': { from: string }
  /** The waiting messages changed; `editing` is the one open in the sender's composer. */
  'windows://follow-ups': { from: string; editing: string | null }
  /** A project's chats changed (`sessions://changed`, which the backend sends too). */
  'sessions://changed': string
}

/** The other windows, by label. */
export const useWindows = create<{ others: Record<string, OtherWindow> }>()(() => ({ others: {} }))

/** The message on its way: the next one waits for it, so they arrive in the order they were sent. */
let line: Promise<unknown> = Promise.resolve()
/** Sends one message after those before it; resolves once it has been handed over. */
const post = (send: () => Promise<unknown>) => (line = line.then(send, send).catch(() => undefined))

/** Tells every window, this one too. Nothing is sent while this is the only one. */
export function tell<K extends keyof WindowMessages>(name: K, payload: WindowMessages[K]) {
  if (!isMain || Object.keys(useWindows.getState().others).length > 0) {
    void post(() => emit(name, payload))
  }
}

/** Sends one window a message; resolves once it is on its way (`features/windows/moves.ts`). */
export const ask = (label: string, name: string, payload: unknown): Promise<unknown> =>
  post(() => emitTo(label, name, payload))

/** Asks every window that is open already what it has. */
export const hello = () => post(() => emit('windows://hello', { from: windowLabel }))

/** The app store's actions one window may ask of another (`windows://do`). */
export type RemoteAction =
  | 'open'
  | 'openAt'
  | 'openCli'
  | 'closeCli'
  | 'restartAgent'
  | 'openBrowser'
  | 'setScreen'

/** Runs one of the app store's actions in another window. */
export const doIn = (label: string, action: RemoteAction, ...args: unknown[]) =>
  ask(label, 'windows://do', { action, args })

/** The same, and brings that window forward: the user wants to see it. */
export async function showIn(label: string, action: RemoteAction, ...args: unknown[]) {
  await doIn(label, action, ...args)
  await windowShow(label).catch(() => undefined)
}

/**
 * Tabs only the main window has: pages in the Browser sit in that window, and a chat being made
 * (its draft, its worktree, its setup) holds a message that must not go with a closed window.
 */
export const mainOnly = (c: TabContent) =>
  c.kind === 'browser' || c.kind === 'draft' || c.kind === 'creating' || c.kind === 'setup'

/** The window that should show `tab` instead of this one, or null. */
export const homeOf = (tab: TabContent): string | null =>
  !isMain && mainOnly(tab) ? MAIN : windowOf(tabKey(tab))

/** The other window that has the tab `key`, if one does. */
export function windowOf(key: string): string | null {
  const found = Object.entries(useWindows.getState().others).find(([, w]) =>
    w.tabs.some((x) => tabKey(x.tab) === key)
  )
  return found?.[0] ?? null
}

/** Whether another window shows the tab `key` and has the keyboard. */
export const watchedElsewhere = (key: string) =>
  Object.values(useWindows.getState().others).some((w) => w.focused && w.shown.includes(key))

/** The extra window that has the keyboard, if one does. */
export const focusedExtra = () =>
  Object.entries(useWindows.getState().others).find(([, w]) => w.focused)?.[0] ?? null

/** Whether any of Nexum's windows has the keyboard. */
export const appFocused = () =>
  document.hasFocus() || Object.values(useWindows.getState().others).some((w) => w.focused)

/** `l` with `tab` added behind the shown one; an empty layout shows it. */
export function addQuietly(l: ProjectLayout, tab: TabContent): ProjectLayout {
  const shown = focusedTab(l)
  return shown && !groupOf(l, tabKey(tab)) ? addBehind(l, tabKey(shown), tab) : openTab(l, tab)
}

/**
 * What the main window saves for a project: its own tabs and the other windows', so all of them
 * are back in it after a restart.
 */
export function storedWithOthers(projectId: string, own: ProjectLayout): StoredLayout {
  const away = Object.values(useWindows.getState().others)
    .flatMap((w) => w.tabs)
    .filter((x) => x.projectId === projectId && !groupOf(own, tabKey(x.tab)))
  const l = away.reduce((all, x) => addQuietly(all, x.tab), own)
  return { projectId, ...toStored(l) }
}
