/** The strip under the error bar that offers a new Nexum version. */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { openLink, type Work } from '../../lib/api'
import { useApp } from '../../stores/app'
import { some } from '../quit/store'
import { RELEASES_URL, endsWork, useUpdates, whatEnds } from './store'

const strip =
  'flex w-full max-w-[640px] items-center gap-2 rounded-xl border border-input bg-surface px-3.5 py-2 text-[13px] shadow-lg'
const button = 'rounded-md border border-input px-2 py-0.5 hover:text-foreground'

/** How a wait's end is written. */
export const DATE = { day: 'numeric', month: 'long' } as const

/** What a restart into the update on offer ends, kept current as things start and end. */
function useEnds(): Work['all'] | null {
  const offered = useUpdates((s) => (s.phase === 'found' ? s.update : null))
  const running = useApp((s) => s.running)
  const sessions = useApp((s) => s.sessions)
  const [ends, setEnds] = useState<Work['all'] | null>(null)
  useEffect(() => {
    let gone = false
    if (offered) {
      void whatEnds(offered).then((now) => !gone && setEnds(now))
    }
    return () => {
      gone = true
    }
  }, [offered, running, sessions])
  return ends && some(ends) ? ends : null
}

/** The update banner; renders nothing without news. */
export function UpdateBanner() {
  const { t, i18n } = useTranslation()
  const { update, phase, progress, hidden, auto, until, install, skipWait, later } = useUpdates()
  const ends = useEnds()
  const [confirming, setConfirming] = useState(false)
  /** Restarts, after a question when that ends something. */
  const restart = async () => {
    if (update && (await endsWork(update))) {
      setConfirming(true)
    } else {
      await install()
    }
  }

  // "Up to date" is an answer to a click: it goes away on its own.
  useEffect(() => {
    if (phase !== 'upToDate') {
      return
    }
    const id = setTimeout(() => useUpdates.setState({ phase: 'idle' }), 4000)
    return () => clearTimeout(id)
  }, [phase])

  if (phase === 'upToDate') {
    return (
      <div role="status" className={strip}>
        {t('updates.upToDate')}
      </div>
    )
  }
  if (!update || hidden || phase === 'idle') {
    return null
  }

  const pct =
    progress === null
      ? ''
      : new Intl.NumberFormat(i18n.language, { style: 'percent' }).format(progress)
  const what =
    ends &&
    [
      ends.agents && t('updates.agentsStop', { count: ends.agents }),
      ends.terminals && t('updates.terminalsEnd', { count: ends.terminals })
    ]
      .filter(Boolean)
      .join(' ')
  return (
    <div role="status" className={strip}>
      <span className="flex-1">
        {phase === 'downloading'
          ? auto
            ? t('updates.auto', { version: update.version, pct })
            : t('updates.downloading', { pct })
          : phase === 'failed'
            ? t('updates.failed')
            : phase === 'held'
              ? t('updates.waits', {
                  version: update.version,
                  date: new Date(until ?? 0).toLocaleDateString(i18n.language, DATE)
                })
              : confirming
                ? t('updates.confirmRunning')
                : ends
                  ? t('updates.readyBut', { version: update.version, what })
                  : t('updates.ready', { version: update.version })}
      </span>
      {phase === 'held' && (
        <>
          <button type="button" className={button} onClick={skipWait}>
            {t('updates.skipWait')}
          </button>
          <button type="button" className={button} onClick={later}>
            {t('updates.later')}
          </button>
        </>
      )}
      {phase === 'found' && !confirming && (
        <>
          <button type="button" className={button} onClick={() => void restart()}>
            {t(ends ? 'updates.restartAsk' : 'updates.restart')}
          </button>
          <button type="button" className={button} onClick={later}>
            {t('updates.later')}
          </button>
        </>
      )}
      {phase === 'found' && confirming && (
        <>
          <button
            type="button"
            className={button}
            onClick={() => {
              setConfirming(false)
              void install()
            }}
          >
            {t('updates.restartAnyway')}
          </button>
          <button type="button" className={button} onClick={() => setConfirming(false)}>
            {t('updates.cancel')}
          </button>
        </>
      )}
      {phase === 'failed' && (
        <>
          <button type="button" className={button} onClick={() => void openLink(RELEASES_URL)}>
            {t('updates.download')}
          </button>
          <button type="button" className={button} onClick={later}>
            {t('updates.later')}
          </button>
        </>
      )}
    </div>
  )
}
