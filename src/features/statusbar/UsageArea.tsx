/**
 * The status bar's usage roster (Orca's `StatusBarUsageArea` and
 * `StatusBarProviderSegment`): one chip per CLI that has an account, worst
 * first, in words ("Claude limit 60% until 14:30", "Codex 8%"), amber from 80% and red from
 * 90%; a CLI without a reading has none; chips fold into "+N" when the bar is narrow.
 * The whole row opens the Usage popover, which can re-read every account.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { ClientBadge } from '../../components/ClientBadge'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { cn } from '../../lib/utils'
import { observeElementResize } from '../../lib/dom/shared-resize-observer'
import { useApp } from '../../stores/app'
import { askLive, setLive, useLive } from './live'
import { LiveUsageDialog } from './LiveUsageDialog'
import { LIVE_CLIENTS, useBar } from './prefs'
import { chipText, chipTitle, resetText } from './format'
import { foldChips, rosterRows, USAGE_URGENT, USAGE_WARNING, type RosterRow } from './roster'
import { UsagePanel } from './UsagePanel'

const SEP = '·'
const PLUS = '+'
/** Width a chip takes, by view, plus room for the first one's reset time and "+N". */
// shortcut: estimated widths, not measured off-layout like Orca; measure chips if they get cut.
const CHIP_PX = { compact: 84, detailed: 180 }
const RESERVED_PX = 130

/** The roster's input from the app state. */
function useRows(): RosterRow[] {
  const s = useApp(
    useShallow((a) => ({
      accounts: a.accounts,
      accountId: a.draft.accountId,
      sessions: a.sessions,
      usage: a.usage
    }))
  )
  const live = useLive(useShallow(({ on, off }) => ({ on, off })))
  return useMemo(() => rosterRows({ ...s, draft: { accountId: s.accountId } }, live), [s, live])
}

/** The usage area: takes the bar's spare width and is the first thing to shrink. */
export function UsageArea() {
  const { t } = useTranslation()
  const { items, mode, show } = useBar()
  const rows = useRows().filter((r) => items.includes(r.client))
  const read = rows.filter((r) => r.pct != null)
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    return el ? observeElementResize(el, () => setWidth(el.clientWidth)) : undefined
  }, [])
  // Unmeasured (0) shows every chip.
  const fit = width ? Math.floor((width - RESERVED_PX) / CHIP_PX[mode]) : read.length
  const { shown, hidden } = foldChips(read, fit)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  // The first look at the usage asks whether the providers may be asked.
  const [asking, setAsking] = useState(false)
  const unasked =
    useLive((s) => s.on === null) && rows.some((r) => LIVE_CLIENTS.some((c) => c === r.client))
  /** Re-reads every account's status and latest reading. */
  const refresh = async () => {
    setBusy(true)
    const app = useApp.getState()
    await Promise.all([askLive(true), ...app.accounts.map((a) => app.refreshAccount(a.id))])
    setBusy(false)
  }
  if (!rows.length) {
    return <div ref={ref} className="min-w-0 flex-1" />
  }
  return (
    <div ref={ref} className="flex min-w-16 flex-1 items-center gap-1 overflow-hidden">
      {asking && (
        <LiveUsageDialog
          onAnswer={(on) => {
            setAsking(false)
            if (on !== null) {
              void setLive({ on })
              setOpen(true)
            }
          }}
        />
      )}
      <DropdownMenu
        modal={false}
        open={open}
        onOpenChange={(o) => (o && unasked ? setAsking(true) : setOpen(o))}
      >
        <DropdownMenuTrigger
          aria-label={t('statusBar.usage')}
          className="inline-flex h-6 min-w-0 cursor-pointer items-center gap-3 rounded px-1 hover:bg-accent/70 data-[state=open]:bg-accent/70"
        >
          {read.length === 0 && t('statusBar.usage')}
          {shown.map((r, i) => (
            <Chip key={r.client} row={r} first={i === 0} />
          ))}
          {hidden.length > 0 && (
            <span
              title={t('statusBar.also', {
                list: hidden.map((r) => chipTitle(r, show, t)).join(', ')
              })}
              className="inline-grid h-4 items-center rounded-full border border-border px-1.5 text-[11px] font-medium text-foreground tabular-nums"
            >
              {PLUS}
              {hidden.length}
            </span>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={{ bottom: 32 }}
          data-bar-exempt
          className="w-[440px] max-w-[calc(100vw-1rem)] p-0"
        >
          <UsagePanel rows={rows} onRefresh={refresh} busy={busy} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

/** One chip: its words (compact), or the logo with a bar and every window (detailed). */
function Chip({ row, first }: { row: RosterRow; first: boolean }) {
  const { t, i18n } = useTranslation()
  const { mode, show } = useBar()
  const shown = (p: number) => Math.round(show === 'used' ? p : 100 - p)
  const u = row.usage?.usage
  const windows = [
    { pct: u?.five_hour_pct, at: u?.five_hour_resets_at, label: t('statusBar.window.five') },
    { pct: u?.seven_day_pct, at: u?.seven_day_resets_at, label: t('statusBar.window.week') },
    {
      pct: u?.long?.pct,
      at: u?.long?.resets_at ?? null,
      label: u?.long ? t(`statusBar.window.${u.long.kind}`) : ''
    }
  ].filter((w): w is { pct: number; at: string | null; label: string } => w.pct != null)
  const near = (row.pct ?? 0) >= USAGE_WARNING
  return (
    <span
      title={chipTitle(row, show, t)}
      className={cn(
        'inline-flex items-center gap-1.5',
        near && ((row.pct ?? 0) >= USAGE_URGENT ? 'text-red-text' : 'text-attention-text')
      )}
    >
      {mode === 'compact' ? (
        chipText(row, show, first, t, i18n.language)
      ) : (
        <>
          <ClientBadge client={row.client} size={12} />
          <span className="h-[6px] w-[48px] overflow-hidden rounded-full bg-muted">
            <span
              className="block h-full bg-muted-foreground/40"
              style={{ width: `${shown(row.pct ?? 0)}%` }}
            />
          </span>
          {windows.map((w, i) => (
            <span key={w.label} className="inline-flex items-center gap-1">
              {i > 0 && <span className="text-muted-foreground">{SEP}</span>}
              <span className="text-foreground">{t('statusBar.pct', { pct: shown(w.pct) })}</span>
              <span>{resetText(w.at, t) ?? w.label}</span>
            </span>
          ))}
        </>
      )}
    </span>
  )
}
