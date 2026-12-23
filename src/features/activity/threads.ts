/**
 * Activity's thread model (Phase 3 item 1): one thread per chat, with Orca's status, read and
 * to-do rules. Feeds the sidebar's Agents list and the Activity inbox.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { Session } from '../../lib/api'
import type { useApp } from '../../stores/app'
import { buildTranscript, type TimedEvent } from '../chat/transcript'
import { needsYou } from '../tasks/rows'

type State = ReturnType<typeof useApp.getState>

/** A chat's state as Activity shows it. Nexum's only kind of ask is a permission question. */
export type ThreadStatus = 'permission' | 'failed' | 'working' | 'done'

/** The mark worth showing beside a chat's name: what it does now, a failure, an unread reply. */
export function liveStatus(t: Pick<Thread, 'status' | 'unread'> | undefined): ThreadStatus | null {
  return !t || (t.status === 'done' && !t.unread) ? null : t.status
}

/** One chat in Activity. */
export type Thread = {
  id: string
  session: Session
  projectName: string
  status: ThreadStatus
  /** When it last changed (Unix ms). */
  at: number
  unread: boolean
  /** Waiting on you: can't be read, cleared or ticked until answered (Orca's "To do"). */
  todo: boolean
  /** The last reply (or the error), at most 320 characters; null when not loaded or none. */
  preview: string | null
  /** Finished, so it may be cleared from the list. */
  clearable: boolean
}

/** Orca's preview cap. */
const PREVIEW_MAX = 320
/** Orca's status rank: needs you first, then failed, working, done. */
const RANK: Record<ThreadStatus, number> = { permission: 0, failed: 3, working: 5, done: 9 }

/** The last reply's text or the last error, per events array (arrays are never changed in place). */
const previews = new WeakMap<TimedEvent[], string | null>()

/** The preview for a chat's loaded events. */
function previewOf(events: TimedEvent[] | undefined): string | null {
  if (!events) {
    return null
  }
  let text = previews.get(events)
  if (text === undefined) {
    const error = events.findLast((e) => e.event.type === 'error')?.event
    const item = buildTranscript(events).findLast((i) => i.kind === 'text')
    text = error?.type === 'error' ? error.message : item?.kind === 'text' ? item.text.trim() : null
    previews.set(events, text || null)
  }
  return text && text.length > PREVIEW_MAX ? `${text.slice(0, PREVIEW_MAX)}…` : text
}

/** Whether the last turn ended in an error (the CLI said so, or the process died mid-turn). */
export function failed(s: Session, events: TimedEvent[] | undefined): boolean {
  if (s.status === 'error') {
    return true
  }
  const end = events?.findLast((e) => e.event.type === 'turn_end' || e.event.type === 'error')
  return end?.event.type === 'error' || (end?.event.type === 'turn_end' && end.event.is_error)
}

/** The status, or null for a chat that never ran. */
export function statusOf(
  state: State,
  s: Session,
  events: TimedEvent[] | undefined
): ThreadStatus | null {
  const terminal = state.titles[`cli:${s.id}`]
  if (terminal === 'working' || terminal === 'permission') {
    return terminal
  }
  if (s.status === 'running') {
    return needsYou(state, s.id) ? 'permission' : 'working'
  }
  if (failed(s, events)) {
    return 'failed'
  }
  return s.lastActivityAt !== null || events?.length ? 'done' : null
}

/**
 * Every chat that has something to show: not archived, not cleared, not a side chat (unless
 * asked; Orca hides child agents the same way), and not one that never ran.
 */
export function activityThreads(state: State, opts: { sideChats?: boolean } = {}): Thread[] {
  const names = new Map(state.projects.map((p) => [p.id, p.name]))
  const threads: Thread[] = []
  for (const s of Object.values(state.sessions).flat()) {
    if (s.archivedAt !== null || (s.parentSessionId !== null && !opts.sideChats)) {
      continue
    }
    const events = state.events[s.id]
    const status = statusOf(state, s, events)
    if (!status) {
      continue
    }
    const at = Math.max(events?.at(-1)?.at ?? 0, s.lastActivityAt ?? 0, s.createdAt)
    // A live ask is never cleared; a cleared finished turn comes back when the chat moves on.
    if (status !== 'permission' && s.activityClearedAt !== null && at <= s.activityClearedAt) {
      continue
    }
    threads.push({
      id: s.id,
      session: s,
      projectName: names.get(s.projectId) ?? '',
      status,
      at,
      unread: s.unread,
      todo: status === 'permission',
      preview: status === 'done' || status === 'failed' ? previewOf(events) : null,
      clearable: status === 'done' || status === 'failed'
    })
  }
  return threads
}

/** The inbox's rows: asks and finished turns (running work stays in the sidebar). */
export function inboxEntries(threads: Thread[]): Thread[] {
  return threads.filter((t) => t.status !== 'working')
}

/** Orca's inbox order: unread and to-do rows first, newest first in each. */
export function sortInbox(threads: Thread[], group = (t: Thread) => t.unread || t.todo): Thread[] {
  return threads.toSorted((a, b) => Number(group(b)) - Number(group(a)) || b.at - a.at)
}

/** How the Agents list groups its rows. */
export type GroupBy = 'none' | 'status' | 'project' | 'agent'

/** One group of the Agents list; `key` is a status, project id or client (or "all"). */
export type AgentGroup = { key: string; threads: Thread[] }

/** The Agents list's groups: by Orca's status rank, else by name; newest first inside. */
export function agentGroups(threads: Thread[], by: GroupBy): AgentGroup[] {
  const newest = threads.toSorted((a, b) => b.at - a.at)
  if (by === 'none') {
    return [{ key: 'all', threads: newest }]
  }
  const keyOf = (t: Thread) =>
    by === 'status' ? t.status : by === 'project' ? t.session.projectId : t.session.client
  const groups = new Map<string, Thread[]>()
  for (const t of newest) {
    groups.set(keyOf(t), [...(groups.get(keyOf(t)) ?? []), t])
  }
  const order = (key: string, list: Thread[]) =>
    by === 'status'
      ? String(RANK[key as ThreadStatus]).padStart(2, '0')
      : by === 'project'
        ? list[0].projectName
        : key
  return [...groups]
    .map(([key, list]) => ({ key, threads: list, sort: order(key, list) }))
    .toSorted((a, b) => a.sort.localeCompare(b.sort))
    .map(({ key, threads: list }) => ({ key, threads: list }))
}

/** The bells' state: how many need you, how many work, and whether the dot shows. */
export function attention(threads: Thread[]): { needs: number; working: number; dot: boolean } {
  const needs = threads.filter((t) => t.todo).length
  return {
    needs,
    working: threads.filter((t) => t.status === 'working').length,
    dot: needs > 0 || threads.some((t) => t.clearable && t.unread)
  }
}
