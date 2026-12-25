/**
 * The Usage popover behind the roster (Orca's `UsageRosterPanel` and its
 * account drill-ins): one row per CLI, worst first, each opening its
 * accounts with their readings; picking one makes it the composer's account
 * for new chats. Usage options switch the chips between Compact/Detailed and
 * Used/Left.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { Check, ChevronRight, RefreshCw, SlidersHorizontal, UserPlus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { ClientBadge } from '../../components/ClientBadge'
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '../../components/ui/dropdown-menu'
import type { UsageSnapshot } from '../../lib/api'
import { cn } from '../../lib/utils'
import { useApp } from '../../stores/app'
import { useSettings } from '../../stores/settings'
import { openRailPage } from '../rail/pages'
import { useLive } from './live'
import { setBar, useBar } from './prefs'
import { headline, resetParts, USAGE_URGENT, USAGE_WARNING, type RosterRow } from './roster'
import { resetText } from './format'

const SEP = '·'

/** A reading's windows that have a value: label, percent used, reset time. */
function windowsOf(u: UsageSnapshot | null, t: ReturnType<typeof useTranslation>['t']) {
  const x = u?.usage
  return [
    {
      short: t('statusBar.window.five'),
      long: t('statusBar.window.fiveLong'),
      pct: x?.five_hour_pct,
      at: x?.five_hour_resets_at
    },
    {
      short: t('statusBar.window.week'),
      long: t('statusBar.window.weekLong'),
      pct: x?.seven_day_pct,
      at: x?.seven_day_resets_at
    },
    {
      short: x?.long ? t(`statusBar.window.${x.long.kind}`) : '',
      long: x?.long ? t(`statusBar.window.${x.long.kind}Long`) : '',
      pct: x?.long?.pct,
      at: x?.long?.resets_at ?? null
    }
  ].filter(
    (w): w is { short: string; long: string; pct: number; at: string | null } => w.pct != null
  )
}

/** The time now, moved on every 30 s so countdowns stay current. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

/** The soonest reset still ahead of `now`, as an ISO time. */
function soonest(u: UsageSnapshot | null, now: number): string | null {
  const at = [u?.usage.five_hour_resets_at, u?.usage.seven_day_resets_at, u?.usage.long?.resets_at]
    .filter((x): x is string => !!x && Date.parse(x) > now)
    .sort()
  return at[0] ?? null
}

/** A small gauge; `health` colours it green, yellow from 80%, red from 90% (Orca's tones). */
function Gauge({ pct, health, className }: { pct: number; health?: boolean; className?: string }) {
  const tone = !health
    ? 'bg-muted-foreground/40'
    : pct >= USAGE_URGENT
      ? 'bg-red-500'
      : pct >= USAGE_WARNING
        ? 'bg-yellow-500'
        : 'bg-emerald-500'
  return (
    <span className={cn('block overflow-hidden rounded-full bg-muted', className)}>
      <span className={cn('block h-full', tone)} style={{ width: `${Math.min(pct, 100)}%` }} />
    </span>
  )
}

/** The popover body. */
export function UsagePanel(p: {
  rows: RosterRow[]
  busy: boolean
  onRefresh: () => Promise<void>
}) {
  const { t } = useTranslation()
  const { mode, show } = useBar()
  const value = (pct: number) => Math.round(show === 'used' ? pct : 100 - pct)
  const now = useNow()
  const states = useLive((s) => s.state)
  return (
    <div className="text-xs">
      <div className="flex items-center gap-1.5 px-3.5 pt-3 pb-2">
        <span className="text-[13px] font-semibold">{t('statusBar.usage')}</span>
        <span className="text-muted-foreground">
          {SEP} {t('statusBar.allAgents')}
        </span>
        <button
          type="button"
          aria-label={t('statusBar.refresh')}
          onClick={() => void p.onRefresh()}
          className="ml-auto grid size-6 place-items-center rounded text-muted-foreground hover:bg-accent"
        >
          <RefreshCw size={12} className={p.busy ? 'animate-spin' : undefined} />
        </button>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger
            aria-label={t('statusBar.options')}
            className="w-auto p-1 [&>svg:last-child]:hidden"
          >
            <SlidersHorizontal size={12} />
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-60">
            <DropdownMenuLabel>{t('statusBar.view')}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={mode}
              onValueChange={(v) => setBar({ mode: v as typeof mode })}
            >
              <DropdownMenuRadioItem value="detailed" onSelect={(e) => e.preventDefault()}>
                {t('statusBar.detailed')}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="compact" onSelect={(e) => e.preventDefault()}>
                {t('statusBar.compact')}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t('statusBar.show')}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={show}
              onValueChange={(v) => setBar({ show: v as typeof show })}
            >
              <DropdownMenuRadioItem value="left" onSelect={(e) => e.preventDefault()}>
                {t('statusBar.optLeft')}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="used" onSelect={(e) => e.preventDefault()}>
                {t('statusBar.optUsed')}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </div>
      <div className="border-t border-border/70" />
      {p.rows.map((r) => {
        const at = soonest(r.usage, now)
        const state = states[r.account.id]
        return (
          <DropdownMenuSub key={r.client}>
            <DropdownMenuSubTrigger
              aria-label={t('statusBar.openDetails', { name: t(`clients.${r.client}`) })}
              className="rounded-none px-3.5 py-2.5"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                <span className="flex items-center gap-2.5">
                  <span className="grid size-5 place-items-center rounded-md border border-border bg-secondary">
                    <ClientBadge client={r.client} size={12} />
                  </span>
                  <span className="text-[13px] font-medium">
                    {t(`clients.${r.client}`)}
                    <span className="font-normal text-muted-foreground">
                      {' '}
                      {SEP} {r.account.name}
                    </span>
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {state && state !== 'ok'
                      ? t(`usage.state.${state}`, { name: t(`clients.${r.client}`) })
                      : r.pct == null
                        ? t('statusBar.noReading')
                        : at && t('statusBar.resetsIn', { time: resetText(at, t, now) })}
                  </span>
                </span>
                {mode === 'detailed' && r.pct != null && (
                  <span className="flex gap-3.5 pl-[30px]">
                    {windowsOf(r.usage, t).map((w) => (
                      <span key={w.short} className="flex items-center gap-1.5 text-[11px]">
                        <span className="text-[11px] text-muted-foreground">{w.short}</span>
                        <Gauge pct={value(w.pct)} className="h-[5px] w-7" />
                        {t('statusBar.pct', { pct: value(w.pct) })}
                      </span>
                    ))}
                  </span>
                )}
              </span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-[440px] max-w-[calc(100vw-1rem)] p-0">
              <ProviderCard row={r} />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )
      })}
      <div className="border-t border-border/70" />
      <DropdownMenuItem
        className="justify-between text-[13px]"
        onSelect={() => openRailPage('usage')}
      >
        {t('statusBar.details')}
        <ChevronRight size={14} />
      </DropdownMenuItem>
      <DropdownMenuItem
        className="justify-between text-[13px]"
        onSelect={() => useSettings.getState().show('accounts')}
      >
        {t('statusBar.manageAccounts')}
        <ChevronRight size={14} />
      </DropdownMenuItem>
    </div>
  )
}

/** A CLI's drill-in: its chip account's windows, then every account to pick from. */
function ProviderCard({ row }: { row: RosterRow }) {
  const { t } = useTranslation()
  const show = useBar((s) => s.show)
  const accounts = useApp(useShallow((s) => s.accounts.filter((a) => a.client === row.client)))
  const usage = useApp((s) => s.usage)
  const value = (pct: number) => Math.round(show === 'used' ? pct : 100 - pct)
  const ts = row.usage?.ts
  const now = useNow()
  const ago = ts ? resetParts(now - ts) : null
  return (
    <div className="text-xs">
      <div className="flex items-center gap-2 px-3.5 pt-3 pb-2">
        <ClientBadge client={row.client} size={14} />
        <span className="text-[13px] font-semibold">
          {t(`clients.${row.client}`)} {SEP} {row.account.name}
        </span>
        <span className="ml-auto text-muted-foreground">
          {ago
            ? t('statusBar.updated', { time: t(`statusBar.reset.${ago.key}`, ago.v) })
            : t('statusBar.notUpdated')}
        </span>
      </div>
      <div className="flex flex-col gap-2 px-3.5 pb-3">
        {windowsOf(row.usage, t).map((w) => (
          <div key={w.short}>
            <div className="flex justify-between text-muted-foreground">
              {w.at
                ? t('statusBar.windowReset', { window: w.long, time: resetText(w.at, t, now) })
                : w.long}
              <span className="text-foreground">{t('statusBar.pct', { pct: value(w.pct) })}</span>
            </div>
            <Gauge pct={w.pct} health className="mt-1 h-[6px] w-full" />
          </div>
        ))}
      </div>
      <div className="border-t border-border/70" />
      <div className="flex justify-between px-3.5 py-1.5 text-[11px] text-muted-foreground">
        {t('statusBar.accounts')}
        <span>{show === 'used' ? t('statusBar.optUsed') : t('statusBar.optLeft')}</span>
      </div>
      <div className="max-h-[min(300px,40vh)] overflow-y-auto">
        {accounts.map((a) => {
          const active = a.id === row.account.id
          const pct = headline(usage[a.id])
          return (
            <DropdownMenuItem
              key={a.id}
              disabled={active}
              className={cn('gap-2 rounded-none px-3.5', active && 'bg-accent opacity-100')}
              onSelect={() => void useApp.getState().setOptions(null, { accountId: a.id })}
            >
              <span className="w-4">{active && <Check size={14} />}</span>
              <span className="flex-1 truncate">{a.name}</span>
              {pct == null ? (
                <span className="text-muted-foreground">{t('statusBar.noReading')}</span>
              ) : (
                <span className="flex items-center gap-1.5">
                  <Gauge pct={value(pct)} className="h-[5px] w-[30px]" />
                  <span className="w-9 text-right font-medium">
                    {t('statusBar.pct', { pct: value(pct) })}
                  </span>
                </span>
              )}
            </DropdownMenuItem>
          )
        })}
      </div>
      <div className="border-t border-border/70" />
      <DropdownMenuItem
        className="gap-2 rounded-none px-3.5"
        onSelect={() => useSettings.getState().show('accounts')}
      >
        <UserPlus size={14} />
        {t('statusBar.addAccount')}
      </DropdownMenuItem>
    </div>
  )
}
