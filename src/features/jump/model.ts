/**
 * The Jump palette's rows (Orca's `worktree-jump` layout, on Nexum's chats and projects).
 * Empty query: "Recent Chats & Terminals" (by last focus, 6, numbered ⌘1…) then "Recent
 * Projects", ten rows in all. Typed: chats and projects interleave (6 of the stronger section,
 * 3 of the other, then the rest of each), then actions and settings, then the Create row.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { ClientKind } from '../../lib/api'
import { matchDoc, parseQuery, type Doc } from './match'

/** A chat's live state on its icon: working, needs you, failed, or finished and unread. */
export type Pip = 'working' | 'permission' | 'failed' | 'done' | null

/** Something the palette can jump to or run. `key` is stable across opens. */
export type Item =
  | {
      kind: 'chat'
      key: string
      id: string
      title: string
      projectId: string
      projectName: string
      branch: string | null
      client: ClientKind
      at: number
      pip: Pip
      pr: number | null
    }
  | {
      kind: 'terminal'
      key: string
      id: string
      title: string
      projectId: string
      projectName: string
      at: number
    }
  | {
      kind: 'project'
      key: string
      id: string
      projectId: string
      title: string
      branch: string | null
      at: number
    }
  | {
      kind: 'action'
      key: string
      id: string
      title: string
      badge: 'action' | 'settings'
      keywords: string[]
      description: string | null
    }

/** The palette's sections, which name their headers. */
export type Section = 'recent' | 'recentProjects' | 'chats' | 'projects' | 'actions'

/** One list row. */
export type Row =
  | { type: 'header'; id: string; label: Section }
  | {
      type: 'item'
      id: string
      item: Item
      ranges: [number, number][]
      digit?: number
      current?: boolean
    }
  | { type: 'more'; id: string; section: Section; count: number }
  | { type: 'create'; id: string; query: string }

/** What the layout depends on besides the items. */
export type LayoutOptions = {
  query: string
  /** Project ids the filter keeps; empty keeps all. */
  filter: string[]
  /** "See more" clicks per section. */
  expand: Partial<Record<Section, number>>
  /** Last focus time by item key, on this device. */
  recents: Record<string, number>
  /** The chat or terminal on screen. */
  current: string | null
  activeProject: string | null
  /** The recent order fixed when the palette opened. */
  frozen?: string[]
}

/** Orca's numbers. */
const RECENT_CAP = 6
const ROW_BUDGET = 10
const PROJECT_CAP = 5
const TYPED_CAP = 50
const STEP = 20
const LEAD_PREVIEW = 6
const TRAIL_FLOOR = 3
const DIGITS = 9
/** The actions listed before anything is typed. */
const FIRST_ACTIONS = new Set([
  'new-chat',
  'new-terminal',
  'add-project',
  'search-files',
  'settings'
])

type Hit = { item: Item; quality: number; ranges: [number, number][] }

/** The project an item belongs to (actions belong to none). */
const projectOf = (i: Item) => (i.kind === 'action' ? null : i.projectId)
/** Whether a chat's state keeps it in the recent list while it is on screen (Orca's rule). */
const keepsCurrent = (i: Item) =>
  i.kind === 'chat' && (i.pip === 'working' || i.pip === 'permission' || i.pip === 'done')

/** Newest focus first, then newest activity. */
function byRecency(recents: Record<string, number>) {
  return (a: Item, b: Item) =>
    (recents[b.key] ?? 0) - (recents[a.key] ?? 0) ||
    ('at' in b ? b.at : 0) - ('at' in a ? a.at : 0) ||
    a.title.localeCompare(b.title)
}

/** `items` in the frozen order; ones it does not know follow in their own order. */
function inFrozen(items: Item[], frozen: string[] | undefined): Item[] {
  if (!frozen) {
    return items
  }
  const at = new Map(frozen.map((k, n) => [k, n]))
  return items.toSorted((a, b) => (at.get(a.key) ?? Infinity) - (at.get(b.key) ?? Infinity))
}

/** The recent chats and terminals, in order, before the cap. */
export function recentOrder(items: Item[], o: Omit<LayoutOptions, 'query' | 'expand'>): Item[] {
  const tabs = items.filter(
    (i) =>
      (i.kind === 'chat' || i.kind === 'terminal') &&
      (!o.filter.length || o.filter.includes(i.projectId)) &&
      (i.key !== o.current || keepsCurrent(i))
  )
  return inFrozen(tabs.toSorted(byRecency(o.recents)), o.frozen)
}

/** A section's header, its first `cap` rows and a "N more" row for the rest. */
function section(
  label: Section,
  hits: Hit[],
  cap: number,
  header = true,
  id: string = label
): Row[] {
  if (!hits.length) {
    return []
  }
  const rows: Row[] = header ? [{ type: 'header', id: `h:${id}`, label }] : []
  for (const h of hits.slice(0, cap)) {
    rows.push({ type: 'item', id: h.item.key, item: h.item, ranges: h.ranges })
  }
  if (hits.length > cap) {
    rows.push({ type: 'more', id: `more:${id}`, section: label, count: hits.length - cap })
  }
  return rows
}

const plain = (item: Item): Hit => ({ item, quality: 0, ranges: [] })

/** The rows with nothing typed. */
function emptyLayout(items: Item[], o: LayoutOptions): Row[] {
  const recent = recentOrder(items, o)
  const rows = section('recent', recent.map(plain), RECENT_CAP + STEP * (o.expand.recent ?? 0))
  let digit = 0
  for (const r of rows) {
    if (r.type === 'item' && digit < DIGITS) {
      r.digit = ++digit
    }
  }
  const shown = Math.min(recent.length, RECENT_CAP)
  const cap = shown === 0 ? ROW_BUDGET : Math.min(PROJECT_CAP, Math.max(1, ROW_BUDGET - shown))
  const projects = items
    .filter(
      (i) =>
        i.kind === 'project' &&
        i.id !== o.activeProject &&
        (!o.filter.length || o.filter.includes(i.id))
    )
    .toSorted(byRecency(o.recents))
  return [
    ...rows,
    ...section('recentProjects', projects.map(plain), cap + STEP * (o.expand.recentProjects ?? 0)),
    ...section(
      'actions',
      items.filter((i) => i.kind === 'action' && FIRST_ACTIONS.has(i.id)).map(plain),
      FIRST_ACTIONS.size
    )
  ]
}

/** What an item offers to match. */
function doc(i: Item): Doc {
  switch (i.kind) {
    case 'chat':
      return { title: i.title, branch: i.branch, project: i.projectName, pr: i.pr }
    case 'terminal':
      return { title: i.title, project: i.projectName }
    case 'project':
      return { title: i.title, branch: i.branch }
    case 'action':
      return { title: i.title, keywords: i.keywords }
  }
}

/** Orca's match class: 0 = a whole field, then word, prefix, … */
const matchClass = (q: number) => (q === 0 ? 0 : Math.floor(q / 1000))

/** The rows for a typed query. */
function typedLayout(items: Item[], o: LayoutOptions): Row[] {
  const q = parseQuery(o.query)
  if (!q) {
    return []
  }
  const order = byRecency(o.recents)
  const hits = (keep: (i: Item) => boolean) =>
    items
      .filter(
        (i) =>
          keep(i) && (!o.filter.length || projectOf(i) === null || o.filter.includes(projectOf(i)!))
      )
      .flatMap((item) => {
        const m = matchDoc(q, doc(item))
        return m ? [{ item, ...m }] : []
      })
      .toSorted((a, b) => a.quality - b.quality || order(a.item, b.item))
  const chats = hits((i) => i.kind === 'chat' || i.kind === 'terminal')
  const projects = hits((i) => i.kind === 'project')
  const actions = hits((i) => i.kind === 'action')
  const bestOf = (h: Hit[]) => h[0]?.quality ?? Infinity
  // Projects (Orca's workspaces) win a tie, as in Orca.
  const chatsLead = bestOf(chats) < bestOf(projects)
  const [lead, trail] = chatsLead ? [chats, projects] : [projects, chats]
  const [leadName, trailName]: Section[] = chatsLead ? ['chats', 'projects'] : ['projects', 'chats']
  let entities: Row[]
  if (lead.length && trail.length) {
    const preview = LEAD_PREVIEW + STEP * (o.expand[leadName] ?? 0)
    const rest = lead.slice(preview)
    const trailRest = trail.slice(TRAIL_FLOOR)
    entities = [
      ...section(leadName, lead.slice(0, preview), preview),
      ...(rest.length
        ? [{ type: 'more', id: `more:${leadName}`, section: leadName, count: rest.length } as Row]
        : []),
      ...section(trailName, trail.slice(0, TRAIL_FLOOR), TRAIL_FLOOR),
      ...section(leadName, rest, TYPED_CAP, true, `${leadName}:2`),
      ...section(
        trailName,
        trailRest,
        TYPED_CAP + STEP * (o.expand[trailName] ?? 0),
        rest.length > 0,
        `${trailName}:2`
      )
    ]
  } else {
    const [name, list] = lead.length ? [leadName, lead] : [trailName, trail]
    entities = section(name, list, TYPED_CAP + STEP * (o.expand[name] ?? 0))
  }
  const best = Math.min(bestOf(chats), bestOf(projects))
  const actionRows = section('actions', actions, TYPED_CAP + STEP * (o.expand.actions ?? 0))
  // Actions lead only when no chat or project matched a whole word and they match better.
  const actionsLead = matchClass(best) > 1 && bestOf(actions) < best
  for (const r of [...entities, ...actionRows]) {
    if (r.type === 'item' && r.item.key === o.current) {
      r.current = true
    }
  }
  const create: Row = { type: 'create', id: 'create', query: o.query.trim() }
  return actionsLead ? [...actionRows, ...entities, create] : [...entities, ...actionRows, create]
}

/** The palette's rows for `items` under `o`. */
export function layout(items: Item[], o: LayoutOptions): Row[] {
  return o.query.trim() ? typedLayout(items, o) : emptyLayout(items, o)
}
