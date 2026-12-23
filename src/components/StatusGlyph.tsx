/**
 * The one mark for what a chat is doing (Phase 5 row 4), the same in the sidebar, tabs, search,
 * Activity, teams and tasks.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useTranslation } from 'react-i18next'
import { Check, CircleCheck, MessageCircleQuestion } from 'lucide-react'
import { cn } from '../lib/cn'

/** The states: needs you, failed, working, done, idle. */
export const STATUSES = ['permission', 'failed', 'working', 'done', 'idle'] as const
export type Status = (typeof STATUSES)[number]

/** A spinner, a question, a red dot, a check (in a circle while unread) or a grey dot. */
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
            'animate-spin rounded-full border-2 border-yellow-500 border-r-transparent',
            box
          )}
        />
      )}
      {status === 'permission' && <MessageCircleQuestion className={cn(box, 'text-orange-500')} />}
      {status === 'failed' && <span className={cn('rounded-full bg-destructive', dot)} />}
      {status === 'done' &&
        (unread ? (
          <CircleCheck className={cn(box, 'text-emerald-500')} />
        ) : (
          <Check className={cn(box, 'text-emerald-500')} />
        ))}
      {status === 'idle' && <span className={cn('rounded-full bg-muted-foreground/50', dot)} />}
    </span>
  )
}
