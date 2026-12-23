/** The strip under the error bar that offers a new Nexum version. */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { backgroundWork, openLink } from '../../lib/api'
import { useApp } from '../../stores/app'
import { RELEASES_URL, busy, useUpdates } from './store'

const strip =
  'flex w-full max-w-[640px] items-center gap-2 rounded-xl border border-input bg-surface px-3.5 py-2 text-[13px] shadow-lg'
const button = 'rounded-md border border-input px-2 py-0.5 hover:text-foreground'

/** How a wait's end is written. */
export const DATE = { day: 'numeric', month: 'long' } as const

/** The update banner; renders nothing without news. */
export function UpdateBanner() {
  const { t, i18n } = useTranslation()
  const { update, phase, progress, hidden, auto, until, install, skipWait, later } = useUpdates()
  const running = useApp(busy)
  const [confirming, setConfirming] = useState(false)
  /** Restarts, after a question when that ends something: what goes on without the app does not. */
  const restart = async () => {
    const work = running ? await backgroundWork().catch(() => null) : null
    const ends =
      !work ||
      work.all.agents > work.background.agents ||
      work.all.terminals > work.background.terminals
    if (running && ends) {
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
            {t('updates.restart')}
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
