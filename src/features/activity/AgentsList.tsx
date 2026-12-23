/**
 * The sidebar's Agents list (Phase 3 item 1, Orca's legacy Agents view): the bell that swaps the
 * sidebar body (ActivityHeader.tsx), the options menu, and the threads grouped by status with multi-select and a
 * right-click menu.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useMemo, useRef, useState, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Bell, ChevronDown } from 'lucide-react'
import { ClientBadge } from '../../components/ClientBadge'
import { Input } from '../../components/ui/input'
import { cn } from '../../lib/cn'
import { isMac } from '../../lib/platform'
import { markThreads, openThread } from './actions'
import { AgentMenu } from './AgentMenu'
import { StatusGlyph } from '../../components/StatusGlyph'
import { ShortTime, useThreads } from './parts'
import { setActivityPrefs, useActivityPrefs } from './prefs'
import { agentGroups, type Thread } from './threads'

/** Whether a thread matches the filter text (title, project, branch, preview, status). */
function matches(t: Thread, query: string, statusLabel: string): boolean {
  const q = query.trim().toLowerCase().slice(0, 2048)
  return (
    !q ||
    [t.session.title, t.projectName, t.session.branch ?? '', t.preview ?? '', statusLabel].some(
      (s) => s.toLowerCase().includes(q)
    )
  )
}

/** One agent row: glyph, title (bold while unread), time, preview, agent · project · branch, bell. */
function ThreadRow({
  thread,
  compact,
  selected,
  onClick,
  onContext
}: {
  thread: Thread
  compact: boolean
  selected: boolean
  onClick: (e: MouseEvent) => void
  onContext: () => void
}) {
  const { t } = useTranslation()
  const line =
    thread.preview ?? (thread.status === 'done' ? null : t(`activity.status.${thread.status}`))
  const place = [thread.projectName, thread.session.branch].filter(Boolean).join(' · ')
  return (
    <div
      role="listitem"
      data-selected={selected || undefined}
      onClick={onClick}
      onContextMenu={onContext}
      className={cn(
        'group relative flex w-full cursor-pointer gap-1.5 rounded-lg border border-transparent px-1.5 py-1.5 text-left select-none hover:bg-accent/40',
        selected && 'border-border bg-accent/70'
      )}
    >
      <span className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center">
        <StatusGlyph status={thread.status} unread={thread.unread} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 gap-1.5">
          <span
            className={cn(
              'block min-w-0 flex-1 text-[13px] leading-5 text-foreground',
              compact ? 'truncate' : 'line-clamp-2 break-words',
              thread.unread ? 'font-semibold' : 'font-medium'
            )}
          >
            {thread.session.title}
          </span>
          <ShortTime at={thread.at} />
        </div>
        {line && (
          <div
            className={cn(
              'min-w-0 text-[13px] leading-5 break-words',
              compact ? 'line-clamp-2' : 'line-clamp-3',
              thread.preview
                ? 'text-foreground/80'
                : thread.todo
                  ? 'text-orange-700 dark:text-orange-300'
                  : 'text-foreground/80'
            )}
          >
            {line}
          </div>
        )}
        <div className="flex min-w-0 items-center gap-2 pt-0.5 text-[11px] text-muted-foreground">
          <ClientBadge client={thread.session.client} size={13} />
          <span className="min-w-0 flex-1 truncate">{place}</span>
          {thread.unread ? (
            <button
              type="button"
              aria-label={t('activity.markThreadRead')}
              title={t('activity.markThreadRead')}
              onClick={(e) => {
                e.stopPropagation()
                markThreads([thread], false)
              }}
              className="grid size-4 place-items-center rounded hover:bg-accent/80"
            >
              <Bell className="size-3 fill-current text-[#f59e0b] drop-shadow-sm" />
            </button>
          ) : (
            !thread.todo && (
              <button
                type="button"
                aria-label={t('activity.markThreadUnread')}
                title={t('activity.markThreadUnread')}
                onClick={(e) => {
                  e.stopPropagation()
                  markThreads([thread], true)
                }}
                className="grid size-4 place-items-center rounded opacity-0 group-hover:opacity-100 hover:bg-accent/80"
              >
                <Bell className="size-2.75" />
              </button>
            )
          )}
        </div>
      </div>
    </div>
  )
}

/** The Agents list that replaces the project list while the sidebar bell is on. */
export function AgentsList() {
  const { t } = useTranslation()
  const p = useActivityPrefs()
  const all = useThreads(p.sideChats)
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const anchor = useRef<string | null>(null)
  const search = useRef<HTMLInputElement>(null)

  const shown = all.filter(
    (x) =>
      (!p.unreadOnly || x.unread || x.todo) && matches(x, query, t(`activity.status.${x.status}`))
  )
  const groups = agentGroups(shown, p.groupBy)
  const order = useMemo(
    () => groups.flatMap((g) => (collapsed.has(g.key) ? [] : g.threads)),
    [groups, collapsed]
  )
  const groupLabel = (key: string, list: Thread[]) =>
    p.groupBy === 'status'
      ? t(`activity.status.${key}`)
      : p.groupBy === 'project'
        ? list[0].projectName
        : key

  /** Plain click opens; Cmd/Ctrl toggles and Shift selects a range, never navigating. */
  const click = (thread: Thread, e: MouseEvent) => {
    const toggle = isMac ? e.metaKey : e.ctrlKey
    if (e.shiftKey && anchor.current) {
      const ids = order.map((x) => x.id)
      const [a, b] = [ids.indexOf(anchor.current), ids.indexOf(thread.id)].toSorted((x, y) => x - y)
      setSelected(new Set(ids.slice(a, b + 1)))
      return
    }
    if (toggle) {
      const next = new Set(selected)
      if (next.has(thread.id)) {
        next.delete(thread.id)
      } else {
        next.add(thread.id)
      }
      anchor.current = thread.id
      setSelected(next)
      return
    }
    setSelected(new Set())
    anchor.current = thread.id
    openThread(thread)
  }
  /** A right-click outside a 2+ selection starts over from that row. */
  const contextFor = (thread: Thread) => {
    if (!(selected.size > 1 && selected.has(thread.id))) {
      setSelected(new Set())
    }
  }
  const targetsFor = (thread: Thread) =>
    selected.size > 1 && selected.has(thread.id)
      ? order.filter((x) => selected.has(x.id))
      : [thread]

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {p.showSearch && (
        <div className="shrink-0 border-b border-border px-2 py-1.5">
          <Input
            ref={search}
            autoFocus
            value={query}
            placeholder={t('activity.filter')}
            aria-label={t('activity.search')}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setQuery('')
                setActivityPrefs({ showSearch: false })
              }
            }}
            className="h-7 w-full text-[11px] shadow-none focus-visible:ring-0"
          />
        </div>
      )}
      <div
        role="list"
        aria-label={t('activity.agents')}
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-1.5 pt-px pb-1.5"
      >
        {shown.length === 0 && (
          <p className="px-3 py-8 text-center text-xs text-muted-foreground">
            {t('activity.noMatch')}
          </p>
        )}
        {groups.map((g) => (
          <div key={g.key}>
            {p.groupBy !== 'none' && (
              <div
                role="button"
                tabIndex={0}
                aria-expanded={!collapsed.has(g.key)}
                onClick={() => {
                  const next = new Set(collapsed)
                  if (next.has(g.key)) {
                    next.delete(g.key)
                  } else {
                    next.add(g.key)
                  }
                  setCollapsed(next)
                }}
                className="group sticky -top-px z-20 flex h-7 cursor-pointer items-center gap-1.5 rounded-md bg-panel px-1.5 py-1 text-muted-foreground select-none hover:text-foreground"
              >
                {p.groupBy === 'status' && (
                  <span className="inline-flex size-4 items-center justify-center">
                    <StatusGlyph status={g.key as Thread['status']} unread={false} size="sm" />
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate text-[11px] font-semibold tracking-[0.05em] text-foreground/80 uppercase group-hover:text-foreground">
                  {groupLabel(g.key, g.threads)}
                </span>
                <span className="rounded-full border border-border/80 bg-muted/80 px-1.5 py-0.5 text-[10px] leading-none font-semibold text-foreground/80 tabular-nums shadow-xs">
                  {g.threads.length}
                </span>
                <ChevronDown
                  className={cn(
                    'size-3 shrink-0 transition-transform duration-150',
                    collapsed.has(g.key) && '-rotate-90'
                  )}
                />
              </div>
            )}
            {!collapsed.has(g.key) &&
              g.threads.map((x) => (
                <AgentMenu key={x.id} targets={targetsFor(x)}>
                  <ThreadRow
                    thread={x}
                    compact={p.compact}
                    selected={selected.has(x.id)}
                    onClick={(e) => click(x, e)}
                    onContext={() => contextFor(x)}
                  />
                </AgentMenu>
              ))}
          </div>
        ))}
      </div>
    </div>
  )
}
