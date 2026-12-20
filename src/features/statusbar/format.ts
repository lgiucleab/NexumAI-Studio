/** Text helpers shared by the usage chips and the Usage popover. */
import type { useTranslation } from 'react-i18next'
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

/** A countdown to `iso`, or null when unknown. */
export function resetText(iso: string | null | undefined, t: T, now = Date.now()): string | null {
  if (!iso) {
    return null
  }
  const { key, v } = resetParts(Date.parse(iso) - now)
  return t(`statusBar.reset.${key}`, v)
}
