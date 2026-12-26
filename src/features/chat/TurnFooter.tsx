/**
 * The faint line of each turn: cost, time and five-hour limit (missing parts left out), and Try
 * again when it failed. It is inside the turn's fold, or after a turn that shows none.
 */
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { cn } from '../../lib/cn'
import { money } from '../../lib/numbers'
import { DOT } from './format'
import type { Item } from './transcript'

/** One turn's summary line; nothing when the CLI reported none of it. */
export function TurnFooter({
  item,
  onRetry
}: {
  item: Extract<Item, { kind: 'turn' }>
  onRetry?: () => void
}) {
  const { t, i18n } = useTranslation()
  const parts = [
    item.costUsd !== null && money(item.costUsd, 'USD', i18n.language),
    // A folded turn's fold already reads "Worked for …".
    !item.folded &&
      item.durationMs !== null &&
      t('chat.seconds', { value: Math.round(item.durationMs / 1000) }),
    item.fiveHourPct !== null && t('chat.fiveHour', { pct: Math.round(item.fiveHourPct) })
  ].filter(Boolean)
  if (item.isError) {
    parts.unshift(t('chat.turnFailed'))
  }
  if (!parts.length) {
    return null
  }
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-2 font-mono text-[12px]',
        item.isError ? 'text-red' : 'text-faint'
      )}
    >
      {parts.join(DOT)}
      {onRetry && (
        <Button size="xs" variant="outline" className="font-sans text-foreground" onClick={onRetry}>
          {t('chat.tryAgain')}
        </Button>
      )}
    </div>
  )
}
