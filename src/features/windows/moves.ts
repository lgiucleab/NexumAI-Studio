/**
 * Moving tabs between Nexum's windows (Phase 4 §6.8.1). A tab lives in one window: it leaves with
 * what only that window knows (a terminal's screen, text not sent yet) and the other one takes it
 * over. An extra window that closes gives everything back to the main one.
 */
import * as api from '../../lib/api'
import type { ApiError } from '../../lib/api'
import { toastError } from '../../lib/toast'
import { isMain, MAIN } from '../../lib/windowLabel'
import { findSession, useApp, type State } from '../../stores/app'
import {
  allTabs,
  EMPTY_LAYOUT,
  focusedTab,
  mapTabs,
  openTab,
  tabKey,
  type TabContent
} from '../../stores/layout'
import { addQuietly, ask, mainOnly, showIn, storedWithOthers, windowOf } from '../../stores/windows'
import { useHooks } from '../../stores/hooks'
import { useSettings } from '../../stores/settings'
import { intoComposer } from '../chat/addToChat'
import { bufferKey, leaveBuffer, stashBuffer } from '../files/buffers'
import type { Released } from '../terminals/entry'
import { terminals } from '../terminals/registry'

/** One tab on its way, with what only the window that had it knows. */
export type Cargo = {
  projectId: string
  tab: TabContent
  /** The terminal it shows, if it has one. */
  terminal?: Released
  /** A shell's entry in the lists: its name and its worktree. */
  shell?: State['terminalsByProject'][string][number]
  /** Text and files in the composer, not sent yet. */
  typed?: string
  files?: string[]
  /** A chat's messages so far, when it is in the middle of a reply. */
  events?: State['events'][string]
}

/** The terminal a tab shows, by its key in the registry. */
const terminalOf = (c: TabContent) =>
  c.kind === 'session'
    ? `cli:${c.id}`
    : c.kind === 'terminal' || c.kind === 'command'
      ? `${c.kind}:${c.id}`
      : null

/** Whether `tab` can go to another window now. */
export function canMove(tab: TabContent): boolean {
  if (mainOnly(tab)) {
    return false
  }
  if (tab.kind !== 'session') {
    return true
  }
  // Its first message waits here for the setup script to end.
  const { setup, pending } = useHooks.getState()
  return setup[tab.id]?.state !== 'running' && !pending[tab.id]?.length
}

/** A folder's or a chat's tabs in this window: the chat, its files, its terminals. */
function tabsOfChat(s: State, projectId: string, sessionId: string): TabContent[] {
  const shells = s.terminalsByProject[projectId] ?? []
  return allTabs(s.layouts[projectId] ?? EMPTY_LAYOUT).filter(
    (c) =>
      (c.kind === 'session' && c.id === sessionId) ||
      (c.kind === 'terminal' && shells.some((t) => t.id === c.id && t.session === sessionId)) ||
      ('target' in c && !!c.target && 'sessionId' in c.target && c.target.sessionId === sessionId)
  )
}

/** Takes tabs out of this window, with everything that goes along. */
async function pack(projectId: string, tabs: TabContent[]): Promise<Cargo[]> {
  const keys = new Set(tabs.map(tabKey))
  // Text in the editor first: the next window reads the file, or the draft kept of it.
  await Promise.all(
    tabs.map((c) => (c.kind === 'preview' ? stashBuffer(bufferKey(c.target, c.path)) : undefined))
  )
  const { layouts } = useApp.getState()
  const left = mapTabs(layouts[projectId] ?? EMPTY_LAYOUT, (c) => (keys.has(tabKey(c)) ? null : c))
  useApp.setState({ layouts: { ...layouts, [projectId]: left } })
  // A composer that leaves the screen hands over what was typed in it.
  await new Promise((done) => setTimeout(done))
  const open = new Set(
    allTabs(left).flatMap((c) => (c.kind === 'preview' ? [bufferKey(c.target, c.path)] : []))
  )
  return Promise.all(
    tabs.map(async (tab): Promise<Cargo> => {
      const key = terminalOf(tab)
      const terminal = (key && (await terminals.release(key))) || undefined
      const s = useApp.getState()
      if (tab.kind === 'preview' && !open.has(bufferKey(tab.target, tab.path))) {
        leaveBuffer(bufferKey(tab.target, tab.path))
      }
      if (tab.kind === 'terminal') {
        const list = s.terminalsByProject[projectId] ?? []
        useApp.setState({
          terminalsByProject: {
            ...s.terminalsByProject,
            [projectId]: list.filter((t) => t.id !== tab.id)
          }
        })
        return { projectId, tab, terminal, shell: list.find((t) => t.id === tab.id) }
      }
      if (tab.kind !== 'session') {
        return { projectId, tab, terminal }
      }
      const [typed, files] = [s.prefill[tab.id], s.prefillFiles[tab.id]]
      s.clearPrefill(tab.id)
      const running = findSession(s, tab.id)?.status === 'running'
      return {
        projectId,
        tab,
        terminal,
        typed,
        files,
        events: running ? s.events[tab.id] : undefined
      }
    })
  )
}

/** Puts tabs from another window here, the first one shown, and goes on with their terminals. */
export async function take(cargo: Cargo[]): Promise<void> {
  const [first] = cargo
  if (!first) {
    return
  }
  for (const { projectId, tab, shell, typed, files, events } of cargo) {
    if (tab.kind === 'session') {
      if (events) {
        useApp.getState().goOnWith(tab.id, events)
      }
      if (typed || files?.length) {
        intoComposer(tab.id, typed ?? '', files)
      }
    }
    useApp.setState((s) => ({
      ...(shell && {
        terminalsByProject: {
          ...s.terminalsByProject,
          [projectId]: [...(s.terminalsByProject[projectId] ?? []), shell]
        }
      }),
      layouts: {
        ...s.layouts,
        [projectId]: (tab === first.tab ? openTab : addQuietly)(
          s.layouts[projectId] ?? EMPTY_LAYOUT,
          tab
        )
      }
    }))
  }
  useApp.setState({ activeProject: first.projectId, screen: 'work' })
  if (isMain) {
    saveLayouts(cargo.map((c) => c.projectId))
  }
  await Promise.all(
    cargo.map(async ({ tab, terminal }) => {
      const key = terminalOf(tab)
      if (key && terminal) {
        await terminals.adopt(key, terminal).catch(toastError)
      }
      if (tab.kind === 'session') {
        await useApp.getState().loadHistory(tab.id)
      }
    })
  )
}

/** The main window keeps every window's tabs of these projects. */
export function saveLayouts(projects: string[]) {
  for (const id of new Set(projects)) {
    const own = useApp.getState().layouts[id] ?? EMPTY_LAYOUT
    void api.layoutsSave(storedWithOthers(id, own)).catch(toastError)
  }
}

/** The moves under way, one after the other. */
let moving: Promise<unknown> = Promise.resolve()
/** Resolves once no tab is on its way out of this window. */
export const settled = () => moving

/** Moves tabs of one project to the window `to`, or to a new one. Those that can't move stay. */
export function moveTabs(projectId: string, tabs: TabContent[], to: string | null) {
  const move = moving.then(() => send(projectId, tabs, to))
  moving = move.catch(() => undefined)
  return move
}

/** One move, from start to end. */
async function send(projectId: string, tabs: TabContent[], to: string | null) {
  const going = tabs.filter(canMove)
  if (going.length === 0) {
    return
  }
  const cargo = await pack(projectId, going)
  if (to) {
    await ask(to, 'windows://take', cargo)
    await api.windowShow(to).catch(toastError)
    return
  }
  try {
    await api.windowOpen(titleOf(useApp.getState(), projectId, going[0]), JSON.stringify(cargo))
  } catch (e) {
    toastError(e as ApiError)
    await take(cargo)
  }
}

/** Moves a chat with its open files and terminals; one that isn't open opens there. */
export async function moveWorktree(sessionId: string, to: string | null) {
  const s = useApp.getState()
  const projectId = findSession(s, sessionId)?.projectId
  if (!projectId) {
    return
  }
  const chat: TabContent = { kind: 'session', id: sessionId, view: 'chat' }
  const there = windowOf(tabKey(chat))
  if (there) {
    return showIn(there, 'open', chat)
  }
  const open = tabsOfChat(s, projectId, sessionId)
  const shown = open.find((c) => tabKey(c) === tabKey(chat)) ?? chat
  await moveTabs(projectId, [shown, ...open.filter((c) => c !== shown)], to)
}

/** What a window is called: its project, and the branch or chat of what it shows. */
export function titleOf(s: State, projectId: string | null, tab: TabContent | null): string {
  const project = s.projects.find((p) => p.id === projectId)?.name
  const target = tab && 'target' in tab ? tab.target : undefined
  const id =
    tab?.kind === 'session'
      ? tab.id
      : tab?.kind === 'terminal'
        ? s.terminalsByProject[projectId ?? '']?.find((t) => t.id === tab.id)?.session
        : target && 'sessionId' in target
          ? target.sessionId
          : undefined
  const session = id ? findSession(s, id) : undefined
  return [project, session?.branch ?? session?.title].filter(Boolean).join(' · ')
}

/** Gives every tab of this extra window back to the main one. */
export async function giveBack() {
  for (const [projectId, l] of Object.entries(useApp.getState().layouts)) {
    const shown = focusedTab(l)
    const tabs = allTabs(l)
    if (tabs.length > 0) {
      // The one on screen first: that is the one the main window shows.
      const order = tabs.toSorted((a, b) => Number(b === shown) - Number(a === shown))
      await ask(MAIN, 'windows://take', await pack(projectId, order))
    }
  }
}

/** Settings are the main window's: opening them here opens them there. */
export function routeSettings(): () => void {
  return useSettings.subscribe(({ open, section, projectId }) => {
    if (open) {
      useSettings.setState({ open: false })
      void ask(MAIN, 'windows://settings', { section, projectId })
      void api.windowShow(MAIN).catch(toastError)
    }
  })
}
