/**
 * Saving and loading tab-group layouts (layout.ts): what is stored per
 * project, and how a stored layout is checked on load, dropping tabs that
 * point at something gone and turning the old preset format into one group.
 */
import type { GitTarget, StoredLayout } from '../lib/api'
import {
  EMPTY_LAYOUT,
  groupOrder,
  layoutOf,
  prune,
  show,
  tabKey,
  type TabContent,
  type LayoutNode,
  type ProjectLayout,
  type TabGroup
} from './layout'

/** Ids a stored layout may point at. */
export type Known = {
  sessions: Set<string>
  commands: Set<string>
  /** Those that went on while the app was closed; the others ended with it. */
  terminals?: Set<string>
}

/** A stored tab's folder, or null when it is broken or gone. */
function parseTarget(raw: unknown, projectId: string, known: Known): GitTarget | null {
  const t = (typeof raw === 'object' && raw ? raw : {}) as Record<string, unknown>
  const repo = typeof t.repo === 'string' ? { repo: t.repo } : {}
  if (typeof t.sessionId === 'string' && known.sessions.has(t.sessionId)) {
    return { sessionId: t.sessionId, ...repo }
  }
  return t.projectId === projectId ? { projectId, ...repo } : null
}

/** One stored tab, or null when it is broken or points at something gone. */
function parseTab(raw: unknown, projectId: string, known: Known): TabContent | null {
  if (typeof raw !== 'object' || raw === null) {
    return null
  }
  const p = raw as Record<string, unknown>
  const str = (v: unknown): v is string => typeof v === 'string'
  if (p.kind === 'session' && str(p.id) && known.sessions.has(p.id)) {
    return { kind: 'session', id: p.id, view: 'chat' }
  }
  if (p.kind === 'command' && str(p.id) && known.commands.has(p.id)) {
    return { kind: 'command', id: p.id }
  }
  if (p.kind === 'terminal' && str(p.id) && known.terminals?.has(p.id)) {
    return { kind: 'terminal', id: p.id }
  }
  if (p.kind === 'draft' && p.projectId === projectId) {
    return { kind: 'draft', projectId }
  }
  const target = parseTarget(p.target, projectId, known)
  if (p.kind === 'browser' && str(p.id) && (p.url === null || str(p.url))) {
    return {
      kind: 'browser',
      id: p.id,
      url: p.url,
      title: str(p.title) ? p.title : null,
      ...(str(p.profile) && { profile: p.profile }),
      ...(target && { target })
    }
  }
  if (p.kind === 'graph' && str(p.id) && target) {
    return { kind: 'graph', id: p.id, target }
  }
  if (p.kind === 'pr' && str(p.id) && target && typeof p.number === 'number') {
    return { kind: 'pr', id: p.id, target, number: p.number }
  }
  if (p.kind === 'preview' && str(p.id) && str(p.path) && target) {
    return {
      kind: 'preview',
      id: p.id,
      target,
      path: p.path,
      ...(p.markdown === true && { markdown: true })
    }
  }
  return null
}

/** A stored split tree, or null when broken. */
function parseNode(raw: unknown, depth = 0): LayoutNode | null {
  if (typeof raw !== 'object' || raw === null || depth > 32) {
    return null
  }
  const n = raw as Record<string, unknown>
  if (typeof n.group === 'string') {
    return { group: n.group }
  }
  const a = parseNode(n.a, depth + 1)
  const b = parseNode(n.b, depth + 1)
  if ((n.dir !== 'row' && n.dir !== 'column') || typeof n.ratio !== 'number' || !a || !b) {
    return null
  }
  return { dir: n.dir, a, b, ratio: Math.min(0.9, Math.max(0.1, n.ratio)) }
}

/**
 * Parses a stored layout; unknown, broken or stale entries are dropped, and a
 * 1/2/2×2 layout from before tabs becomes one group with its panes as tabs. Never throws.
 */
export function parseLayout(raw: StoredLayout | null, known: Known): ProjectLayout {
  if (!raw) {
    return EMPTY_LAYOUT
  }
  if (Array.isArray(raw.panes)) {
    const tabs = (raw.panes as unknown[]).flatMap((p) => parseTab(p, raw.projectId, known) ?? [])
    return tabs.length ? layoutOf(...tabs) : EMPTY_LAYOUT
  }
  const stored = (raw.panes ?? {}) as Record<string, unknown>
  let root = parseNode(stored.root)
  const groups: Record<string, TabGroup> = {}
  for (const g of Array.isArray(stored.groups) ? (stored.groups as unknown[]) : []) {
    const r = (g ?? {}) as Record<string, unknown>
    if (typeof r.id !== 'string' || !Array.isArray(r.tabs)) {
      continue
    }
    const tabs = r.tabs.flatMap((t) => parseTab(t, raw.projectId, known) ?? [])
    const active = tabs.some((t) => tabKey(t) === r.active) ? (r.active as string) : null
    groups[r.id] = show(
      { id: r.id, tabs, active: null, recent: [] },
      active ?? (tabs[0] ? tabKey(tabs[0]) : null)
    )
  }
  if (!root) {
    return EMPTY_LAYOUT
  }
  // Leaves without a group, and groups left empty, go; the tree closes up around them.
  for (const id of groupOrder(root)) {
    if (!groups[id]?.tabs.length) {
      root = root && prune(root, id)
    }
  }
  if (!root) {
    return EMPTY_LAYOUT
  }
  const order = groupOrder(root)
  const kept = Object.fromEntries(order.map((id) => [id, groups[id]]))
  return {
    root,
    groups: kept,
    focus: order.includes(stored.focus as string) ? (stored.focus as string) : order[0]
  }
}

/** What is saved: CLI views are saved as chat; setup runs and chats being created are left out (they don't survive a restart). */
export function toStored(l: ProjectLayout): { kind: 'tabs'; panes: StoredLayout['panes'] } {
  const groups = Object.values(l.groups).map((g) => ({
    id: g.id,
    tabs: g.tabs.flatMap((t) =>
      t.kind === 'setup' || t.kind === 'creating'
        ? []
        : [t.kind === 'session' ? { ...t, view: 'chat' } : t]
    ),
    active: g.active
  }))
  return { kind: 'tabs', panes: { root: l.root, groups, focus: l.focus } as StoredLayout['panes'] }
}
