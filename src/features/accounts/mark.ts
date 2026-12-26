/**
 * What stands for an account in small places (rail ring, header chip,
 * menus): its icon, or else its name's initial.
 */
import type { Account } from '../../lib/api'

/** The icons an account can pick; plain glyphs, so no icon font is needed. */
export const ACCOUNT_ICONS = [
  '◆',
  '●',
  '▲',
  '★',
  '⌂',
  '☕',
  '⚡',
  '✿',
  '☾',
  '♣',
  '⚑',
  '✦',
  '♥',
  '✎',
  '⚙'
]

/** The account's icon, or its initial when it has none. */
export function accountMark(account: Pick<Account, 'name' | 'icon'>): string {
  return account.icon ?? account.name.slice(0, 1).toUpperCase()
}

/** An account's color for its letter, moved toward the text's own so it reads on the background. */
export const markColor = (color: string) => `color-mix(in srgb, ${color} 65%, var(--foreground))`
