/**
 * Tab-group layouts, Orca's tab model: a project's main area is a tree of
 * splits whose leaves are tab groups; each group holds tabs (one chat, draft,
 * terminal, command, browser page or file preview each) and shows its active
 * one. Pure helpers; the app store owns the state and saves it (layoutStorage.ts).
 */
import type { GitTarget } from '../lib/api'

/** What one tab shows. */
export type TabContent =
  | { kind: 'session'; id: string; view: 'chat' | 'cli' }
  | { kind: 'draft'; projectId: string }
  // A worktree chat being created (Phase 4 §6.1.3), until it becomes its session's tab.
  | { kind: 'creating'; id: string }
  | { kind: 'terminal'; id: string }
  | { kind: 'command'; id: string }
  // A new worktree's setup script (Phase 4 §6.1.1), keyed by its session.
  | { kind: 'setup'; id: string }
  // `target`: the worktree it was opened from. `profile`: whose sign-ins its page has (none: the default).
  | {
      kind: 'browser'
      id: string
      url: string | null
      title?: string | null
      target?: GitTarget
      profile?: string
    }
  // `markdown`: the file drawn as a Markdown preview (Orca's "Open Markdown Preview").
  // `changes`: its diff instead of its text.
  | {
      kind: 'preview'
      id: string
      target: GitTarget
      path: string
      markdown?: boolean
      changes?: boolean
    }
  // The Git graph of a folder (Phase 4 §6.4.6).
  | { kind: 'graph'; id: string; target: GitTarget }
  // A pull request (Phase 4 §6.4.7).
  | { kind: 'pr'; id: string; target: GitTarget; number: number }

/** A tab's content, or null where nothing shows (an empty group). */
export type PaneContent = TabContent | null

/** A strip of tabs: their order, the shown one, and the order they were shown in (most recent first). */
export type TabGroup = { id: string; tabs: TabContent[]; active: string | null; recent: string[] }

/** A leaf names a group; a split puts `a` left of (`row`) or above (`column`) `b`, `ratio` being `a`'s share. */
export type LayoutNode =
  | { group: string }
  | { dir: 'row' | 'column'; a: LayoutNode; b: LayoutNode; ratio: number }

/** A project's split tree, its groups, and the focused group's id. */
export type ProjectLayout = { root: LayoutNode; groups: Record<string, TabGroup>; focus: string }

/** Where a split puts the new group, beside the target one. */
export type Edge = 'right' | 'left' | 'down' | 'up'

/** One empty group, the layout every project starts with. */
export const EMPTY_LAYOUT: ProjectLayout = {
  root: { group: 'g0' },
  groups: { g0: { id: 'g0', tabs: [], active: null, recent: [] } },
  focus: 'g0'
}

/** A tab's identity: a session counts once in either view. */
export function tabKey(c: TabContent): string {
  return c.kind === 'draft' ? `draft:${c.projectId}` : `${c.kind}:${c.id}`
}

/** Whether two contents are the same thing. */
export function sameThing(a: PaneContent, b: PaneContent): boolean {
  return !!a && !!b && tabKey(a) === tabKey(b)
}

/** A group with `tabs`, the first shown. */
function group(tabs: TabContent[]): TabGroup {
  const active = tabs[0] ? tabKey(tabs[0]) : null
  return { id: crypto.randomUUID(), tabs, active, recent: active ? [active] : [] }
}

/** One group holding `tabs`, the first shown. */
export function layoutOf(...tabs: TabContent[]): ProjectLayout {
  const g = group(tabs)
  return { root: { group: g.id }, groups: { [g.id]: g }, focus: g.id }
}

/** Each tab in its own group, side by side in equal widths, the first focused. */
export function columns(...tabs: TabContent[]): ProjectLayout {
  const groups = tabs.map((t) => group([t]))
  const build = (i: number): LayoutNode =>
    i === groups.length - 1
      ? { group: groups[i].id }
      : { dir: 'row', a: { group: groups[i].id }, b: build(i + 1), ratio: 1 / (groups.length - i) }
  return {
    root: build(0),
    groups: Object.fromEntries(groups.map((g) => [g.id, g])),
    focus: groups[0].id
  }
}

/** Every group's id, in tree order (left to right, top to bottom). */
export function groupOrder(node: LayoutNode): string[] {
  return 'group' in node ? [node.group] : [...groupOrder(node.a), ...groupOrder(node.b)]
}

/** Every tab of every group, in tree order. */
export function allTabs(l: ProjectLayout): TabContent[] {
  return groupOrder(l.root).flatMap((id) => l.groups[id].tabs)
}

/** The shown tab of each group, in tree order. */
export function shownTabs(l: ProjectLayout): TabContent[] {
  return groupOrder(l.root).flatMap((id) => {
    const shown = activeOf(l.groups[id])
    return shown ? [shown] : []
  })
}

/** A group's shown tab. */
export function activeOf(g: TabGroup): TabContent | null {
  return g.tabs.find((t) => tabKey(t) === g.active) ?? null
}

/** The focused group's shown tab. */
export function focusedTab(l: ProjectLayout): TabContent | null {
  return activeOf(l.groups[l.focus])
}

/** The group holding the tab `key`. */
export function groupOf(l: ProjectLayout, key: string): TabGroup | undefined {
  return Object.values(l.groups).find((g) => g.tabs.some((t) => tabKey(t) === key))
}

/** `g` with `key` shown (and first in its recent list). */
export function show(g: TabGroup, key: string | null): TabGroup {
  return { ...g, active: key, recent: key ? [key, ...g.recent.filter((k) => k !== key)] : g.recent }
}

/** `l` with group `g` replaced. */
export function put(l: ProjectLayout, g: TabGroup): ProjectLayout {
  return { ...l, groups: { ...l.groups, [g.id]: g } }
}

/** Shows tab `key` and focuses its group. */
export function activateTab(l: ProjectLayout, key: string): ProjectLayout {
  const g = groupOf(l, key)
  return g ? { ...put(l, show(g, key)), focus: g.id } : l
}

/** Focuses group `id`. */
export function focusGroup(l: ProjectLayout, id: string): ProjectLayout {
  return l.groups[id] ? { ...l, focus: id } : l
}

/**
 * Opens `content`: something already open is shown where it is (taking the
 * new content, e.g. a CLI view); else it becomes a tab after group `at`'s
 * shown one (the focused group by default).
 */
export function openTab(l: ProjectLayout, content: TabContent, at = l.focus): ProjectLayout {
  const key = tabKey(content)
  const open = groupOf(l, key)
  if (open) {
    const tabs = open.tabs.map((t) => (tabKey(t) === key ? content : t))
    return activateTab(put(l, { ...open, tabs }), key)
  }
  const g = l.groups[at] ?? l.groups[l.focus]
  const index = g.tabs.findIndex((t) => tabKey(t) === g.active) + 1
  const tabs = [...g.tabs.slice(0, index), content, ...g.tabs.slice(index)]
  return { ...put(l, show({ ...g, tabs }, key)), focus: g.id }
}

/** `g` without tab `key`; the tab shown before it shows next. */
function without(g: TabGroup, key: string): TabGroup {
  const index = g.tabs.findIndex((t) => tabKey(t) === key)
  const tabs = g.tabs.filter((t) => tabKey(t) !== key)
  const recent = g.recent.filter((k) => k !== key && tabs.some((t) => tabKey(t) === k))
  if (g.active !== key) {
    return { ...g, tabs, recent }
  }
  const next =
    recent[0] ??
    (tabs[Math.min(index, tabs.length - 1)] ? tabKey(tabs[Math.min(index, tabs.length - 1)]) : null)
  return show({ ...g, tabs, recent }, next)
}

/** The tree without group `id`'s leaf: its sibling takes the parent's place. */
export function prune(node: LayoutNode, id: string): LayoutNode | null {
  if ('group' in node) {
    return node.group === id ? null : node
  }
  const a = prune(node.a, id)
  const b = prune(node.b, id)
  return !a ? b : !b ? a : { ...node, a, b }
}

/** Removes group `id` (with its tabs) unless it is the last one; focus moves to the first group left. */
function dropGroup(l: ProjectLayout, id: string): ProjectLayout {
  const root = prune(l.root, id)
  if (!root || !l.groups[id]) {
    return l
  }
  const groups = { ...l.groups }
  delete groups[id]
  return { root, groups, focus: l.focus === id ? groupOrder(root)[0] : l.focus }
}

/** Closes tab `key`; a group left empty closes too, unless it is the last one. */
export function closeTab(l: ProjectLayout, key: string): ProjectLayout {
  const g = groupOf(l, key)
  if (!g) {
    return l
  }
  const next = without(g, key)
  return next.tabs.length === 0 && Object.keys(l.groups).length > 1
    ? dropGroup(l, g.id)
    : put(l, next)
}

/**
 * Turns tab `key` into `content` where it is, shown or not as it was, without moving the
 * focus. When `content` is already open, tab `key` closes and, if it was showing, that one shows.
 */
export function swapTab(l: ProjectLayout, key: string, content: TabContent): ProjectLayout {
  const g = groupOf(l, key)
  const to = tabKey(content)
  if (!g) {
    return l
  }
  if (groupOf(l, to)) {
    const closed = closeTab(l, key)
    return g.active === key && l.focus === g.id ? activateTab(closed, to) : closed
  }
  return put(l, {
    ...g,
    tabs: g.tabs.map((t) => (tabKey(t) === key ? content : t)),
    active: g.active === key ? to : g.active,
    recent: g.recent.map((k) => (k === key ? to : k))
  })
}

/** Adds `content` right after tab `key` without showing it; nothing when `key` is not open. */
export function addBehind(l: ProjectLayout, key: string, content: TabContent): ProjectLayout {
  const g = groupOf(l, key)
  if (!g || groupOf(l, tabKey(content))) {
    return l
  }
  const at = g.tabs.findIndex((t) => tabKey(t) === key) + 1
  return put(l, { ...g, tabs: [...g.tabs.slice(0, at), content, ...g.tabs.slice(at)] })
}

/** Closes group `id` and its tabs ("Close split pane"); the last group stays. */
export function closeGroup(l: ProjectLayout, id: string): ProjectLayout {
  return dropGroup(l, id)
}

/** Moves tab `key` to position `index` of group `to` (reorder, or move between groups), shown and focused there. */
export function moveTab(l: ProjectLayout, key: string, to: string, index: number): ProjectLayout {
  const from = groupOf(l, key)
  const content = from?.tabs.find((t) => tabKey(t) === key)
  if (!from || !content || !l.groups[to]) {
    return l
  }
  let next = from.id === to ? l : closeTab(l, key)
  const g = from.id === to ? without(from, key) : next.groups[to]
  const at = Math.max(0, Math.min(index, g.tabs.length))
  const tabs = [...g.tabs.slice(0, at), content, ...g.tabs.slice(at)]
  next = put(next, show({ ...g, tabs }, key))
  return { ...next, focus: to }
}

/** The tree with group `id`'s leaf replaced by `make(leaf)`. */
function replaceLeaf(
  node: LayoutNode,
  id: string,
  make: (leaf: LayoutNode) => LayoutNode
): LayoutNode {
  if ('group' in node) {
    return node.group === id ? make(node) : node
  }
  return { ...node, a: replaceLeaf(node.a, id, make), b: replaceLeaf(node.b, id, make) }
}

/**
 * Splits group `at`: a new group holding `content` goes on its `edge`
 * (taken from where it was, if open). A group's only tab can't split off itself.
 */
export function splitWith(
  l: ProjectLayout,
  content: TabContent,
  at: string,
  edge: Edge
): ProjectLayout {
  const key = tabKey(content)
  const from = groupOf(l, key)
  if (!l.groups[at] || (from?.id === at && from.tabs.length === 1)) {
    return l
  }
  const base = from ? closeTab(l, key) : l
  // Closing the tab may have closed `at` itself only if it was `from`, ruled out above.
  const g = group([content])
  const dir = edge === 'right' || edge === 'left' ? 'row' : 'column'
  const first = edge === 'left' || edge === 'up'
  const root = replaceLeaf(base.root, at, (leaf) => ({
    dir,
    a: first ? { group: g.id } : leaf,
    b: first ? leaf : { group: g.id },
    ratio: 0.5
  }))
  return { root, groups: { ...base.groups, [g.id]: g }, focus: g.id }
}

/** Sets the ratio of the split at `path` ('' the root, then 'a'/'b' per level), kept within 10–90%. */
export function setRatio(l: ProjectLayout, path: string, ratio: number): ProjectLayout {
  const clamped = Math.min(0.9, Math.max(0.1, ratio))
  const walk = (node: LayoutNode, rest: string): LayoutNode => {
    if ('group' in node) {
      return node
    }
    if (rest === '') {
      return { ...node, ratio: clamped }
    }
    const side = rest[0] as 'a' | 'b'
    return { ...node, [side]: walk(node[side], rest.slice(1)) }
  }
  return { ...l, root: walk(l.root, path) }
}

/** Applies `change` to every tab: a new content replaces it, null closes it. */
export function mapTabs(
  l: ProjectLayout,
  change: (c: TabContent) => TabContent | null
): ProjectLayout {
  let next = l
  for (const g of Object.values(l.groups)) {
    for (const t of g.tabs) {
      const c = change(t)
      if (c === null) {
        next = closeTab(next, tabKey(t))
      } else if (c !== t) {
        const now = groupOf(next, tabKey(t))
        if (now) {
          next = put(next, { ...now, tabs: now.tabs.map((x) => (x === t ? c : x)) })
        }
      }
    }
  }
  return next
}

/** Shows the focused group's next (`step` 1) or previous (-1) tab, of the same kind only when `sameKind`; it wraps. */
export function cycleTab(l: ProjectLayout, step: 1 | -1, sameKind: boolean): ProjectLayout {
  const g = l.groups[l.focus]
  const current = activeOf(g)
  const tabs = sameKind && current ? g.tabs.filter((t) => t.kind === current.kind) : g.tabs
  if (tabs.length < 2) {
    return l
  }
  const index = current ? tabs.findIndex((t) => tabKey(t) === g.active) : -1
  const next = tabs[(index + step + tabs.length) % tabs.length]
  return put(l, show(g, tabKey(next)))
}

/** Shows the focused group's previously shown tab (Ctrl-Tab). */
export function recentTab(l: ProjectLayout): ProjectLayout {
  const g = l.groups[l.focus]
  const previous = g.recent[1]
  return previous ? put(l, show(g, previous)) : l
}
