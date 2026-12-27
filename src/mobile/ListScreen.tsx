/** The phone app's first screen: the computer's chats by project, the ones that wait first. */
import { useMemo, useState } from 'react'
import type { TFunction } from 'i18next'
import { BellIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ClientBadge } from '../components/ClientBadge'
import { cn } from '../lib/cn'
import type { LinkState, SessionRow } from './link'
import { Header, IconButton } from './ui'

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

/** The list. `onAlerts` is there while this phone can still ask for alerts. */
export function ListScreen(p: {
  state: LinkState
  sessions: SessionRow[]
  onOpen: (id: string) => void
  onAlerts?: () => void
}) {
  const { t } = useTranslation()
  return (
    <>
      <Header title={t('mobile.title')} sub={<Connection state={p.state} />}>
        {p.onAlerts && (
          <IconButton label={t('mobile.alerts')} onClick={p.onAlerts}>
            <BellIcon />
          </IconButton>
        )}
      </Header>
      <SessionList sessions={p.sessions} onOpen={p.onOpen} />
    </>
  )
}

/** "Connected" / "Computer offline" / "Connecting…". */
export function Connection({ state }: { state: LinkState }) {
  const { t } = useTranslation()
  const on = state === 'online'
  return (
    <span className="flex items-center gap-1.5">
      <span className={cn('h-[7px] w-[7px] rounded-full', on ? 'bg-green' : 'bg-input')} />
      {t(on ? 'mobile.online' : state === 'offline' ? 'mobile.offline' : 'mobile.connecting')}
    </span>
  )
}

/** Sessions by project, waiting ones first, then the most recent. */
function SessionList({
  sessions,
  onOpen
}: {
  sessions: SessionRow[]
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
              className="flex w-full items-center gap-2.5 border-b border-border px-4 py-2.5 text-left active:bg-default"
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
                    s.state === 'waiting'
                      ? 'text-attention-text'
                      : s.state === 'working'
                        ? 'text-green'
                        : 'text-muted-foreground'
                  )}
                >
                  {s.state === 'waiting'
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
