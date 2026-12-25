/** Text helpers shared by the usage chips and the Usage popover. */
import type { useTranslation } from 'react-i18next'
import { sendTime } from '../chat/format'
import { resetParts, type RosterRow } from './roster'

type T = ReturnType<typeof useTranslation>['t']

/** "Claude 42% used" / "Claude 58% left" / "Claude: no reading yet". */
export function chipTitle(r: RosterRow, show: 'used' | 'left', t: T): string {
  const name = t(`clients.${r.client}`)
  if (r.pct == null) {
    return t('statusBar.noReadingChip', { name })
  }
  const pct = Math.round(show === 'used' ? r.pct : 100 - r.pct)
  return t(show === 'used' ? 'statusBar.pctUsed' : 'statusBar.pctLeft', { name, pct })
}

/** A chip's words: "Codex 8%"; for the `first` one also until when, "Claude limit 60% until 14:30". */
export function chipText(
  r: RosterRow,
  show: 'used' | 'left',
  first: boolean,
  t: T,
  language: string
): string {
  if (show === 'left' || r.pct == null) {
    return chipTitle(r, show, t)
  }
  const name = t(`clients.${r.client}`)
  const pct = Math.round(r.pct)
  const u = r.usage?.usage
  const at = [
    [u?.five_hour_pct, u?.five_hour_resets_at],
    [u?.seven_day_pct, u?.seven_day_resets_at],
    [u?.long?.pct, u?.long?.resets_at]
  ].find(([p, resets]) => p === r.pct && resets)?.[1]
  const ms = Date.parse(String(at ?? ''))
  return first && ms > Date.now()
    ? t('statusBar.chipUntil', { name, pct, time: sendTime(ms, language) })
    : t('statusBar.chip', { name, pct })
}

/** A countdown to `iso`, or null when unknown. */
export function resetText(iso: string | null | undefined, t: T, now = Date.now()): string | null {
  if (!iso) {
    return null
  }
  const { key, v } = resetParts(Date.parse(iso) - now)
  return t(`statusBar.reset.${key}`, v)
}
