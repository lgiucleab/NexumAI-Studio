/**
 * The message rail (Phase 4 §6.2.7): one mark per message you sent, at the right of the chat.
 * Pointing at a mark shows the message and the start of its answer; a click goes there.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '../../components/ui/hover-card'
import { cn } from '../../lib/cn'
import { quoteOf } from './reply'
import { RESTART_PROMPT } from './restartPrompt'
import type { Item } from './transcript'

/** A mark's height (px), and the share of the chat's height all of them may take. */
const PITCH = 11
const SHARE = 0.7
/** Narrower chats (px) have no room for the rail's cards. */
const MIN_WIDTH = 512
/** How long the chat rests before the rail reads where it stands (ms). */
const IDLE_MS = 120

/** One sent message: its item key, its words and the start of its answer. */
type Mark = { key: string; text: string; answer: string }

/** The first words of an answer, without the most common Markdown signs. */
const opening = (text: string) => text.slice(0, 300).replace(/[*_`#>|]+/g, '')

/** The chat's sent messages. */
function marksOf(items: readonly Item[]): Mark[] {
  const marks: Mark[] = []
  for (const item of items) {
    const now = marks.at(-1)
    if (item.kind === 'user' && item.text !== RESTART_PROMPT) {
      const text = quoteOf(item.text)?.rest || item.text
      const files = item.attachments.map((a) => a.name).join(', ')
      marks.push({ key: item.key, text: text.trim() || files, answer: '' })
    } else if (item.kind === 'text' && now && !now.answer) {
      now.answer = opening(item.text)
    }
  }
  return marks
}

/** At most `max` marks, spread evenly, always with the first and the last. */
export function sample<T>(marks: readonly T[], max: number): readonly T[] {
  if (marks.length <= max) {
    return marks
  }
  return Array.from(
    { length: max },
    (_, i) => marks[Math.round((i * (marks.length - 1)) / (max - 1))]
  )
}

/** Props: the chat's items, its scroller, and what goes to a message. */
type Props = {
  items: readonly Item[]
  scroller: HTMLDivElement | null
  goTo: (key: string) => void
}

/** The rail; nothing for one message or in a narrow chat. */
export function MessageRail({ items, scroller, goTo }: Props) {
  const { t } = useTranslation()
  const all = useMemo(() => marksOf(items), [items])
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [current, setCurrent] = useState<string | null>(null)
  const [focused, setFocused] = useState<string | null>(null)

  useEffect(() => {
    if (!scroller) {
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    /** Finds the message whose turn is at the top of the chat (the last one at the bottom). */
    const read = () => {
      setSize({ width: scroller.clientWidth, height: scroller.clientHeight })
      const atEnd = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 40
      const top = scroller.getBoundingClientRect().top
      const row = Array.from(scroller.querySelectorAll<HTMLElement>('[data-key]')).find(
        (r) => r.getBoundingClientRect().bottom > top
      )
      // Keys are event numbers, so they are in order.
      const at = atEnd || !row ? Infinity : Number.parseInt(row.dataset.key ?? '')
      setCurrent((all.findLast((m) => Number.parseInt(m.key) <= at) ?? all[0])?.key ?? null)
    }
    const later = () => {
      clearTimeout(timer)
      timer = setTimeout(read, IDLE_MS)
    }
    read()
    scroller.addEventListener('scroll', later, { passive: true })
    const resized = new ResizeObserver(later)
    resized.observe(scroller)
    return () => {
      clearTimeout(timer)
      scroller.removeEventListener('scroll', later)
      resized.disconnect()
    }
  }, [scroller, all])

  const marks = sample(all, Math.max(3, Math.floor((size.height * SHARE) / PITCH)))
  if (all.length < 2 || size.width < MIN_WIDTH) {
    return null
  }
  // One tab stop for the whole rail; the arrows walk it from there.
  const stop =
    marks.find((m) => m.key === focused) ??
    marks.findLast((m) => Number.parseInt(m.key) <= Number.parseInt(current ?? '0')) ??
    marks[0]
  return (
    <div
      role="toolbar"
      aria-orientation="vertical"
      aria-label={t('chat.rail.label')}
      onKeyDown={(e) => {
        const at = marks.indexOf(stop)
        const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: marks.length - 1 }[e.key]
        if (to === undefined) {
          return
        }
        e.preventDefault()
        e.currentTarget.querySelectorAll('button')[to]?.focus()
      }}
      onWheel={(e) => scroller?.scrollBy({ top: e.deltaY })}
      className="group/rail absolute top-1/2 right-2.5 z-10 flex w-6 -translate-y-1/2 flex-col"
    >
      {marks.map((m) => (
        <HoverCard key={m.key} openDelay={0} closeDelay={60}>
          <HoverCardTrigger asChild>
            <button
              type="button"
              tabIndex={m === stop ? 0 : -1}
              aria-current={m === stop && !focused ? 'true' : undefined}
              aria-label={t('chat.rail.goTo', { text: m.text.slice(0, 80) })}
              onFocus={() => setFocused(m.key)}
              onBlur={() => setFocused(null)}
              onClick={() => goTo(m.key)}
              className="flex w-full items-center justify-end rounded-sm py-[4.5px] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <span
                aria-hidden
                className={cn(
                  'h-[2px] rounded-full transition-[width,background-color] duration-150 ease-out motion-reduce:transition-none',
                  m === stop
                    ? 'w-3.5 bg-foreground/60 group-hover/rail:w-5 group-hover/rail:bg-foreground'
                    : 'w-2 bg-foreground/25 group-hover/rail:w-3 group-hover/rail:bg-foreground/50'
                )}
              />
            </button>
          </HoverCardTrigger>
          <HoverCardContent side="left" sideOffset={8} className="w-72 p-3">
            <p className="line-clamp-2 text-xs leading-snug text-foreground">{m.text}</p>
            {m.answer && (
              <p className="mt-1 line-clamp-3 text-xs leading-snug text-muted-foreground">
                {m.answer}
              </p>
            )}
          </HoverCardContent>
        </HoverCard>
      ))}
    </div>
  )
}
