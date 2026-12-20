/**
 * The Activity inbox's toolbar (Orca's `ActivityInboxToolbar`): the Select checkbox and its menu,
 * then Unreads, the status filter and search; while rows are ticked, the bulk bar instead.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useTranslation } from 'react-i18next'
import { Check, ChevronDown, ListFilter, MessageSquareDot, Search, X } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { Checkbox } from '../../components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { Input } from '../../components/ui/input'
import { cn } from '../../lib/cn'
import { clearThreads, markThreads } from './actions'
import { setActivityPrefs, useActivityPrefs, type InboxStatus } from './prefs'
import type { Thread } from './threads'

const STATUSES: InboxStatus[] = ['all', 'needs', 'done', 'failed']

/** The toolbar. `pickable` are the rows that may be ticked (never a to-do). */
export function InboxToolbar({
  pickable,
  ticked,
  setTicked,
  searching,
  setSearching,
  query,
  setQuery
}: {
  pickable: Thread[]
  ticked: Thread[]
  setTicked: (ids: Set<string>) => void
  searching: boolean
  setSearching: (on: boolean) => void
  query: string
  setQuery: (q: string) => void
}) {
  const { t } = useTranslation()
  const { inboxUnreads, inboxStatus } = useActivityPrefs()
  const all = ticked.length > 0 && ticked.length === pickable.length
  const pick = (list: Thread[]) => setTicked(new Set(list.map((x) => x.id)))
  const read = pickable.filter((x) => !x.unread)
  const unread = pickable.filter((x) => x.unread)
  const statusName = t(`activity.statusFilter.${inboxStatus}`)
  const done = () => setTicked(new Set())
  return (
    <div className="shrink-0 px-2 pt-0.5 pb-1.5">
      <div className="flex h-6 min-w-0 items-center gap-1">
        <div className="flex h-6">
          <span className="inline-flex h-full items-center rounded-l-md border border-border bg-background px-1.5 shadow-xs dark:border-input dark:bg-input/30">
            <Checkbox
              aria-label={t('activity.selectRows')}
              disabled={pickable.length === 0}
              checked={all ? true : ticked.length ? 'indeterminate' : false}
              onCheckedChange={() => (all ? done() : pick(pickable))}
            />
          </span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="icon-xs"
                aria-label={t('activity.selectBy')}
                className="h-6 w-5 rounded-l-none border-l-0"
              >
                <ChevronDown className="size-3" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-40">
              {(
                [
                  ['all', pickable],
                  ['none', []],
                  ['read', read],
                  ['unread', unread]
                ] as const
              ).map(([key, list], i) => (
                <div key={key}>
                  {i === 2 && <DropdownMenuSeparator />}
                  <DropdownMenuItem
                    disabled={key === 'none' && ticked.length === 0}
                    onSelect={() => pick([...list])}
                  >
                    {t(`activity.${key}`)}
                    {key !== 'none' && (
                      <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                        {list.length}
                      </span>
                    )}
                  </DropdownMenuItem>
                </div>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {ticked.length > 0 ? (
          <>
            <span className="min-w-0 flex-1 truncate text-xs font-medium">
              {t('activity.selected', { n: ticked.length })}
            </span>
            <Button
              variant="outline"
              size="icon-xs"
              aria-label={t('activity.markAsRead')}
              title={t('activity.markAsRead')}
              disabled={!ticked.some((x) => x.unread)}
              onClick={() => {
                markThreads(ticked, false)
                done()
              }}
            >
              <Check className="size-3" />
            </Button>
            <Button
              variant="outline"
              size="icon-xs"
              aria-label={t('activity.markAsUnread')}
              title={t('activity.markAsUnread')}
              disabled={!ticked.some((x) => !x.unread)}
              onClick={() => {
                markThreads(ticked, true)
                done()
              }}
            >
              <MessageSquareDot className="size-3" />
            </Button>
            <Button
              variant="outline"
              size="xs"
              disabled={!ticked.some((x) => x.clearable)}
              onClick={() => {
                clearThreads(ticked)
                done()
              }}
            >
              <X className="size-3" />
              {t('activity.clear')}
            </Button>
          </>
        ) : (
          <>
            <Button
              variant={inboxUnreads ? 'secondary' : 'outline'}
              size="xs"
              aria-pressed={inboxUnreads}
              onClick={() => setActivityPrefs({ inboxUnreads: !inboxUnreads })}
            >
              <MessageSquareDot className="size-3" />
              {t('activity.unreads')}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  size="xs"
                  variant={inboxStatus === 'all' ? 'outline' : 'default'}
                  aria-label={
                    inboxStatus === 'all'
                      ? t('activity.filterStatus')
                      : t('activity.filterActive', { status: statusName })
                  }
                >
                  <ListFilter className="size-3" />
                  {inboxStatus !== 'all' && <span className="min-w-0 truncate">{statusName}</span>}
                  <ChevronDown className="size-3" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-40">
                {STATUSES.map((s) => (
                  <DropdownMenuItem key={s} onSelect={() => setActivityPrefs({ inboxStatus: s })}>
                    {t(`activity.statusFilter.${s}`)}
                    {s === inboxStatus && <Check className="ml-auto size-3.5" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              variant={searching ? 'secondary' : 'ghost-muted'}
              size="icon-xs"
              className="ml-auto"
              aria-label={t('activity.searchActivity')}
              title={t('activity.searchActivity')}
              aria-pressed={searching}
              onClick={() => setSearching(!searching)}
            >
              <Search className="size-3.5" />
            </Button>
          </>
        )}
      </div>
      {searching && (
        <div className={cn('relative mt-1.5')}>
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3 -translate-y-1/2 text-muted-foreground" />
          <Input
            autoFocus
            value={query}
            placeholder={t('activity.filterActivity')}
            aria-label={t('activity.searchActivity')}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                setQuery('')
                setSearching(false)
              }
            }}
            className="h-7 pr-7 pl-6.5 text-xs"
          />
          {query && (
            <button
              type="button"
              aria-label={t('activity.clearSearch')}
              onClick={() => setQuery('')}
              className="absolute top-1/2 right-1.5 grid size-4 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
      )}
    </div>
  )
}
