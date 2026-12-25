/**
 * Small pieces Activity's two views share: the short time ("5m") and the
 * hook that keeps the threads live.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useApp } from '../../stores/app'
import { activityThreads, type Thread } from './threads'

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
      className="shrink-0 py-0.5 text-xs font-medium whitespace-nowrap text-muted-foreground tabular-nums"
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
