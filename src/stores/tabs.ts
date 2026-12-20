/**
 * The right panel's tabs: each project keeps an ordered list (a menu or a
 * tool) and its active tab. Browser pages, file previews and terminals open
 * as main-area tabs instead (see `layout.ts`). A Side chat tab
 * has no session of its own: it shows the focused chat's side chat. A
 * Background tasks tab lists every project's off-screen work. Pure helpers;
 * the app store owns the state and saves it in localStorage.
 */
/** A menu item that can fill a tab. */
export type ItemKind = 'changes' | 'browser' | 'files' | 'terminal' | 'agent' | 'sidechat' | 'tasks'

/** A menu item that opens a main-area tab, not a panel tab. */
export type MainKind = 'browser' | 'terminal'

/** One tab: the menu or a tool. */
export type PanelTab = { id: string; kind: 'menu' | Exclude<ItemKind, MainKind> }

/** A project's tabs, left to right, and which one shows. */
export type ProjectTabs = { tabs: PanelTab[]; active: string }

/** What a project without tabs of its own starts with: Changes, as the panel always did. */
export const DEFAULT_TABS: ProjectTabs = {
  tabs: [{ id: 'first', kind: 'changes' }],
  active: 'first'
}

const KINDS = ['menu', 'changes', 'files', 'agent', 'sidechat', 'tasks']

/** A fresh tab of `kind`. */
export function newTab(kind: PanelTab['kind']): PanelTab {
  return { id: crypto.randomUUID(), kind }
}

/** Shows `tab`: in place of the active tab when that is a menu, else as a new tab at the end. */
export function fill(p: ProjectTabs, tab: PanelTab): ProjectTabs {
  const onMenu = p.tabs.some((t) => t.id === p.active && t.kind === 'menu')
  const tabs = onMenu ? p.tabs.map((t) => (t.id === p.active ? tab : t)) : [...p.tabs, tab]
  return { tabs, active: tab.id }
}

/** The + button: a new menu tab at the end, shown. */
export function addMenu(p: ProjectTabs): ProjectTabs {
  const tab = newTab('menu')
  return { tabs: [...p.tabs, tab], active: tab.id }
}

/** Closes tab `id`; the active one moves right, else left; the last one leaves a menu tab. */
export function close(p: ProjectTabs, id: string): ProjectTabs {
  const i = p.tabs.findIndex((t) => t.id === id)
  const tabs = p.tabs.filter((t) => t.id !== id)
  if (tabs.length === 0) {
    return addMenu({ tabs, active: '' })
  }
  if (p.active !== id) {
    return { tabs, active: p.active }
  }
  return { tabs, active: tabs[Math.min(i, tabs.length - 1)].id }
}

/**
 * `p` as tabs this file saved, or null: known kinds and an active tab among
 * them. Browser, preview and terminal tabs from before they moved to the main
 * area are dropped (the first tab left shows instead).
 */
function valid(p: unknown): ProjectTabs | null {
  const x = p as ProjectTabs | null
  if (!Array.isArray(x?.tabs) || !x.tabs.some((t) => t?.id === x.active)) {
    return null
  }
  if (
    !x.tabs.every(
      (t) =>
        typeof t?.id === 'string' && [...KINDS, 'browser', 'preview', 'terminal'].includes(t.kind)
    )
  ) {
    return null
  }
  const tabs = x.tabs.filter((t) => KINDS.includes(t.kind)).map((t) => ({ id: t.id, kind: t.kind }))
  if (tabs.length === 0) {
    return null
  }
  return { tabs, active: tabs.some((t) => t.id === x.active) ? x.active : tabs[0].id }
}

/** Saved tabs by project id, read from `raw` (localStorage); anything broken is dropped. */
export function parseTabs(raw: string | null): Record<string, ProjectTabs> {
  try {
    const all = JSON.parse(raw ?? '{}') as Record<string, unknown>
    return Object.fromEntries(
      Object.entries(all ?? {}).flatMap(([id, p]) => {
        const tabs = valid(p)
        return tabs ? [[id, tabs]] : []
      })
    )
  } catch {
    return {}
  }
}
