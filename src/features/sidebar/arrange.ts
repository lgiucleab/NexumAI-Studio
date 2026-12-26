/**
 * How a project's chats are laid out in the sidebar: pinned chats first,
 * nested chats under their parent, chats in sections grouped under the
 * section's heading, old idle chats folded into "Settled", and archived chats
 * in their own fold, as snoozed ones are. A search shows every match flat. `latest` is the other
 * view: one list of every project's chats, the newest first.
 */
import type { Session, SidebarSection } from '../../lib/api'

/** A chat row, how deep it is nested, and how many chats are nested under it (at any depth). */
export type Entry = { session: Session; depth: number; kids: number }

/** A project's rows, ready to render. */
export type Arranged = {
  rows: Entry[]
  settled: Entry[]
  groups: { section: SidebarSection; rows: Entry[] }[]
  snoozed: Entry[]
  archived: Entry[]
}

/** Chats without nesting. */
const flat = (list: Session[]): Entry[] => list.map((session) => ({ session, depth: 0, kids: 0 }))

/** Pinned chats first; otherwise the order given. */
const pinnedFirst = (list: Session[]) =>
  [...list].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned))

/**
 * Lays out `list` (the chats to show, already without side chats and team
 * agents). `folds` says whether a top-level chat belongs in "Settled".
 */
export function arrange(
  list: Session[],
  sections: SidebarSection[],
  searching: boolean,
  folds: (s: Session) => boolean,
  /** Parents whose child chats are hidden. */
  folded: string[] = [],
  /** Whether a chat is put away for now. */
  snoozed: (s: Session) => boolean = () => false
): Arranged {
  if (searching) {
    return {
      rows: flat(list),
      settled: [],
      groups: [],
      snoozed: [],
      archived: []
    }
  }
  const live = list.filter((s) => !s.archivedAt && !snoozed(s))
  const ids = new Set(live.map((s) => s.id))
  const kids = new Map<string, Session[]>()
  for (const s of live) {
    if (s.nestParentId && ids.has(s.nestParentId)) {
      kids.set(s.nestParentId, [...(kids.get(s.nestParentId) ?? []), s])
    }
  }
  // A synced loop (each device nested one half) must not recurse forever or show twice.
  const seen = new Set<string>()
  const tree = (s: Session, depth: number): Entry[] => {
    if (seen.has(s.id)) {
      return []
    }
    seen.add(s.id)
    const under = pinnedFirst(kids.get(s.id) ?? []).flatMap((c) => tree(c, depth + 1))
    const inside = under.reduce((n, e) => n + (e.depth === depth + 1 ? 1 + e.kids : 0), 0)
    return [{ session: s, depth, kids: inside }, ...(folded.includes(s.id) ? [] : under)]
  }
  const byId = new Map(live.map((s) => [s.id, s]))
  /** Whether following parents from `s` comes back to it (a loop has no top otherwise). */
  const inLoop = (s: Session) => {
    let p = s.nestParentId
    for (let n = 0; p && n < live.length; n++, p = byId.get(p)?.nestParentId ?? null) {
      if (p === s.id) {
        return true
      }
    }
    return false
  }
  const roots = pinnedFirst(
    live.filter((s) => !s.nestParentId || !ids.has(s.nestParentId) || inLoop(s))
  )
  const known = new Set(sections.map((x) => x.id))
  const loose = roots.filter((s) => !s.sectionId || !known.has(s.sectionId))
  // Pinned and unread chats never fold.
  const fold = (s: Session) => !s.pinned && !s.unread && folds(s)
  return {
    rows: loose.filter((s) => !fold(s)).flatMap((s) => tree(s, 0)),
    settled: loose.filter(fold).flatMap((s) => tree(s, 0)),
    groups: sections.map((section) => ({
      section,
      rows: roots.filter((s) => s.sectionId === section.id).flatMap((s) => tree(s, 0))
    })),
    snoozed: flat(list.filter((s) => !s.archivedAt && snoozed(s))),
    archived: flat(list.filter((s) => s.archivedAt))
  }
}

/** The chats of every project in one list, ready to render. */
export type Latest = Pick<Arranged, 'rows' | 'settled' | 'snoozed'> & { working: Entry[] }

/**
 * Lays out `list` by last activity: what waits for an answer, then pinned chats, then the rest.
 * Working, snoozed and old idle chats have their own folds. Archived ones are left to a search
 * and the view by project.
 */
export function latest(
  list: Session[],
  is: Record<'asks' | 'works' | 'folds' | 'snoozed', (s: Session) => boolean>
): Latest {
  const at = (s: Session) => s.lastActivityAt ?? s.createdAt
  const out: Record<keyof Latest | 'asking', Session[]> = {
    asking: [],
    rows: [],
    working: [],
    settled: [],
    snoozed: []
  }
  for (const s of list.filter((x) => !x.archivedAt).sort((a, b) => at(b) - at(a))) {
    const place = is.snoozed(s)
      ? 'snoozed'
      : is.asks(s)
        ? 'asking'
        : is.works(s)
          ? 'working'
          : !s.pinned && !s.unread && is.folds(s)
            ? 'settled'
            : 'rows'
    out[place].push(s)
  }
  return {
    rows: flat([...out.asking, ...pinnedFirst(out.rows)]),
    working: flat(out.working),
    settled: flat(out.settled),
    snoozed: flat(out.snoozed)
  }
}

/**
 * `next` with its rows where `before` had them, so none moves under the pointer. One that is put
 * away goes at once; one that is new comes last.
 */
export function hold(before: Latest, next: Latest): Latest {
  const now = new Map([...next.rows, ...next.working].map((e) => [e.session.id, e]))
  const take = (list: Entry[]) =>
    list.flatMap(({ session: { id } }) => {
      const e = now.get(id)
      now.delete(id)
      return e ? [e] : []
    })
  const rows = take(before.rows)
  const working = take(before.working)
  return {
    ...next,
    rows: [...rows, ...next.rows.filter((e) => now.has(e.session.id))],
    working: [...working, ...next.working.filter((e) => now.has(e.session.id))]
  }
}
