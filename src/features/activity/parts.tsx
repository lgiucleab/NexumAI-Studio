/**
 * Small pieces Activity's two views share: Orca's state glyph, the short time ("5m"), and the
 * hook that keeps the threads live.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, CircleCheck, MessageCircleQuestion } from 'lucide-react'
import { cn } from '../../lib/cn'
import { useApp } from '../../stores/app'
import { activityThreads, type Thread, type ThreadStatus } from './threads'

/** Orca's state glyph: spinner, question, failed dot, done check (filled while unread). */
export function StateGlyph({
  status,
  unread,
  size = 'md'
}: {
  status: ThreadStatus
  unread: boolean
  size?: 'sm' | 'md'
}) {
  const { t } = useTranslation()
  const box = size === 'md' ? 'size-3' : 'size-2.5'
  const label = unread
    ? t('activity.unreadStatus', { status: t(`activity.status.${status}`) })
    : t(`activity.status.${status}`)
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn('inline-grid place-items-center', box)}
    >
      {status === 'working' && (
        <span
          className={cn(
            'animate-spin rounded-full border-2 border-yellow-500 border-r-transparent',
            box
          )}
        />
      )}
      {status === 'permission' && <MessageCircleQuestion className={cn(box, 'text-orange-500')} />}
      {status === 'failed' && (
        <span
          className={cn('rounded-full bg-destructive', size === 'md' ? 'size-2' : 'size-1.5')}
        />
      )}
      {status === 'done' &&
        (unread ? (
          <CircleCheck className={cn(box, 'text-emerald-500')} />
        ) : (
          <Check className={cn(box, 'text-muted-foreground/75')} />
        ))}
    </span>
  )
}

/** Orca's short time: now, 5m, 3h, 2d; refreshed every 30 s. */
export function ShortTime({ at }: { at: number }) {
  const { t } = useTranslation()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])
  const minutes = Math.max(0, Math.floor((now - at) / 60_000))
  const text =
    minutes < 1
      ? t('activity.time.now')
      : minutes < 60
        ? t('activity.time.minutes', { n: minutes })
        : minutes < 60 * 24
          ? t('activity.time.hours', { n: Math.floor(minutes / 60) })
          : t('activity.time.days', { n: Math.floor(minutes / 60 / 24) })
  return (
    <time
      dateTime={new Date(at).toISOString()}
      title={new Date(at).toLocaleString()}
      className="shrink-0 py-0.5 text-xs font-medium whitespace-nowrap text-foreground/60 tabular-nums"
    >
      {text}
    </time>
  )
}

/** Compares two thread lists by what a row shows, so unrelated store changes don't re-render. */
function sameThreads(a: Thread[], b: Thread[]): boolean {
  return (
    a.length === b.length &&
    a.every((t, i) => {
      const u = b[i]
      return (
        t.session === u.session &&
        t.status === u.status &&
        t.at === u.at &&
        t.preview === u.preview &&
        t.projectName === u.projectName
      )
    })
  )
}

/** The threads, live. */
export function useThreads(sideChats = false): Thread[] {
  const [threads, setThreads] = useState(() => activityThreads(useApp.getState(), { sideChats }))
  useEffect(() => {
    const read = () =>
      setThreads((prev) => {
        const next = activityThreads(useApp.getState(), { sideChats })
        return sameThreads(prev, next) ? prev : next
      })
    read()
    return useApp.subscribe(read)
  }, [sideChats])
  return threads
}
