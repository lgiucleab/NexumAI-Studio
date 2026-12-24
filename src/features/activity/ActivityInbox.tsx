/**
 * The Activity rail page (Phase 3 item 1, Orca's Activity Center inbox): asks and finished turns,
 * unread and to-do rows first, newest first; read rows stay until cleared. Keyboard: J/K or the
 * arrows, Enter, U, E or Backspace, X (Shift+X range), Esc, Shift+Esc = Mark all read.
 * Its Running tab lists the background work of every project (Phase 4 §6.7.2).
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { VirtualizedList } from '../../components/ui/virtualized-list'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, CheckCheck, MessageSquareDot, X } from 'lucide-react'
import { ClientBadge } from '../../components/ClientBadge'
import { Button } from '../../components/ui/button'
import { Checkbox } from '../../components/ui/checkbox'
import { cn } from '../../lib/cn'
import {
  FilterPills,
  RailPage,
  RailPageHeader,
  RailPageToolbar,
  useEscToWorkspaces
} from '../rail/RailPage'
import { TasksTab } from '../tasks/TasksTab'
import { ActivityOptions } from './ActivityHeader'
import { clearThreads, markThreads, openThread } from './actions'
import { StatusGlyph } from '../../components/StatusGlyph'
import { ShortTime, useThreads } from './parts'
import { setActivityPrefs, useActivityPrefs, type InboxStatus } from './prefs'
import { InboxToolbar } from './InboxToolbar'
import { inboxEntries, sortInbox, type Thread } from './threads'

/** Whether a row passes the status filter (Orca's semantics). */
function statusMatch(t: Thread, f: InboxStatus): boolean {
  return f === 'all' || (f === 'needs' ? t.todo : t.status === f)
}

/** Whether a row matches the search text. */
function searchMatch(t: Thread, q: string): boolean {
  const s = q.trim().toLowerCase()
  return (
    !s ||
    [t.session.title, t.preview ?? '', t.projectName, t.session.branch ?? ''].some((v) =>
      v.toLowerCase().includes(s)
    )
  )
}

/** One inbox row: agent, title (bold while unread), To do, time, preview, state · place. */
function InboxRow({
  thread,
  current,
  ticked,
  picking,
  onOpen,
  onTick
}: {
  thread: Thread
  current: boolean
  ticked: boolean
  picking: boolean
  onOpen: () => void
  onTick: (range: boolean) => void
}) {
  const { t } = useTranslation()
  const bold = thread.unread || thread.todo
  const line = thread.preview ?? (thread.todo ? t('activity.status.permission') : null)
  const place = thread.projectName
  return (
    <div
      role="listitem"
      data-activity-inbox-key={thread.id}
      className="group/inbox-row relative pb-0.5"
    >
      <button
        type="button"
        data-row
        onClick={onOpen}
        className={cn(
          'relative flex w-full flex-col gap-1 rounded-lg border border-transparent px-1.5 py-1.5 text-left outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring/50',
          current && 'bg-accent/70'
        )}
      >
        <span className="flex min-w-0 items-start gap-1.5">
          <span
            className={cn('mt-0.5 inline-flex size-4 shrink-0', (ticked || picking) && 'invisible')}
          >
            <ClientBadge client={thread.session.client} size={14} />
          </span>
          <span
            data-title
            className={cn(
              'block min-w-0 flex-1 truncate text-[13px] leading-5 text-foreground',
              bold ? 'font-semibold' : 'font-medium'
            )}
          >
            {thread.session.title}
          </span>
          <span className="sr-only">{bold ? t('activity.unread') : t('activity.read')}</span>
          {thread.todo && (
            <span className="mt-0.5 shrink-0 rounded-sm border border-border px-1 text-[11px] leading-4 font-medium text-muted-foreground">
              {t('activity.todo')}
            </span>
          )}
          <ShortTime at={thread.at} />
        </span>
        {line && (
          <span className="line-clamp-2 min-w-0 pl-5.5 text-[13px] leading-5 break-words text-foreground/80">
            {line}
          </span>
        )}
        <span className="flex min-w-0 items-center gap-1.5 pt-0.5 pl-5.5 text-[11px] text-muted-foreground">
          <StatusGlyph status={thread.status} unread={thread.unread} size="sm" />
          <span className="min-w-0 truncate">
            {t('activity.rowMeta', { status: t(`activity.status.${thread.status}`), place })}
          </span>
        </span>
      </button>
      {!thread.todo && (
        <span
          className={cn(
            'absolute top-2 left-1.5 size-4',
            !(ticked || picking) && 'hidden group-hover/inbox-row:block'
          )}
        >
          <Checkbox
            aria-label={thread.session.title}
            checked={ticked}
            onClick={(e) => {
              e.preventDefault()
              onTick(e.shiftKey)
            }}
          />
        </span>
      )}
      {!thread.todo && !picking && (
        <span className="absolute top-1 right-1.5 hidden items-center gap-0.5 rounded-lg border border-border bg-overlay p-px shadow-sm group-focus-within/inbox-row:flex group-hover/inbox-row:flex">
          <Button
            variant="ghost"
            size="icon-xs"
            className="size-5"
            aria-label={thread.unread ? t('activity.markAsRead') : t('activity.markAsUnread')}
            title={thread.unread ? t('activity.markAsRead') : t('activity.markAsUnread')}
            onClick={() => markThreads([thread], !thread.unread)}
          >
            {thread.unread ? <Check className="size-3" /> : <MessageSquareDot className="size-3" />}
          </Button>
          {thread.clearable && (
            <Button
              variant="ghost"
              size="icon-xs"
              className="size-5"
              aria-label={t('activity.clear')}
              title={t('activity.clear')}
              onClick={() => clearThreads([thread])}
            >
              <X className="size-3" />
            </Button>
          )}
        </span>
      )}
    </div>
  )
}

/** A thread's row key in the inbox. */
const threadKey = (x: Thread) => x.id

/** The Activity page. */
export function ActivityInbox() {
  const { t } = useTranslation()
  useEscToWorkspaces()
  const { inboxUnreads, inboxStatus } = useActivityPrefs()
  const all = useThreads()
  const threads = useMemo(() => inboxEntries(all), [all])
  // The inbox, or the background work that was the Tasks page before issues took that name.
  const [view, setView] = useState<'inbox' | 'running'>('inbox')
  const [opened, setOpened] = useState<string | null>(null)
  const [ticks, setTicks] = useState<Set<string>>(() => new Set())
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  // Orca keeps a row in the group it first had this visit: reading it never moves it.
  const groups = useRef(new Map<string, { at: number; first: boolean }>())
  const anchor = useRef<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  // The row J/K moved to: kept mounted by the windowed list, then focused.
  const [focusKey, setFocusKey] = useState<string | undefined>()
  useEffect(() => {
    if (focusKey) {
      list.current
        ?.querySelector<HTMLElement>(
          `[data-activity-inbox-key="${CSS.escape(focusKey)}"] button[data-row]`
        )
        ?.focus()
    }
  }, [focusKey])

  const firstGroup = (x: Thread) => {
    const seen = groups.current.get(x.id)
    if (seen && seen.at === x.at) {
      return seen.first
    }
    const first = x.unread || x.todo
    groups.current.set(x.id, { at: x.at, first })
    return first
  }
  // The windowed list needs the same rows between renders.
  const shown = useMemo(
    () =>
      sortInbox(
        threads.filter(
          (x) =>
            (!inboxUnreads || x.unread || x.todo || x.id === opened) &&
            statusMatch(x, inboxStatus) &&
            searchMatch(x, query)
        ),
        firstGroup
      ),
    // firstGroup reads a ref that only ever records first sightings.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [threads, inboxUnreads, inboxStatus, query, opened]
  )
  const pickable = shown.filter((x) => !x.todo)
  const ticked = pickable.filter((x) => ticks.has(x.id))

  const open = (x: Thread) => {
    setOpened(x.id)
    openThread(x)
  }
  const tick = (x: Thread, range: boolean) => {
    const next = new Set(ticks)
    if (range && anchor.current) {
      const ids = pickable.map((p) => p.id)
      const [a, b] = [ids.indexOf(anchor.current), ids.indexOf(x.id)].toSorted((p, q) => p - q)
      for (const id of ids.slice(Math.max(a, 0), b + 1)) {
        next.add(id)
      }
    } else if (next.has(x.id)) {
      next.delete(x.id)
    } else {
      next.add(x.id)
    }
    anchor.current = x.id
    setTicks(next)
  }
  /** Orca's inbox keys, only while focus is on a row (not in a field, no Cmd/Ctrl/Alt). */
  const onKey = (e: KeyboardEvent) => {
    const row = (e.target as Element).closest('[data-activity-inbox-key]')
    if (!row || e.metaKey || e.ctrlKey || e.altKey) {
      return
    }
    // By position in `shown`, not in the DOM: a windowed list mounts only part of it.
    const i = shown.findIndex((s) => s.id === row.getAttribute('data-activity-inbox-key'))
    const x = shown[i]
    const focus = (j: number) => {
      const next = shown[Math.min(Math.max(j, 0), shown.length - 1)]
      if (next) {
        setFocusKey(next.id)
      }
    }
    const key = e.key.toLowerCase()
    if (key === 'j' || e.key === 'ArrowDown') {
      focus(i + 1)
    } else if (key === 'k' || e.key === 'ArrowUp') {
      focus(i - 1)
    } else if (key === 'u' && x && !x.todo) {
      markThreads([x], !x.unread)
    } else if ((key === 'e' || e.key === 'Backspace') && x?.clearable) {
      clearThreads([x])
      focus(i + 1)
    } else if (key === 'x' && x && !x.todo) {
      tick(x, e.shiftKey)
    } else if (e.key === 'Escape' && e.shiftKey) {
      markThreads(threads, false)
    } else if (e.key === 'Escape' && ticks.size) {
      setTicks(new Set())
    } else {
      return
    }
    e.preventDefault()
    e.stopPropagation()
  }

  const filtered = inboxStatus !== 'all' || !!query.trim()
  return (
    <RailPage
      scrollRef={setScroller}
      label={t('activity.title')}
      header={
        <RailPageHeader
          title={t('activity.title')}
          count={view === 'inbox' ? shown.length : null}
          actions={
            <>
              <Button
                variant="ghost-muted"
                size="icon-xs"
                aria-label={t('activity.markAllRead')}
                title={t('activity.markAllRead')}
                disabled={!threads.some((x) => x.unread && !x.todo)}
                onClick={() => markThreads(threads, false)}
              >
                <CheckCheck className="size-3.5" strokeWidth={2.25} />
              </Button>
              <ActivityOptions threads={threads} inbox />
            </>
          }
        />
      }
      toolbar={
        <RailPageToolbar>
          <FilterPills
            label={t('rail.filters.label')}
            value={view}
            onChange={setView}
            options={[
              { value: 'inbox', label: t('activity.inbox') },
              { value: 'running', label: t('rail.filters.running') }
            ]}
          />
        </RailPageToolbar>
      }
    >
      {view === 'running' && <TasksTab page />}
      <div
        className={cn(
          'mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col pt-2',
          view === 'running' && 'hidden'
        )}
      >
        {(threads.length > 0 || filtered) && (
          <InboxToolbar
            pickable={pickable}
            ticked={ticked}
            setTicked={setTicks}
            searching={searching}
            setSearching={setSearching}
            query={query}
            setQuery={setQuery}
          />
        )}
        <div
          ref={list}
          role="list"
          aria-label={t('activity.title')}
          onKeyDown={onKey}
          className="flex flex-col px-1.5 pb-2 outline-none"
        >
          {/* Orca's activity-thread-list-pane: windowed, overscan past 50 rows. */}
          <VirtualizedList
            rows={shown}
            getRowKey={threadKey}
            scrollElement={scroller}
            estimateRowHeightPx={56}
            activeRowKey={focusKey}
            revealActiveRowOnKeyChangeOnly
            renderRow={(x) => (
              <InboxRow
                key={x.id}
                thread={x}
                current={x.id === opened}
                ticked={ticks.has(x.id)}
                picking={ticked.length > 0}
                onOpen={() => open(x)}
                onTick={(range) => tick(x, range)}
              />
            )}
          />
        </div>
        {shown.length === 0 && (
          <div className="flex flex-col items-center gap-1.5 px-6 py-10 text-center">
            <CheckCheck className="size-5 text-muted-foreground" />
            <div className="text-[13px] font-medium">
              {filtered ? t('activity.noMatchingActivity') : t('activity.caughtUp')}
            </div>
            {filtered ? (
              <Button
                variant="link"
                size="xs"
                onClick={() => {
                  setQuery('')
                  setActivityPrefs({ inboxStatus: 'all' })
                }}
              >
                {t('activity.clearFilters')}
              </Button>
            ) : inboxUnreads && threads.length > 0 ? (
              <Button
                variant="link"
                size="xs"
                onClick={() => setActivityPrefs({ inboxUnreads: false })}
              >
                {t('activity.showRead')}
              </Button>
            ) : (
              <div className="max-w-sm text-xs leading-relaxed text-muted-foreground">
                {t('activity.caughtUpDetail')}
              </div>
            )}
          </div>
        )}
      </div>
    </RailPage>
  )
}
