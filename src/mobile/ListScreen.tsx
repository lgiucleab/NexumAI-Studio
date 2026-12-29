/** The phone app's first screen: the computer's chats by project, the ones that wait first. */
import { useMemo, useState } from 'react'
import type { TFunction } from 'i18next'
import { BellIcon, PlusIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ClientBadge } from '../components/ClientBadge'
import { cn } from '../lib/cn'
import type { LinkState, SessionRow } from './link'
import { Banner, clock, Connection, Header, IconButton, useGone } from './ui'

/** "now", "5m", "3h", "2d" since `at`. */
function ago(at: number, now: number, t: TFunction): string {
  const m = Math.floor((now - at) / 60_000)
  if (m < 1) {
    return t('mobile.now')
  }
  if (m < 60) {
    return t('mobile.minutes', { n: m })
  }
  if (m < 60 * 24) {
    return t('mobile.hours', { n: Math.floor(m / 60) })
  }
  return t('mobile.days', { n: Math.floor(m / 1440) })
}

/** The list. `onAlerts` is there while this phone can still ask for alerts, `onNew` when the
 * computer can start a chat for it. */
export function ListScreen(p: {
  state: LinkState
  /** The computer's name, when it said it. */
  computer: string | null
  /** When the computer last told its chats (Unix ms); 0 for never. */
  at: number
  /** The chat shown beside the list. */
  openId: string | null
  onNew?: () => void
  sessions: SessionRow[]
  onOpen: (id: string) => void
  onAlerts?: () => void
}) {
  const { t, i18n } = useTranslation()
  const gone = useGone(p.state)
  return (
    <>
      <Header title={t('mobile.title')} sub={<Connection state={p.state} computer={p.computer} />}>
        {p.onAlerts && (
          <IconButton label={t('mobile.alerts')} onClick={p.onAlerts}>
            <BellIcon />
          </IconButton>
        )}
        {p.onNew && (
          <IconButton label={t('mobile.newChat')} onClick={p.onNew} className="text-attention-text">
            <PlusIcon />
          </IconButton>
        )}
      </Header>
      {gone && p.at > 0 && (
        <Banner>{t('mobile.listFrom', { time: clock(p.at, i18n.language) })}</Banner>
      )}
      <SessionList sessions={p.sessions} openId={p.openId} live={!gone} onOpen={p.onOpen} />
    </>
  )
}

/** Sessions by project, waiting ones first, then the most recent. */
function SessionList({
  sessions,
  openId,
  live,
  onOpen
}: {
  sessions: SessionRow[]
  openId: string | null
  /** Whether "Working…" and "Waiting for you" are true now. */
  live: boolean
  onOpen: (id: string) => void
}) {
  const { t } = useTranslation()
  // Read once per mount: the list re-renders on every update from the desktop anyway.
  const [now] = useState(Date.now)
  const groups = useMemo(() => {
    const sorted = [...sessions].sort(
      (a, b) => Number(b.state === 'waiting') - Number(a.state === 'waiting') || b.at - a.at
    )
    const by = new Map<string, SessionRow[]>()
    for (const s of sorted) {
      by.set(s.project, [...(by.get(s.project) ?? []), s])
    }
    return [...by]
  }, [sessions])
  if (sessions.length === 0) {
    return <p className="p-6 text-center text-faint">{t('mobile.noSessions')}</p>
  }
  return (
    <div className="flex-1 overflow-y-auto py-1.5">
      {groups.map(([project, rows]) => (
        <section key={project}>
          <h2 className="px-4 pt-3 pb-1 text-[12px] text-faint">{project}</h2>
          {rows.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onOpen(s.id)}
              aria-current={s.id === openId || undefined}
              className={cn(
                'flex w-full items-center gap-2.5 border-b border-border px-4 py-2.5 text-left active:bg-default',
                s.id === openId && 'bg-default'
              )}
            >
              {/* The logo inside a ring in the account's color, as in the desktop sidebar. */}
              <span
                className="grid h-[30px] w-[30px] flex-none place-items-center rounded-full bg-default"
                style={{ boxShadow: `0 0 0 1.5px ${s.color}` }}
              >
                <ClientBadge client={s.client} size={16} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex justify-between gap-2 text-[15px]">
                  <span className="truncate">{s.title}</span>
                  <span className="flex-none text-[12px] text-faint">{ago(s.at, now, t)}</span>
                </span>
                <span
                  className={cn(
                    'block truncate text-[14px]',
                    !live
                      ? 'text-muted-foreground'
                      : s.state === 'waiting'
                        ? 'text-attention-text'
                        : s.state === 'working'
                          ? 'text-green'
                          : 'text-muted-foreground'
                  )}
                >
                  {!live
                    ? s.line
                    : s.state === 'waiting'
                      ? t('mobile.waiting')
                      : s.state === 'working'
                        ? t('mobile.working')
                        : s.line}
                </span>
              </span>
            </button>
          ))}
        </section>
      ))}
    </div>
  )
}
