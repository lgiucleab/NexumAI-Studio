/**
 * The scrolling list of chat items. It follows new output while the user is
 * at the bottom, and stays put when they have scrolled up to read. A message
 * sent here rises into place and the chat glides so it sits near the top,
 * with room below for the reply to grow into (no jumps while it streams).
 * A side chat's answers can carry "Send to main chat". Long chats are windowed: only the rows
 * near the viewport are in the DOM.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { useTranslation } from 'react-i18next'
import { VirtualizedList } from '../../components/ui/virtualized-list'
import type { ClientKind } from '../../lib/api'
import { useChatPrefs } from '../../lib/chat-prefs'
import { cn } from '../../lib/cn'
import { ChangedFiles } from './ChangedFiles'
import { Divider, TerminalDivider } from './Dividers'
import { FindBar } from './FindBar'
import { Answer, AnswerActions, MaybeUnread } from './MessageParts'
import { MessageRail } from './MessageRail'
import { PermissionCard } from './PermissionCard'
import { RESTART_PROMPT } from './restartPrompt'
import { TurnFooter } from './TurnFooter'
import type { Item } from './transcript'
import type { Find } from './useFindKey'
import { UserBubble } from './UserBubble'
import { WorkedFold } from './WorkedFold'
import { prefersReducedMotion } from '../../lib/lumesec/motion'

/** How close to the bottom (px) still counts as "following". */
const STICK_PX = 40
/** The list's top and bottom padding (px): `pt-[18px]`, and `pb-[6px]` plus the last row's 12px gap. */
const PAD = 18
/** How long the glide to a sent message takes (ms); scroll events in it are not the user's. */
const GLIDE_MS = 450
/** A chat row's height (px) before it is measured; most rows are a paragraph or two. */
const ROW_ESTIMATE = 120

/** A row's key; module-level so the windowed list sees the same function every render. */
const itemKey = (item: Item) => item.key

/** Props: the items to show and what a permission answer calls. */
type Props = {
  items: Item[]
  client: ClientKind
  /** An event index to scroll to and mark once it is shown (a search hit). */
  jumpTo?: number
  /** Called once the jump happened. */
  onJumped?: () => void
  /** Opens the Changes view; without it the changed-files card has no "Open diff". */
  onOpenDiff?: () => void
  /** A side chat's "Send to main chat" under each answer; absent = no such button. */
  onSendText?: (text: string) => void
  /** Tighter side padding, for the right panel. */
  compact?: boolean
  /** A reply is running: the last answer streams, and changed-files cards wait. */
  running?: boolean
  /** Undo for the changed-files cards; absent = no Undo. */
  onUndo?: (diffs: { path: string; unified: string }[]) => Promise<void>
  /** "Rewind to here" on a sent message, given its item key; absent = none can be. */
  onRewind?: (key: string) => void
  /** "Fork from this response" under a finished turn's last answer, given its item key. */
  onFork?: (key: string) => void
  /** Answers a message, the user's own or the agent's; absent = no Reply. */
  onReply?: (message: { own: boolean; text: string }) => void
  /** Sends a message again that the agent may not have read; absent = it can't be here. */
  onSendAgain?: (message: Extract<Item, { kind: 'user' }>) => void
  /** Sends the last message again after its reply failed; absent = something else says what to do. */
  onTryAgain?: (message: Extract<Item, { kind: 'user' }>) => void
  /** Draws an MCP App's page; absent = this place shows none (the phone, side chats). */
  renderApp?: (app: Extract<Item, { kind: 'app' }>) => ReactNode
  /** Find in chat (⌘F); absent = this chat has none. */
  find?: Find
} & Pick<Parameters<typeof PermissionCard>[0], 'onAnswer' | 'onPlan'>

/** One item. */
function Entry({
  item,
  client,
  onAnswer,
  onPlan,
  onOpenDiff,
  onSendText,
  onUndo,
  onRewind,
  onFork,
  onReply,
  onSendAgain,
  retry,
  renderApp,
  live,
  last,
  rise
}: {
  item: Item
  live: boolean
  last: boolean
  rise: boolean
  /** On the failed reply that can be asked for again. */
  retry?: () => void
} & Omit<Props, 'items' | 'find' | 'onTryAgain'>) {
  const { t } = useTranslation()
  const toolDetail = useChatPrefs((s) => s.toolDetail)
  switch (item.kind) {
    case 'user':
      if (item.text === RESTART_PROMPT) {
        return <Divider>{t('restart.asked')}</Divider>
      }
      return (
        <UserBubble
          text={item.text}
          attachments={item.attachments}
          rise={rise}
          onRewind={onRewind && (() => onRewind(item.key))}
          onReply={onReply && (() => onReply({ own: true, text: item.text }))}
          above={
            item.from && (
              <span className="mb-0.5 text-[12px] text-primary">
                {t('teams.from', { role: t(`teams.roles.${item.from}`) })}
              </span>
            )
          }
          below={
            item.unread && <MaybeUnread onSendAgain={onSendAgain && (() => onSendAgain(item))} />
          }
        />
      )
    case 'putBack':
      return <Divider>{t('chat.putBack', { count: item.count })}</Divider>
    case 'text':
      // The agent's answer is plain text; only the user's messages keep a bubble.
      return (
        <div className={cn('group/answer', !onSendText && 'max-w-[78%]')}>
          <Answer text={item.text} live={live} />
          {onSendText && (
            <button
              type="button"
              onClick={() => onSendText(item.text)}
              className="mt-1 rounded-md border border-input px-2 py-0.5 text-[13px] text-muted-foreground hover:bg-default hover:text-foreground"
            >
              {t('sidechat.sendToMain')}
            </button>
          )}
          {last && (
            <AnswerActions
              text={item.text}
              onReply={onReply && (() => onReply({ own: false, text: item.text }))}
              onFork={onFork && (() => onFork(item.key))}
            />
          )}
        </div>
      )
    case 'worked':
      return <WorkedFold item={item} />
    case 'app':
      return renderApp?.(item) ?? null
    case 'changes':
      return <ChangedFiles item={item} onOpenDiff={onOpenDiff} onUndo={onUndo} />
    case 'permission':
      return <PermissionCard item={item} client={client} onAnswer={onAnswer} onPlan={onPlan} />
    case 'turn':
      // A fold has its own turn's line inside; a failed turn says so here too.
      return item.folded && !item.isError && toolDetail !== 'hidden' ? null : (
        <TurnFooter
          item={toolDetail === 'hidden' ? { ...item, folded: false } : item}
          onRetry={retry}
        />
      )
    case 'notice':
      return <div className="text-[13px] text-caution select-text">{item.text}</div>
    case 'resumed':
      return (
        <Divider>
          {item.model ? t('chat.resumedModel', { model: item.model }) : t('chat.resumed')}
        </Divider>
      )
    case 'switched':
      return (
        <Divider>
          {item.left === null
            ? t('limit.using', { account: item.account })
            : t('limit.usingLeft', { account: item.account, n: Math.round(item.left) })}
        </Divider>
      )
    case 'cliView':
      return <TerminalDivider view={item} client={client} />
    case 'cliBack':
      return <Divider>{t('chat.terminal.back')}</Divider>
  }
}

/** The scrolling chat. */
export function ChatTranscript({
  items,
  client,
  onAnswer,
  onPlan,
  jumpTo,
  onJumped,
  onOpenDiff,
  onSendText,
  compact,
  running = false,
  onUndo,
  onRewind,
  onFork,
  onReply,
  onSendAgain,
  onTryAgain,
  renderApp,
  find
}: Props) {
  const { t } = useTranslation()
  const box = useRef<HTMLDivElement>(null)
  // The scroller as state too: the windowed list needs it once it is attached.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const attach = useCallback((el: HTMLDivElement | null) => {
    box.current = el
    setScroller(el)
  }, [])
  const content = useRef<HTMLDivElement>(null)
  const spacer = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  // Until when the glide to a sent message runs.
  const gliding = useRef(0)
  // The message sent in this view that sits near the top, and the keys seen last render.
  const [pinned, setPinned] = useState<string | null>(null)
  const seen = useRef<Set<string> | null>(null)
  const [risen, setRisen] = useState<string | null>(null)

  // A send adds exactly one new item, a user message; a history load adds many at once.
  useLayoutEffect(() => {
    const before = seen.current
    seen.current = new Set(items.map((i) => i.key))
    if (!before) {
      return
    }
    const added = items.filter((i) => !before.has(i.key))
    if (added.length === 1 && added[0].kind === 'user') {
      setRisen(added[0].key)
      setPinned(added[0].key)
    }
  }, [items])

  /** Sizes the room below the pinned message, then follows the bottom if the user is there. */
  const settle = useCallback(() => {
    const el = box.current
    if (!el) {
      return
    }
    const pin = pinned ? el.querySelector<HTMLElement>(`[data-key="${pinned}"]`) : null
    if (spacer.current) {
      // Rects, not offsets: a windowed row is placed by a transform, which offsetTop ignores.
      const used =
        pin && content.current
          ? content.current.getBoundingClientRect().bottom - pin.getBoundingClientRect().top
          : 0
      spacer.current.style.height = pin
        ? `${Math.max(0, el.clientHeight - 2 * PAD - used)}px`
        : '0px'
    }
    if (following.current && Date.now() > gliding.current) {
      el.scrollTop = el.scrollHeight
    }
  }, [pinned])

  useLayoutEffect(settle, [items, settle])

  // A new pin: glide so the sent message sits near the top.
  useLayoutEffect(() => {
    const el = box.current
    if (!pinned || !el) {
      return
    }
    following.current = true
    gliding.current = Date.now() + GLIDE_MS
    if (el.scrollTo) {
      el.scrollTo({ top: el.scrollHeight, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
    } else {
      el.scrollTop = el.scrollHeight
    }
  }, [pinned])

  // Text that grows between item changes (a paced answer, a resize) settles too.
  useEffect(() => {
    if (!content.current || !box.current || typeof ResizeObserver === 'undefined') {
      return
    }
    const ro = new ResizeObserver(settle)
    ro.observe(content.current)
    ro.observe(box.current)
    return () => ro.disconnect()
  }, [settle])

  // A jump (from a search hit): the item holding that event is the last one
  // starting at or before it, since consecutive replies merge into one item.
  // Its key goes to the windowed list, which mounts that row even far outside the window.
  const [jumpKey, setJumpKey] = useState<string | undefined>()
  // The row of the find bar's current hit, drawn even far outside the window.
  const [foundKey, setFoundKey] = useState<string | undefined>()
  const finding = !!find?.asked
  /** Has a found row drawn; the bar scrolls to the hit itself. */
  const drawFound = useCallback((key: string) => {
    following.current = false
    setFoundKey(key)
  }, [])
  /** Goes to a message picked in the rail. */
  const goTo = useCallback((key: string) => {
    following.current = false
    setJumpKey(key)
  }, [])
  useLayoutEffect(() => {
    if (jumpTo === undefined) {
      return
    }
    const target = items.findLast((i) => Number(i.key) <= jumpTo)
    // No such item yet: the history is still loading.
    if (!target) {
      return
    }
    following.current = false
    setJumpKey(target.key)
  }, [items, jumpTo])

  // The target row's ref: it runs when the windowed list mounts that row (perhaps a render or
  // two later, inside the list), then centres it and marks it on the element for a moment.
  const jumped = useRef<string | undefined>(undefined)
  const unmark = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const landJump = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el || !jumpKey || jumped.current === jumpKey) {
        return
      }
      jumped.current = jumpKey
      el.scrollIntoView({ block: 'center' })
      el.setAttribute('data-jumped', '')
      onJumped?.()
      clearTimeout(unmark.current)
      unmark.current = setTimeout(() => {
        el.removeAttribute('data-jumped')
        // Another jump may have started since.
        if (jumped.current === jumpKey) {
          jumped.current = undefined
        }
        setJumpKey((now) => (now === jumpKey ? undefined : now))
      }, 2000)
    },
    [jumpKey, onJumped]
  )
  useEffect(() => () => clearTimeout(unmark.current), [])

  // While a reply runs: the last answer after the last message is live, and the
  // changed-files cards wait until all work (background follow-ups too) is done.
  // Memoized: the windowed list needs the same rows array until the items change.
  // A failed last reply, and the message it was for.
  const end = items.findLast((i) => i.kind === 'turn' || i.kind === 'user')
  const failed = !running && onTryAgain && end?.kind === 'turn' && end.isError ? end : undefined
  const asked = failed && items.findLast((i) => i.kind === 'user')
  const { shown, liveKey, last } = useMemo(() => {
    let lastUser = -1
    let lastText = -1
    // Each finished turn's last answer: the ones with actions under them.
    const ends = new Set<string>()
    let answer: string | undefined
    items.forEach((i, n) => {
      if (i.kind === 'user') {
        lastUser = n
      }
      if (i.kind === 'text') {
        answer = i.key
      } else if (answer && (i.kind === 'user' || i.kind === 'turn')) {
        ends.add(answer)
        answer = undefined
      }
      if (running && i.kind === 'text') {
        lastText = n
      }
    })
    const now = running ? items[lastText]?.key : undefined
    if (answer && !running) {
      ends.add(answer)
    }
    if (now && lastText > lastUser) {
      ends.delete(now)
    }
    return {
      last: ends,
      shown: items.filter((i, n) => !(running && i.kind === 'changes' && n > lastUser)),
      liveKey: lastText > lastUser ? now : undefined
    }
  }, [items, running])
  const tail = items.at(-1)
  const thinking = running && (!tail || tail.kind === 'user')

  return (
    // The rail and the find box stay put over the scrolling chat.
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        ref={attach}
        onScroll={(e) => {
          if (Date.now() < gliding.current) {
            return
          }
          const el = e.currentTarget
          following.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_PX
        }}
        className={cn(
          // 6px below: each row carries its own 12px gap underneath (a windowed row can't share a gap).
          'relative flex min-h-0 flex-1 flex-col overflow-y-auto pt-[18px] pb-[6px]',
          compact ? 'px-3.5' : 'px-[22px]'
        )}
      >
        <div ref={content} className="relative flex flex-col">
          <VirtualizedList
            rows={shown}
            getRowKey={itemKey}
            scrollElement={scroller}
            estimateRowHeightPx={ROW_ESTIMATE}
            activeRowKey={jumpKey ?? (finding ? foundKey : undefined)}
            revealActiveRowOnKeyChangeOnly
            renderRow={(item) => (
              <div
                key={item.key}
                ref={item.key === jumpKey ? landJump : undefined}
                data-key={item.key}
                // Capped and centred so a full-screen chat reads like a column, not a wall.
                className="mx-auto mb-3 flex w-full max-w-(--chat-content-max-width) flex-col rounded-xl transition-shadow data-jumped:ring-2 data-jumped:ring-primary/60"
              >
                <Entry
                  item={item}
                  client={client}
                  onAnswer={onAnswer}
                  onPlan={onPlan}
                  onOpenDiff={onOpenDiff}
                  onSendText={onSendText}
                  onUndo={onUndo}
                  onRewind={running ? undefined : onRewind}
                  onFork={onFork}
                  onReply={onReply}
                  onSendAgain={onSendAgain}
                  retry={
                    failed && asked && item.key === failed.key
                      ? () => onTryAgain?.(asked)
                      : undefined
                  }
                  renderApp={renderApp}
                  live={item.key === liveKey}
                  last={last.has(item.key)}
                  rise={item.key === risen}
                />
              </div>
            )}
          />
          {thinking && (
            <div className="mx-auto w-full max-w-(--chat-content-max-width)">
              <span className="shimmer text-[14px]">{t('chat.thinking')}</span>
            </div>
          )}
        </div>
        <div ref={spacer} aria-hidden className="flex-none" />
      </div>
      <MessageRail items={items} scroller={scroller} goTo={goTo} />
      {find && finding && <FindBar items={shown} box={box} mount={drawFound} find={find} />}
    </div>
  )
}
