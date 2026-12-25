/**
 * The one mark for what a chat is doing (Phase 5 row 4), the same in the sidebar, tabs, search,
 * Activity, teams and tasks.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useTranslation } from 'react-i18next'
import { cn } from '../lib/cn'

/** The states: needs you, failed, working, done, idle. */
export const STATUSES = ['permission', 'failed', 'working', 'done', 'idle'] as const
export type Status = (typeof STATUSES)[number]

/** An amber dot, a red dot or a spinner; done and idle have a name but no mark: nothing to look at. */
export function StatusGlyph({
  status,
  unread = false,
  size = 'md'
}: {
  status: Status
  unread?: boolean
  size?: 'sm' | 'md'
}) {
  const { t } = useTranslation()
  const box = size === 'md' ? 'size-3' : 'size-2.5'
  const dot = size === 'md' ? 'size-2' : 'size-1.5'
  const name = t(`activity.status.${status}`)
  const label = unread ? t('activity.unreadStatus', { status: name }) : name
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn('inline-grid flex-none place-items-center', box)}
    >
      {status === 'working' && (
        <span
          className={cn(
            'animate-spin rounded-full border-2 border-theme-accent border-r-transparent',
            box
          )}
        />
      )}
      {status === 'permission' && <span className={cn('rounded-full bg-attention', dot)} />}
      {status === 'failed' && <span className={cn('rounded-full bg-destructive', dot)} />}
    </span>
  )
}
