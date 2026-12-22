/**
 * The rows under a Browser tab's toolbar for the files its page downloads: how far each is, and
 * what can be done with it. Nothing opens unless asked.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { CircleCheckIcon, DownloadIcon, OctagonXIcon, XIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { Button } from '../../components/ui/button'
import { Progress } from '../../components/ui/progress'
import type { BrowserDownload } from '../../lib/api'
import { fileSize } from '../../lib/format'
import { isMac, isWindows } from '../../lib/platform'
import { actOnDownload, useDownloads } from './downloads'

/** Between where a file comes from and how much of it is here: punctuation, not a string. */
const DOT = ' · '

/** The downloads of tab `tab`'s page. */
export function DownloadRows({ tab }: { tab: string }) {
  const { t } = useTranslation()
  const rows = useDownloads(useShallow((d) => d.rows.filter((r) => r.tab === tab)))
  if (rows.length === 0) {
    return null
  }
  return (
    <ul
      aria-label={t('browser.download.list')}
      className="max-h-36 flex-none divide-y divide-border overflow-y-auto border-b border-border"
    >
      {rows.map((row) => (
        <Row key={row.id} row={row} />
      ))}
    </ul>
  )
}

/** One download. */
function Row({ row }: { row: BrowserDownload }) {
  const { t } = useTranslation()
  const { state, received, total } = row
  const Icon =
    state === 'running' ? DownloadIcon : state === 'done' ? CircleCheckIcon : OctagonXIcon
  const size = total
    ? t('browser.download.of', { done: fileSize(received), total: fileSize(total) })
    : fileSize(received)
  return (
    <li className="flex min-h-8 items-center gap-2 px-3 py-1 text-[12.5px]">
      <Icon
        aria-hidden
        size={14}
        className={state === 'done' ? 'flex-none text-success' : 'flex-none text-muted-foreground'}
      />
      <span className="max-w-[45%] truncate font-medium" title={row.name}>
        {row.name}
      </span>
      {state === 'running' ? (
        <>
          <span className="min-w-0 truncate text-muted-foreground tabular-nums">
            {t('browser.download.from', { site: row.from })}
            {DOT + size}
          </span>
          {total && (
            <Progress
              aria-label={row.name}
              value={Math.round((received / total) * 100)}
              className="h-1 w-24 flex-none"
            />
          )}
          <span className="flex-1" />
          <Button size="xs" variant="ghost" onClick={() => actOnDownload(row, 'cancel')}>
            {t('common.cancel')}
          </Button>
        </>
      ) : (
        <>
          <span role="status" className="min-w-0 flex-1 truncate text-muted-foreground">
            {t(`browser.download.${state}`)}
          </span>
          {state === 'done' && (
            <>
              <Button size="xs" variant="outline" onClick={() => actOnDownload(row, 'open')}>
                {t('browser.download.open')}
              </Button>
              <Button size="xs" variant="ghost" onClick={() => actOnDownload(row, 'show')}>
                {isMac
                  ? t('files.revealMac')
                  : isWindows
                    ? t('files.revealWindows')
                    : t('files.revealLinux')}
              </Button>
            </>
          )}
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={t('browser.download.dismiss')}
            onClick={() => actOnDownload(row, 'dismiss')}
          >
            <XIcon aria-hidden size={13} />
          </Button>
        </>
      )}
    </li>
  )
}
