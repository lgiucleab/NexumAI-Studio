/**
 * Keeps Nexum's windows in step (Phase 4 §6.8.1): each tells the others which tabs and terminals it
 * has, and does what they ask of it.
 */
import { z } from 'zod'
import * as api from '../../lib/api'
import { listenTo } from '../../lib/ipc'
import { isMain, MAIN, windowLabel } from '../../lib/windowLabel'
import { focusedContent, useApp } from '../../stores/app'
import { useFollowUps } from '../../stores/followUps'
import { allTabs, EMPTY_LAYOUT, mapTabs, shownTabs, tabKey } from '../../stores/layout'
import { useSettings, type SectionId } from '../../stores/settings'
import {
  addQuietly,
  ask,
  hello,
  tell,
  useWindows,
  windowOf,
  type OtherWindow,
  type RemoteAction,
  type WindowMessages
} from '../../stores/windows'
import { showNote, type Note } from '../notifications/note'
import { runMenuAction } from '../appmenu/actions'
import { intoComposer } from '../chat/addToChat'
import { keepPrefills } from '../chat/unsent'
import { terminals } from '../terminals/registry'
import { saveLayouts, take, titleOf, type Cargo } from './moves'

/** What this window has now, for the others. */
function own(): OtherWindow {
  const s = useApp.getState()
  const layouts = Object.entries(s.layouts)
  return {
    title: titleOf(s, s.activeProject, focusedContent(s)),
    focused: document.hasFocus(),
    tabs: layouts.flatMap(([projectId, l]) => allTabs(l).map((tab) => ({ projectId, tab }))),
    shown: shownTabs(s.layouts[s.activeProject ?? ''] ?? EMPTY_LAYOUT).map(tabKey),
    running: Object.keys(s.running).filter((key) => terminals.isRunning(key))
  }
}

/** Another window's terminals count as running here: nothing is sent to a chat open in one. */
function markRunning(before: string[], now: string[]) {
  const gone = before.filter((key) => !now.includes(key) && !terminals.isRunning(key))
  useApp.setState((s) => ({
    running: {
      ...s.running,
      ...Object.fromEntries(gone.map((key) => [key, false])),
      ...Object.fromEntries(now.map((key) => [key, true]))
    }
  }))
}

/** Another window said what it has. */
function heard({ from, state }: WindowMessages['windows://tabs']) {
  if (from === windowLabel) {
    return
  }
  const { others } = useWindows.getState()
  const before = others[from]
  useWindows.setState({ others: { ...others, [from]: state } })
  markRunning(before?.running ?? [], state.running)
  if (!isMain) {
    return
  }
  const projects = [...(before?.tabs ?? []), ...state.tabs].map((x) => x.projectId)
  // Both have a tab after this window loaded again: it stays where the user moved it.
  const theirs = new Set(state.tabs.map((x) => tabKey(x.tab)))
  for (const id of new Set(projects)) {
    const l = useApp.getState().layouts[id]
    if (l && allTabs(l).some((c) => theirs.has(tabKey(c)))) {
      const left = mapTabs(l, (c) => (theirs.has(tabKey(c)) ? null : c))
      useApp.setState((s) => ({ layouts: { ...s.layouts, [id]: left } }))
    }
  }
  if (JSON.stringify(before?.tabs) !== JSON.stringify(state.tabs)) {
    saveLayouts(projects)
  }
}

/** A window has gone. The tabs it didn't give back (it crashed) return to the main one. */
function closed(label: string) {
  const { [label]: gone, ...others } = useWindows.getState().others
  useWindows.setState({ others })
  if (!gone) {
    return
  }
  markRunning(gone.running, [])
  if (!isMain) {
    return
  }
  for (const { projectId, tab } of gone.tabs) {
    // shortcut: a crashed window's shells can't be shown again, until §7.11's daemon keeps them
    if (tab.kind !== 'terminal') {
      useApp.setState((s) => ({
        layouts: {
          ...s.layouts,
          [projectId]: addQuietly(s.layouts[projectId] ?? EMPTY_LAYOUT, tab)
        }
      }))
    }
  }
  saveLayouts(gone.tabs.map((x) => x.projectId))
}

/** Text put in a composer this window doesn't have goes to the window that does. */
function forwardTyped() {
  const s = useApp.getState()
  for (const id of new Set([...Object.keys(s.prefill), ...Object.keys(s.prefillFiles)])) {
    const draft = !isMain && s.projects.some((p) => p.id === id)
    const to = draft ? MAIN : windowOf(`session:${id}`)
    if (to) {
      const typed = { id, text: s.prefill[id] ?? '', files: s.prefillFiles[id] ?? [] }
      s.clearPrefill(id)
      void ask(to, 'windows://typed', typed)
    }
  }
}

/** Reads again what another window may have changed while this one was behind. */
async function refresh() {
  const { projects } = useApp.getState()
  const [accounts, everywhere, lists] = await Promise.all([
    api.accountsList(),
    api.commandsList(null),
    Promise.all(projects.map(async (p) => [p.id, await api.commandsList(p.id)] as const))
  ])
  useApp.setState({ accounts, commands: { ...Object.fromEntries(lists), '': everywhere } })
}

/** A message whose shape only Nexum's own windows make; pages in the Browser can't send any. */
const from = <T>() => z.custom<T>()

/** Keeps the windows in step; returns the stop. Runs in every window. */
export function startWindows(): () => void {
  let last = ''
  /** Tells the others what this window has, when that changed. */
  const announce = () => {
    const state = own()
    const now = JSON.stringify(state)
    if (now !== last) {
      last = now
      tell('windows://tabs', { from: windowLabel, state })
    }
  }
  const unlisten = [
    listenTo('windows://tabs', from<WindowMessages['windows://tabs']>(), heard),
    listenTo('windows://hello', from<{ from: string }>(), (m) => {
      if (m.from !== windowLabel) {
        void ask(m.from, 'windows://tabs', { from: windowLabel, state: own() })
      }
    }),
    listenTo('windows://closed', z.string(), closed),
    listenTo('windows://take', from<Cargo[]>(), (cargo) => void take(cargo)),
    listenTo('windows://typed', from<{ id: string; text: string; files: string[] }>(), (m) =>
      intoComposer(m.id, m.text, m.files)
    ),
    listenTo('windows://do', from<{ action: RemoteAction; args: unknown[] }>(), (m) => {
      const run = useApp.getState()[m.action] as (...args: unknown[]) => unknown
      void run(...m.args)
    }),
    listenTo('windows://follow-ups', from<WindowMessages['windows://follow-ups']>(), (m) => {
      if (m.from !== windowLabel) {
        useFollowUps.setState((s) => ({
          editingElsewhere: { ...s.editingElsewhere, [m.from]: m.editing }
        }))
        void useFollowUps.getState().load()
      }
    }),
    listenTo('windows://next', z.string(), async (id) => {
      // It may ask for a message this window has not read yet.
      await useFollowUps.getState().load()
      void useFollowUps.getState().next(id)
    }),
    listenTo('windows://note', from<Note>(), showNote),
    listenTo('windows://menu', z.string(), runMenuAction),
    listenTo('windows://settings', from<{ section: SectionId; projectId: string | null }>(), (m) =>
      useSettings.setState({ open: true, ...m })
    )
  ]
  const offs = [
    useApp.subscribe((s, before) => {
      if (
        s.layouts !== before.layouts ||
        s.activeProject !== before.activeProject ||
        s.running !== before.running ||
        s.sessions !== before.sessions
      ) {
        announce()
      }
      keepPrefills(s, before)
      if (s.prefill !== before.prefill || s.prefillFiles !== before.prefillFiles) {
        forwardTyped()
      }
    }),
    useWindows.subscribe(forwardTyped)
  ]
  const onFocus = () => {
    announce()
    if (!isMain) {
      void refresh().catch(() => undefined)
    }
  }
  window.addEventListener('focus', onFocus)
  window.addEventListener('blur', announce)
  // Every window that is open already answers.
  void Promise.all(unlisten).then(hello)
  return () => {
    window.removeEventListener('focus', onFocus)
    window.removeEventListener('blur', announce)
    offs.forEach((off) => off())
    unlisten.forEach((u) => void u.then((off) => off()))
  }
}
