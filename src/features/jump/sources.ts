/**
 * What the Jump palette lists, read from the app's state: chats (not side chats), open
 * terminals, projects, and the actions and settings Nexum has; and running each of them.
 */
import type { TFunction } from 'i18next'
import { focusedContent, useApp } from '../../stores/app'
import { SECTIONS, useSettings } from '../../stores/settings'
import { activityThreads, liveStatus } from '../activity/threads'
import { useFindFiles } from '../changes/findFiles'
import { intoComposer } from '../chat/addToChat'
import { openRailPage, RAIL_PAGES, type RailPageId } from '../rail/pages'
import type { Item } from './model'

type State = ReturnType<typeof useApp.getState>

/** The PR number in a pull request address, if any. */
const prNumber = (url: string | undefined) => {
  const m = url?.match(/\/pull\/(\d+)/)
  return m ? Number(m[1]) : null
}

/** The actions that exist now: their id and whether they apply. */
function actionIds(state: State): string[] {
  const c = focusedContent(state)
  const session =
    c?.kind === 'session'
      ? Object.values(state.sessions)
          .flat()
          .find((s) => s.id === c.id)
      : undefined
  return [
    ...(state.activeProject ? ['new-chat', 'new-worktree-chat', 'new-terminal'] : []),
    'add-project',
    ...(state.activeProject ? ['search-files'] : []),
    'settings',
    ...(session?.worktreePath && !state.prUrls[session.id] ? ['open-pr'] : []),
    ...RAIL_PAGES.map((p) => `page:${p}`),
    ...SECTIONS.map((s) => `settings:${s}`)
  ]
}

/** An action's row. */
function actionItem(id: string, t: TFunction): Item {
  const [kind, rest] = id.split(':') as [string, string | undefined]
  if (kind === 'settings' && rest) {
    const title = t(`settings.sections.${rest}`)
    return {
      kind: 'action',
      key: `action:${id}`,
      id,
      title,
      badge: 'settings',
      keywords: [t('jump.settingsOf', { name: title })],
      description: null
    }
  }
  if (kind === 'page') {
    const title = t(`rail.pages.${rest}`)
    return {
      kind: 'action',
      key: `action:${id}`,
      id,
      title,
      badge: 'action',
      keywords: [],
      description: t('jump.pageHint')
    }
  }
  const name = id.replaceAll(/-(\w)/g, (_, c: string) => c.toUpperCase())
  return {
    kind: 'action',
    key: `action:${id}`,
    id,
    title: t(`jump.actions.${name}.title`),
    badge: 'action',
    keywords: t(`jump.actions.${name}.keywords`)
      .split(',')
      .map((k) => k.trim()),
    description: t(`jump.actions.${name}.description`)
  }
}

/** Everything the palette can list. */
export function collectItems(state: State, t: TFunction): Item[] {
  const names = new Map(state.projects.map((p) => [p.id, p.name]))
  const threads = new Map(activityThreads(state).map((x) => [x.id, x]))
  const items: Item[] = []
  for (const s of Object.values(state.sessions).flat()) {
    if (s.archivedAt || s.parentSessionId) {
      continue
    }
    items.push({
      kind: 'chat',
      key: `session:${s.id}`,
      id: s.id,
      title: s.title,
      projectId: s.projectId,
      projectName: names.get(s.projectId) ?? '',
      branch: s.worktreePath ? s.branch : null,
      client: s.client,
      at: s.lastActivityAt ?? s.createdAt,
      pip: liveStatus(threads.get(s.id)),
      pr: prNumber(state.prUrls[s.id])
    })
  }
  for (const p of state.projects) {
    ;(state.terminalsByProject[p.id] ?? []).forEach((term, n) =>
      items.push({
        kind: 'terminal',
        key: `terminal:${term.id}`,
        id: term.id,
        title: t('sidebar.terminalN', { n: n + 1 }),
        projectId: p.id,
        projectName: p.name,
        at: 0
      })
    )
    const git = state.git[`p:${p.id}`]
    const chats = state.sessions[p.id] ?? []
    items.push({
      kind: 'project',
      key: `project:${p.id}`,
      id: p.id,
      projectId: p.id,
      title: p.name,
      branch: git && git !== 'loading' ? git.branch : null,
      at: Math.max(0, ...chats.map((s) => s.lastActivityAt ?? s.createdAt))
    })
  }
  return [...items, ...actionIds(state).map((id) => actionItem(id, t))]
}

/** Opens or runs a palette item. */
export function activate(item: Item) {
  const app = useApp.getState()
  switch (item.kind) {
    case 'chat':
      return void app.open({ kind: 'session', id: item.id, view: 'chat' })
    case 'terminal':
      return void app.open({ kind: 'terminal', id: item.id })
    case 'project':
      useSettings.getState().close()
      return useApp.setState({ activeProject: item.id, screen: 'work' })
    case 'action':
      return runAction(item.id)
  }
}

/** Runs an action by id. */
function runAction(id: string) {
  const app = useApp.getState()
  const project = app.activeProject
  const [kind, rest] = id.split(':')
  if (kind === 'settings') {
    return useSettings.getState().show(rest as (typeof SECTIONS)[number] | undefined)
  }
  if (kind === 'page') {
    return openRailPage(rest as RailPageId)
  }
  if (id === 'add-project') {
    return void app.addProject()
  }
  if (!project) {
    return
  }
  if (id === 'new-terminal') {
    return void app.openTerminal(project)
  }
  if (id === 'search-files') {
    useFindFiles.setState({ asked: true })
    return app.showPanelItem('files')
  }
  if (id === 'open-pr') {
    const c = focusedContent(app)
    return void (c?.kind === 'session' && app.openPr(c.id))
  }
  void app.setOptions(null, { useWorktree: id === 'new-worktree-chat' })
  void app.open({ kind: 'draft', projectId: project })
}

/** The Create row: a new chat in the current project, in its own worktree, with `text` in the composer. */
export function createWorktreeChat(text: string) {
  const app = useApp.getState()
  const project = app.activeProject ?? app.projects[0]?.id
  if (!project) {
    return
  }
  intoComposer(project, text)
  void app.setOptions(null, { useWorktree: true })
  void app.open({ kind: 'draft', projectId: project })
}
