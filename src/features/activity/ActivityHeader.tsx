/**
 * Activity's header controls (Phase 3 item 1): the sidebar bell that swaps projects and agents,
 * and Orca's "Activity options" menu both views share.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useTranslation } from 'react-i18next'
import { Bell, CheckCheck, SlidersHorizontal, Trash2 } from 'lucide-react'
import { Button } from '../../components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { clearCompleted, markThreads } from './actions'
import { useThreads } from './parts'
import { setActivityPrefs, useActivityPrefs } from './prefs'
import { attention, type GroupBy, type Thread } from './threads'

/** The sidebar header's bell: a dot while something needs you; swaps projects and agents. */
export function ActivityBell() {
  const { t } = useTranslation()
  const on = useActivityPrefs((s) => s.body === 'agents')
  const { needs, working, dot } = attention(useThreads())
  const summary =
    needs > 0
      ? t('activity.needsYou', { n: needs })
      : working > 0
        ? t('activity.workingCount', { n: working })
        : null
  const label = on ? t('activity.hideActivity') : t('activity.viewActivity')
  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>
        <Button
          variant={on ? 'muted-field-icon' : 'ghost-muted'}
          size="icon-xs"
          aria-label={label}
          aria-pressed={on}
          className="relative"
          onClick={() => setActivityPrefs({ body: on ? 'projects' : 'agents' })}
        >
          <Bell className="size-3.5" />
          {(dot || working > 0) && (
            <span
              data-activity-dot
              className="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-[hsl(215_40%_62%)] ring-2 ring-panel"
            />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        <div>{label}</div>
        {summary && <div className="text-muted-foreground">{summary}</div>}
      </TooltipContent>
    </Tooltip>
  )
}

/** The options menu Activity's two views share (Orca's "Activity options"). */
export function ActivityOptions({
  threads,
  inbox = false
}: {
  threads: Thread[]
  inbox?: boolean
}) {
  const { t } = useTranslation()
  const p = useActivityPrefs()
  const active = Number(p.unreadOnly) + Number(p.sideChats)
  const label = active ? t('activity.optionsActive', { count: active }) : t('activity.options')
  return (
    <DropdownMenu>
      <Tooltip delayDuration={300}>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost-muted" size="icon-xs" aria-label={label}>
              <SlidersHorizontal className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">{label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        side={inbox ? 'bottom' : 'right'}
        align="start"
        sideOffset={8}
        className="w-60"
      >
        <DropdownMenuLabel>{t('activity.filters')}</DropdownMenuLabel>
        {!inbox && (
          <DropdownMenuCheckboxItem
            checked={p.unreadOnly}
            onCheckedChange={(v) => setActivityPrefs({ unreadOnly: v })}
          >
            {t('activity.unreadOnly')}
          </DropdownMenuCheckboxItem>
        )}
        {/* The inbox never lists side chats, as Orca never lists child workers. */}
        {!inbox && (
          <DropdownMenuCheckboxItem
            checked={p.sideChats}
            onCheckedChange={(v) => setActivityPrefs({ sideChats: v })}
          >
            {t('activity.sideChats')}
          </DropdownMenuCheckboxItem>
        )}
        {!inbox && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t('activity.view')}</DropdownMenuLabel>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                {t('activity.groupBy')}
                <span className="ml-auto text-[11px] font-medium text-muted-foreground">
                  {t(`activity.group.${p.groupBy}`)}
                </span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-40">
                <DropdownMenuRadioGroup
                  value={p.groupBy}
                  onValueChange={(v) => setActivityPrefs({ groupBy: v as GroupBy })}
                >
                  {(['none', 'status', 'project', 'agent'] as const).map((g) => (
                    <DropdownMenuRadioItem key={g} value={g}>
                      {t(`activity.group.${g}`)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuCheckboxItem
              checked={p.compact}
              onCheckedChange={(v) => setActivityPrefs({ compact: v })}
            >
              {t('activity.compact')}
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem
              checked={p.showSearch}
              onCheckedChange={(v) => setActivityPrefs({ showSearch: v })}
            >
              {t('activity.showSearch')}
            </DropdownMenuCheckboxItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={!threads.some((x) => x.unread && !x.todo)}
          onSelect={() => markThreads(threads, false)}
        >
          <CheckCheck className="size-3.5 text-muted-foreground" />
          {t('activity.markAllRead')}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!threads.some((x) => x.clearable)}
          onSelect={() => clearCompleted(threads)}
        >
          <Trash2 className="size-3.5 text-muted-foreground" />
          {t('activity.clearCompleted')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The options button for the sidebar header while the Agents list is on. */
export function AgentsOptions() {
  const sideChats = useActivityPrefs((s) => s.sideChats)
  return <ActivityOptions threads={useThreads(sideChats)} />
}

/** The rail's Activity bell: a blue dot while an agent waits, or a finished turn is unread. */
export function ActivityRailIcon(props: { size: number; strokeWidth: number }) {
  const { t } = useTranslation()
  const { dot } = attention(useThreads())
  return (
    <span className="relative inline-flex">
      <Bell aria-hidden {...props} />
      {dot && (
        <>
          <span
            data-activity-dot
            className="pointer-events-none absolute -top-0.5 -right-0.5 size-[7px] rounded-full bg-blue-500 ring-2 ring-shell-frame"
          />
          <span className="sr-only">{t('activity.newActivity')}</span>
        </>
      )}
    </span>
  )
}
