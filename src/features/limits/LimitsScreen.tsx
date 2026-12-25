/**
 * The Usage page (approved UI audit 2): one line that says what matters now, each account's limits,
 * and last what the same work would cost without a plan. Readings come with chat turns, or from
 * the provider when live usage is on, so the page says how old they are.
 */
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Gauge } from 'lucide-react'
import { ClientBadge } from '../../components/ClientBadge'
import { EmptyState } from '../../components/ui/empty-state'
import { usageHistory, type Account, type AccountUsage, type WindowKind } from '../../lib/api'
import { cn } from '../../lib/cn'
import { useApp } from '../../stores/app'
import { useSettings } from '../../stores/settings'
import { RailPageHeader } from '../rail/RailPage'
import { USAGE_WARNING } from '../statusbar/roster'
import { CostSection } from './CostSection'
import {
  barColor,
  fromNow,
  resetDay,
  sinceFor,
  windowState,
  type Period,
  type WindowKey,
  type WindowState
} from './math'

/** One limit of an account and how it stands. */
type Limit = { k: WindowKey | WindowKind; s: WindowState }
/** One account's limits, the fullest one, and the time of its last reading. */
type Row = { account: Account; limits: Limit[]; fullest: Limit | null; lastTs: number | null }

/** `account`'s row from its readings (oldest first). */
function rowOf(account: Account, data: AccountUsage | undefined, now: number): Row {
  const snaps = data?.snapshots ?? []
  const long = snaps.findLast((s) => s.usage.long)?.usage.long
  const limits: Limit[] = (['five_hour', 'seven_day'] as const).map((k) => ({
    k,
    s: windowState(snaps, k, now)
  }))
  if (long) {
    const resetsAt = long.resets_at ? Date.parse(long.resets_at) : null
    const stale = resetsAt != null && resetsAt <= now
    limits.push({
      k: long.kind,
      // shortcut: no forecast for a day or a month; add it to math.ts when asked for.
      s: {
        pct: long.pct,
        used: stale ? 0 : long.pct,
        resetsAt,
        stale,
        runsOutAt: null,
        likelyOut: false,
        out: !stale && long.pct >= 100
      }
    })
  }
  const known = limits.filter((l) => l.s.pct != null)
  return {
    account,
    limits: known,
    fullest: known.reduce<Limit | null>(
      (best, l) => (best && (best.s.used ?? 0) >= (l.s.used ?? 0) ? best : l),
      null
    ),
    // Only readings with a percent count: a bare status says nothing to show.
    lastTs:
      snaps.findLast(
        (s) => s.usage.five_hour_pct != null || s.usage.seven_day_pct != null || s.usage.long
      )?.ts ?? null
  }
}

/** The whole page. */
export function LimitsScreen() {
  const { t, i18n } = useTranslation()
  const accounts = useApp((s) => s.accounts)
  // The app refreshes an account's latest reading after each turn: reload then.
  const latest = useApp((s) => s.usage)
  const [period, setPeriod] = useState<Period>('week')
  const [data, setData] = useState<AccountUsage[]>([])
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    let live = true
    usageHistory(sinceFor(period, Date.now()))
      .then((d) => live && setData(d))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [period, latest])

  const rows = useMemo(
    () =>
      accounts.map((a) =>
        rowOf(
          a,
          data.find((d) => d.accountId === a.id),
          now
        )
      ),
    [accounts, data, now]
  )
  const lastTs = Math.max(0, ...rows.map((r) => r.lastTs ?? 0))
  // Claude and Codex tell with the next message; the others may never.
  const tells = (r: Row) =>
    r.limits.length > 0 || r.account.client === 'claude' || r.account.client === 'codex'
  const silent = [
    ...new Set(rows.filter((r) => !tells(r)).map((r) => t(`clients.${r.account.client}`)))
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <RailPageHeader
        title={t('rail.pages.usage')}
        meta={
          lastTs > 0 &&
          (now - lastTs < 60_000
            ? t('limits.updatedNow')
            : t('limits.updated', { ago: fromNow(lastTs - now, i18n.language) }))
        }
      />
      {accounts.length === 0 ? (
        <EmptyState
          icon={Gauge}
          title={t('limits.empty.title')}
          description={t('limits.empty.body')}
          action={{
            label: t('limits.empty.add'),
            run: () => useSettings.getState().show('accounts')
          }}
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto px-6 py-5">
          <div className="mx-auto flex max-w-[860px] flex-col gap-2.5">
            <Headline rows={rows} now={now} />
            <ul aria-label={t('limits.title')} className="flex flex-col gap-2.5">
              {rows.filter(tells).map((r) => (
                <AccountCard key={r.account.id} row={r} now={now} />
              ))}
            </ul>
            {silent.length > 0 && (
              <p className="text-[13px] text-muted-foreground">
                {t('limits.notShared', {
                  count: silent.length,
                  names: new Intl.ListFormat(i18n.language).format(silent)
                })}
              </p>
            )}
            <CostSection accounts={accounts} data={data} period={period} onPeriod={setPeriod} />
          </div>
        </div>
      )}
    </div>
  )
}

/** "Claude · Work", or only the agent when the account is called the same. */
export function useAccountName() {
  const { t } = useTranslation()
  return (a: Account) => {
    const client = t(`clients.${a.client}`)
    return a.name === client ? client : `${client} · ${a.name}`
  }
}

/** What matters now: the fullest account, when it resets, and who has the most room. */
function Headline({ rows, now }: { rows: Row[]; now: number }) {
  const { t, i18n } = useTranslation()
  const nameOf = useAccountName()
  const known = rows
    .flatMap((r) => (r.fullest ? [{ ...r, at: r.fullest.s, used: r.fullest.s.used ?? 0 }] : []))
    .toSorted((a, b) => b.used - a.used)
  const worst = known[0]
  if (!worst) {
    return null
  }
  const state = worst.used >= 100 ? 'out' : worst.used >= USAGE_WARNING ? 'near' : 'fine'
  const best = known.at(-1)
  const room = best && best !== worst && best.used < worst.used
  const lines = [
    state !== 'fine' &&
      worst.at.resetsAt != null &&
      t('limits.head.resets', { when: fromNow(worst.at.resetsAt - now, i18n.language) }),
    room && t('limits.head.room', { name: nameOf(best.account) })
  ].filter(Boolean)
  return (
    <section className="mb-2 rounded-lg border border-border bg-surface px-4 py-3.5">
      <h3 className="text-[15px] font-medium">
        {t(`limits.head.${state}`, { name: nameOf(worst.account) })}
      </h3>
      {lines.length > 0 && (
        <p className="mt-0.5 text-[13px] text-muted-foreground">{lines.join(' ')}</p>
      )}
    </section>
  )
}

/** One account: its limits as bars, and a warning only when one runs out before it resets. */
function AccountCard({ row, now }: { row: Row; now: number }) {
  const { t, i18n } = useTranslation()
  const { account, limits } = row
  const soon = limits.flatMap((l) => l.s.runsOutAt ?? []).toSorted((a, b) => a - b)[0]
  const warning = limits.some((l) => l.s.likelyOut)
    ? t('limits.likelyOut')
    : soon && t('limits.runsOut', { when: fromNow(soon - now, i18n.language) })
  return (
    <li className="rounded-lg border border-border bg-surface px-4 py-3.5">
      <div className="flex items-center gap-2">
        <ClientBadge client={account.client} size={16} />
        <span className="truncate text-sm font-medium">{account.name}</span>
        {account.name !== t(`clients.${account.client}`) && (
          <span className="text-[13px] text-muted-foreground">
            {t(`clients.${account.client}`)}
          </span>
        )}
      </div>
      {limits.length === 0 ? (
        <p className="mt-1 text-[13px] text-muted-foreground">{t('limits.noReadings')}</p>
      ) : (
        <div className="mt-2 grid auto-cols-fr grid-flow-col gap-5">
          {limits.map((l) => (
            <LimitBar key={l.k} limit={l} now={now} />
          ))}
        </div>
      )}
      {warning && <p className="mt-2 text-[13px] text-caution">{warning}</p>}
    </li>
  )
}

/** One limit: its name, how much is used, the bar, and when it starts again. */
function LimitBar({ limit: { k, s }, now }: { limit: Limit; now: number }) {
  const { t, i18n } = useTranslation()
  const pct = Math.round(s.pct ?? 0)
  const until = s.resetsAt == null ? null : s.resetsAt - now
  return (
    <div className="min-w-0">
      <div className="flex justify-between gap-2 text-[13px]">
        <span className="truncate">{t(`limits.window.${k}`)}</span>
        <span className="tabular-nums">{t('limits.used', { pct })}</span>
      </div>
      <div className="my-1.5 h-1.5 overflow-hidden rounded-sm bg-input">
        <div
          className={cn('h-full rounded-sm', s.stale ? 'bg-faint/40' : barColor(pct))}
          style={{ width: `${Math.min(pct, 100)}%` }}
        />
      </div>
      {until != null && s.resetsAt != null && (
        <div className="text-[12px] text-muted-foreground">
          {s.stale
            ? t('limits.stale')
            : until < 86_400_000
              ? t('limits.resetsIn', { when: fromNow(until, i18n.language) })
              : t('limits.resetsOn', { day: resetDay(s.resetsAt, until, i18n.language) })}
        </div>
      )}
    </div>
  )
}
