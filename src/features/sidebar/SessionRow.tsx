/**
 * One session card in the sidebar. Line 1: unread dot, title, account dot,
 * pin and keep-awake marks, side-chat mark, queued-prompt clock, ⌘n number
 * and the state slot (Approval, running dot, Done or age). A chat nested
 * under another is indented by `depth`.
 * Then the status line (teal when waiting for a permission answer), and a
 * last line with the branch and the agent in faint mono.
 */
import type { DragEvent, MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { CoffeeIcon, MessagesSquareIcon, PinIcon, XIcon } from 'lucide-react'
import { ChevronIcon, ClockIcon } from '../../components/icons'
import { Kbd } from '../../components/Kbd'
import type { Account, Session } from '../../lib/api'
import { cn } from '../../lib/cn'
import { hostOf } from '../../lib/place'
import { useDigitText } from '../../lib/keyboard/shortcuts'
import { HostChip } from '../ssh/HostDot'
import { MutedMark } from '../notifications/MuteItems'
import { LinkMark } from '../links/LinkMark'
import { clock } from '../chat/format'
import type { sessionLine } from '../chat/transcript'
import { cardState, formatAge, useNow } from './settled'

/** Props: the session, its account, its status line and its ⌘n number (1–9) if any. */
type Props = {
  session: Session
  account: Account | undefined
  line: ReturnType<typeof sessionLine>
  shortcut: number | null
  active: boolean
  onSelect: (e: MouseEvent) => void
  /** Starts dragging the session onto a pane. */
  onDragStart?: (e: DragEvent) => void
  /** The earliest queued prompt's send time (Unix ms), if any. */
  queuedAt?: number | null
  /** The project's current branch, shown for a session in the main checkout. */
  projectBranch?: string | null
  /** When the session's last turn ended (Unix ms), if known. */
  lastTurnEndedAt?: number | null
  /** How many checks of its pull request failed; `onChecks` shows them. */
  failedChecks?: number
  onChecks?: () => void
  /** How many side chats the session has (they get no rows of their own). */
  sideChats?: number
  /** How deep the chat is nested under others (0 at the top). */
  depth?: number
  /** How many chats are nested under it, and whether they are hidden. */
  kids?: number
  folded?: boolean
  onFold?: () => void
  /** Part of a selection of several chats. */
  selected?: boolean
  /** The clock, injectable for tests. */
  now?: number
}

/** A clickable session row. */
export function SessionRow({
  session,
  account,
  line,
  shortcut,
  active,
  onSelect,
  onDragStart,
  queuedAt,
  projectBranch = null,
  lastTurnEndedAt = null,
  failedChecks = 0,
  onChecks,
  sideChats = 0,
  depth = 0,
  kids = 0,
  folded = false,
  onFold,
  selected = false,
  now
}: Props) {
  const clockNow = useNow()
  const keys = useDigitText(shortcut)
  const { t, i18n } = useTranslation()
  const color = account?.color ?? '#64646c'
  const branch = session.branch ?? projectBranch
  const host = hostOf(account?.configDir)
  const state = cardState(session, line, lastTurnEndedAt, now ?? clockNow)
  const age = state.kind === 'age' ? formatAge(state.ms) : null
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected || undefined}
      draggable={onDragStart !== undefined}
      onDragStart={onDragStart}
      // Nested chats step in 14 px a level.
      style={
        depth
          ? { marginLeft: 8 + depth * 14, width: `calc(100% - ${16 + depth * 14}px)` }
          : undefined
      }
      className={cn(
        'mx-2 my-px flex w-[calc(100%-16px)] items-start gap-2.5 rounded-[7px] border border-transparent px-2.5 py-1.5 text-left',
        active ? 'border-input bg-default' : 'hover:bg-default/60',
        selected && 'border-primary/40 bg-primary/12'
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2">
          <span className={cn('truncate', session.unread && 'font-semibold')}>
            {session.unread && (
              <span
                role="img"
                aria-label={t('chatMenu.unread')}
                className="mr-1.5 inline-block h-[6px] w-[6px] rounded-full bg-primary align-[2px]"
              />
            )}
            {session.title}
            <span
              className="ml-1.5 inline-block h-[7px] w-[7px] rounded-full align-[1px]"
              style={{ background: color }}
            />
          </span>
          {session.pinned && (
            <PinIcon
              role="img"
              aria-label={t('chatMenu.pinned')}
              size={11}
              className="flex-none text-faint"
            />
          )}
          {session.keepAwake && (
            <CoffeeIcon
              role="img"
              aria-label={t('chatMenu.awake')}
              size={11}
              className="flex-none text-faint"
            />
          )}
          <MutedMark chat={session} />
          {host && <HostChip id={host} />}
          {session.originDevice && (
            <span className="flex-none rounded-full border border-input px-1.5 text-[11.5px] whitespace-nowrap text-faint">
              {t('sidebar.fromOther')}
            </span>
          )}
          {failedChecks > 0 && (
            // From the keyboard: the chat's Changes panel lists them.
            <span
              title={t('ci.chip', { n: failedChecks })}
              onClick={(e) => {
                e.stopPropagation()
                onChecks?.()
              }}
              className="flex flex-none items-center gap-0.5 rounded-full border border-red/40 bg-red/10 px-1.5 font-mono text-[11.5px] text-red"
            >
              <XIcon role="img" aria-label={t('ci.chip', { n: failedChecks })} size={10} />
              {failedChecks}
            </span>
          )}
          {sideChats > 0 && (
            <span
              role="img"
              aria-label={t('sidebar.sideChats', { count: sideChats })}
              className="flex flex-none items-center gap-0.5 font-mono text-[11.5px] text-faint"
            >
              <MessagesSquareIcon aria-hidden size={11} />
              {sideChats}
            </span>
          )}
          {kids > 0 && (
            // A click folds (from the keyboard: the chat menu's item).
            <span
              title={t('childChats.count', { n: kids })}
              onClick={(e) => {
                e.stopPropagation()
                onFold?.()
              }}
              className="flex flex-none items-center gap-0.5 rounded-full border border-input px-1.5 font-mono text-[11.5px] text-muted-foreground hover:text-foreground"
            >
              <ChevronIcon
                aria-hidden
                width={9}
                height={9}
                className={cn('transition-transform', !folded && 'rotate-90')}
              />
              {kids}
            </span>
          )}
          {queuedAt != null && (
            <span
              aria-label={t('queue.badge', { time: clock(queuedAt, i18n.language) })}
              className="flex flex-none items-center gap-1 font-mono text-[11.5px] text-primary"
            >
              <ClockIcon width={11} height={11} />
              {clock(queuedAt, i18n.language)}
            </span>
          )}
          {keys && <Kbd>{keys}</Kbd>}
          {state.kind === 'approval' && (
            <span className="flex-none text-[12px] text-attention-text">
              {t('sidebar.approval')}
            </span>
          )}
          {state.kind === 'running' && (
            <span
              role="img"
              aria-label={t('sidebar.running')}
              className="h-[7px] w-[7px] flex-none rounded-full bg-attention ring-[3px] ring-attention-soft"
            />
          )}
          {state.kind === 'done' && (
            <span className="flex-none text-[12px] text-green">{t('sidebar.done')}</span>
          )}
          {age && (
            <span className="flex-none font-mono text-[12px] text-faint">
              {t(`sidebar.age.${age.unit}`, { n: age.n })}
            </span>
          )}
        </span>
        {line?.kind === 'needs' && (
          <span className="block pr-3 text-[12.5px] text-attention-text">
            {line.asks ? t('sidebar.asks') : t('sidebar.wantsToUse', { tool: line.tool })}
          </span>
        )}
        {line?.kind === 'text' && (
          <span className="block truncate pr-3 text-[12.5px] text-muted-foreground">
            {line.text}
          </span>
        )}
        <span className="flex items-center gap-2 text-faint">
          <span className="truncate font-mono text-[12px] text-faint">
            {[branch, session.repos.join(', ') || t(`clients.${session.client}`)]
              .filter(Boolean)
              .join(' · ')}
          </span>
          {session.link && <LinkMark url={session.link} />}
        </span>
      </span>
    </button>
  )
}
