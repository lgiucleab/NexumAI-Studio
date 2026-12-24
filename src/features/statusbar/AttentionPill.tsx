/**
 * The attention pill at the bar's right end (Orca's `StatusBarAttentionPill`):
 * shown only when an update is found, downloading or failed (Nexum has no
 * agents to resume yet). Its popover lists the update with one action;
 * a failed install gets a warning dot.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { AlertCircle, CheckCircle2, Download } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover'
import { openLink } from '../../lib/api'
import { endsWork, RELEASES_URL, useUpdates } from '../updates/store'

const ONE = 1

/** The pill and its popover; nothing without update news. */
export function AttentionPill() {
  const { t } = useTranslation()
  const { update, phase, progress, install } = useUpdates()
  if (phase !== 'found' && phase !== 'downloading' && phase !== 'failed') {
    return null
  }
  const failed = phase === 'failed'
  const status =
    phase === 'found'
      ? t('statusBar.attention.ready')
      : failed
        ? t('statusBar.attention.failed')
        : t('statusBar.attention.downloading', { pct: Math.round((progress ?? 0) * 100) })
  /** Restarts into the update, or, when that ends something, shows the banner that asks first. */
  const restart = async () => {
    if (update && (await endsWork(update))) {
      useUpdates.setState({ hidden: false })
    } else {
      await install()
    }
  }
  const action =
    'rounded-md border border-input bg-secondary px-2 py-0.5 text-[11px] hover:bg-accent'
  return (
    <Popover>
      <PopoverTrigger
        data-bar-exempt
        aria-label={
          failed ? t('statusBar.attention.needAttention') : t('statusBar.attention.updates')
        }
        title={t('statusBar.attention.updates')}
        className="relative -ms-1 inline-flex h-[18px] shrink-0 cursor-pointer items-center gap-1 rounded-full bg-foreground/[0.06] px-1.5 text-muted-foreground hover:bg-foreground/10 hover:text-foreground data-[state=open]:bg-foreground/10"
      >
        <Download className="size-3" />
        {failed && (
          <span className="absolute -end-0.5 -top-0.5 size-1.5 rounded-full bg-[#f59e0b] ring-1 ring-background" />
        )}
        <span className="text-2xs text-foreground tabular-nums">{ONE}</span>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        className="w-[360px] p-0 text-xs"
        data-bar-exempt
      >
        <div className="px-3 pt-2.5 pb-1 text-[11px] tracking-[0.05em] text-muted-foreground uppercase">
          {t('statusBar.attention.updates')}
        </div>
        <div className="flex items-center gap-2 px-3 pt-1 pb-3">
          {phase === 'found' ? (
            <CheckCircle2 className="size-3.5 text-emerald-500" />
          ) : failed ? (
            <AlertCircle className="size-3.5 text-[#f59e0b]" />
          ) : (
            <Download className="size-3.5 text-muted-foreground" />
          )}
          <span className="font-medium">{t('app.title')}</span>
          <span className="ml-auto text-muted-foreground">{status}</span>
          {phase === 'found' && (
            <button type="button" className={action} onClick={() => void restart()}>
              {t('statusBar.attention.restart')}
            </button>
          )}
          {failed && (
            <button type="button" className={action} onClick={() => void openLink(RELEASES_URL)}>
              {t('updates.download')}
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
