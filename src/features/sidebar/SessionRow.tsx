/**
 * One session card in the sidebar. Line 1: its status mark (only when it means something), title
 * (bold while unread) and how long since it last did something, or the keys that open it while the
 * shortcut key is held. Line 2: what is happening in plain words (amber when it waits for an
 * answer, red after an error), then the small marks: pin, muted, host, failed checks, side chats,
 * nested chats, queued prompt, link. With nothing to say it has the agent's logo and the branch.
 * Agent, account and branch are the row's tooltip. A chat
 * nested under another is indented by `depth`.
 */
import { useEffect, type DragEvent, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { CoffeeIcon, MessagesSquareIcon, PinIcon, XIcon } from 'lucide-react'
import { ChevronIcon, ClockIcon } from '../../components/icons'
import { ClientBadge } from '../../components/ClientBadge'
import { Kbd } from '../../components/Kbd'
import { StatusGlyph } from '../../components/StatusGlyph'
import { useApp } from '../../stores/app'
import type { Account, Session } from '../../lib/api'
import { cn } from '../../lib/cn'
import { hostOf } from '../../lib/place'
import { useDigitText } from '../../lib/keyboard/shortcuts'
import { useModDown } from '../../lib/platform'
import { HostChip } from '../ssh/HostDot'
import { MutedMark } from '../notifications/MuteItems'
import { LinkMark } from '../links/LinkMark'
import { clock, DOT } from '../chat/format'
import type { sessionLine } from '../chat/transcript'
import { useBack } from '../../stores/restart'
import { cardState, formatAge, useNow } from './settled'

/** Props: the session, its account, its status line and its ⌘n number (1–9) if any. */
type Props = {
  session: Session
  account: Account | undefined
  /** Its project's name, where the list is not by project. */
  project?: string
  line: ReturnType<typeof sessionLine>
  shortcut: number | null
  active: boolean
  onSelect: (e: MouseEvent) => void
  /** Starts dragging the session onto a pane. */
  onDragStart?: (e: DragEvent) => void
  /** The earliest queued prompt's send time (Unix ms), if any. */
  queuedAt?: number | null
  /** When the session's last turn ended (Unix ms), if known. */
  lastTurnEndedAt?: number | null
  /** That turn ended in an error. */
  failed?: boolean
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
  project,
  line,
  shortcut,
  active,
  onSelect,
  onDragStart,
  queuedAt,
  lastTurnEndedAt = null,
  failed = false,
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
  const digit = useDigitText(shortcut)
  const keys = useModDown() && digit
  const { t, i18n } = useTranslation()
  const host = hostOf(account?.configDir)
  const at = now ?? clockNow
  const terminal = useApp((s) => s.titles[`cli:${session.id}`])
  // An agent in the chat's terminal says more than the chat, which waits meanwhile.
  const status =
    terminal && terminal !== 'idle'
      ? terminal
      : cardState(session, line, lastTurnEndedAt, failed, at)
  const branch = useApp((s) => {
    const git = session.originDevice ? undefined : s.git[`p:${session.projectId}`]
    return session.branch ?? (git && git !== 'loading' ? git.branch : null)
  })
  const went = useBack((s) => s[session.id])
  // As it is by now: one found working may have finished since, in front of the user.
  const back =
    went && status === 'permission'
      ? 'waits'
      : went && status === 'working'
        ? 'working'
        : went === 'done' && status === 'done'
          ? 'done'
          : null
  useEffect(() => {
    if (active && went) {
      useBack.setState({ [session.id]: undefined })
    }
  }, [active, went, session.id])
  const text = line?.kind === 'text' ? line.text : ''
  /** What is happening, in one plain line. */
  const says = back
    ? t(`sidebar.back.${back}`)
    : status === 'permission'
      ? t('sidebar.needsAnswer')
      : status === 'working'
        ? text
          ? t('sidebar.workingOn', { what: text })
          : t('sidebar.working')
        : status === 'failed'
          ? t('sidebar.failed')
          : text
  const age = formatAge(Math.max(0, at - (session.lastActivityAt ?? session.createdAt)))
  return (
    <button
      type="button"
      onClick={onSelect}
      data-chat-row
      aria-current={active || undefined}
      aria-pressed={selected || undefined}
      title={[
        t(`clients.${session.client}`),
        account?.name,
        session.repos.join(', '),
        session.branch
      ]
        .filter(Boolean)
        .join(' · ')}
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
        <span className="flex items-baseline gap-2">
          <span className={cn('min-w-0 flex-1 truncate', session.unread && 'font-semibold')}>
            {session.title}
          </span>
          {keys ? (
            <Kbd>{keys}</Kbd>
          ) : (
            <span className="flex-none text-[12px] text-faint">
              {t(`sidebar.age.${age.unit}`, { n: age.n })}
            </span>
          )}
        </span>
        <span className="flex items-center gap-2 text-[13px] text-muted-foreground">
          {project && <span className="max-w-[45%] flex-none truncate">{project}</span>}
          {project && (says || branch) && <span aria-hidden>{DOT.trim()}</span>}
          {!says && branch && (
            <span className="flex min-w-0 items-center gap-1.5">
              <ClientBadge client={session.client} size={12} />
              <span className="truncate font-mono text-[12px]">{branch}</span>
            </span>
          )}
          {says && (
            <span
              className={cn(
                'min-w-0 truncate',
                status === 'permission' && 'text-attention-text',
                status === 'failed' && !back && 'text-red-text'
              )}
            >
              {says}
            </span>
          )}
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
            <span className="flex-none rounded-full border border-input px-1.5 text-[12px] whitespace-nowrap text-faint">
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
              className="flex flex-none items-center gap-0.5 rounded-full border border-red/40 bg-red/10 px-1.5 font-mono text-[12px] text-red"
            >
              <XIcon role="img" aria-label={t('ci.chip', { n: failedChecks })} size={10} />
              {failedChecks}
            </span>
          )}
          {sideChats > 0 && (
            <span
              role="img"
              aria-label={t('sidebar.sideChats', { count: sideChats })}
              className="flex flex-none items-center gap-0.5 font-mono text-[12px] text-faint"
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
              className="flex flex-none items-center gap-0.5 rounded-full border border-input px-1.5 font-mono text-[12px] text-muted-foreground hover:text-foreground"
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
          {session.link && <LinkMark url={session.link} />}
          {queuedAt != null && (
            <span
              aria-label={t('queue.badge', { time: clock(queuedAt, i18n.language) })}
              className="flex flex-none items-center gap-1 font-mono text-[12px] text-primary"
            >
              <ClockIcon width={11} height={11} />
              {clock(queuedAt, i18n.language)}
            </span>
          )}
        </span>
      </span>
      {/* First to the eye, last to a screen reader: the title names the row. */}
      <span className="order-first flex h-[1lh] flex-none items-center">
        <StatusGlyph status={status} unread={session.unread} />
      </span>
    </button>
  )
}
