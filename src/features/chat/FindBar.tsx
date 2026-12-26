/**
 * The chat's find bar (Phase 4 §6.2.7): top right over the messages, it searches the whole
 * history as you type, marks every hit on screen and steps through them.
 * Behaviour ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { findMatches, rangesIn } from './findMatches'
import type { Item } from './transcript'
import type { Find } from './useFindKey'

/** The names of the two CSS highlights (index.css). */
const ALL = 'chat-find'
const ACTIVE = 'chat-find-active'
/** What each open bar marks: highlights belong to the page, and a split shows two chats. */
const drawn = new Map<object, { all: Range[]; now: Range[] }>()

/** Marks what every open bar found. */
function paint() {
  // Older web views have no highlights: stepping still scrolls to each hit.
  if (typeof Highlight === 'undefined' || !CSS.highlights) {
    return
  }
  const bars = [...drawn.values()]
  CSS.highlights.set(ALL, new Highlight(...bars.flatMap((b) => b.all)))
  CSS.highlights.set(ACTIVE, new Highlight(...bars.flatMap((b) => b.now)))
}

/** Props: the chat's items, its scroller, how to have a row drawn even far outside the window,
 * and how the bar was asked for and closes. */
type Props = {
  items: readonly Item[]
  box: React.RefObject<HTMLDivElement | null>
  mount: (key: string) => void
  find: Find
}

/** The open bar. */
export function FindBar({ items, box, mount, find }: Props) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const matches = useMemo(() => findMatches(items, query), [items, query])
  const [picked, setPicked] = useState(0)
  const index = Math.min(picked, matches.length - 1)
  const active = matches[index]
  // Set when the active hit should be brought on screen, once its row is there.
  const seek = useRef(false)

  // Asked for again while open: back to the field, its text selected.
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [find.asked])

  /** Marks the hits in the rows that are drawn, and scrolls to the active one when asked. */
  const mark = useCallback(() => {
    const el = box.current
    if (!el) {
      return
    }
    const all: Range[] = []
    let now: Range | undefined
    for (const key of new Set(matches.map((m) => m.key))) {
      const row = el.querySelector(`[data-key="${key}"]`)
      const ranges = row ? rangesIn(row, query) : []
      all.push(...ranges)
      if (row && key === active?.key) {
        now = ranges[Math.min(active.nth, ranges.length - 1)]
        if (seek.current) {
          seek.current = false
          // A hit that isn't drawn (in a link's address) still shows its row.
          const at = (now ?? row).getBoundingClientRect()
          const frame = el.getBoundingClientRect()
          el.scrollTop += at.top + at.height / 2 - (frame.top + frame.height / 2)
        }
      }
    }
    drawn.set(input, { all, now: now ? [now] : [] })
    paint()
  }, [active, box, matches, query])

  // Rows come and go while scrolling and streaming, so the marks follow the page.
  useEffect(() => {
    mark()
    const el = box.current
    if (!el || !query) {
      return
    }
    let frame = 0
    const seen = new MutationObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(mark)
    })
    seen.observe(el, { childList: true, characterData: true, subtree: true })
    return () => {
      seen.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [box, mark, query])
  useEffect(
    () => () => {
      drawn.delete(input)
      paint()
    },
    []
  )

  /** Makes hit `next` of `list` the active one and brings it on screen. */
  function show(next: number, list = matches) {
    const match = list[next]
    if (!match) {
      return
    }
    seek.current = true
    setPicked(next)
    mount(match.key)
    // The same hit again changes no state, so nothing would redraw.
    if (list === matches && next === index) {
      mark()
    }
  }

  /** Searches for `text`, starting at the first hit from what is on screen on. */
  function search(text: string) {
    setQuery(text)
    const list = findMatches(items, text)
    const el = box.current
    const top = el?.getBoundingClientRect().top ?? 0
    const row = Array.from(el?.querySelectorAll<HTMLElement>('[data-key]') ?? []).find(
      (r) => r.getBoundingClientRect().bottom > top
    )
    // Keys are event numbers, so they are in order.
    const from = list.findIndex((m) => Number.parseInt(m.key) >= Number(row?.dataset.key ?? 0))
    show(Math.max(0, from), list)
  }

  /** One hit on or back, around the ends. */
  const step = (by: 1 | -1) => show((index + by + matches.length) % matches.length)

  return (
    <div
      role="search"
      className="absolute top-2 right-4 z-20 flex w-[340px] max-w-[calc(100%-2rem)] items-center gap-1 rounded-lg border border-border bg-popover/95 py-1 pr-1 pl-2.5 text-popover-foreground shadow-lg backdrop-blur-sm"
      data-esc
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
          e.preventDefault()
          e.stopPropagation()
          find.close()
        }
      }}
    >
      <Search aria-hidden className="size-3.5 flex-none text-muted-foreground" />
      <input
        ref={input}
        value={query}
        onChange={(e) => search(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            step(e.shiftKey ? -1 : 1)
          }
        }}
        placeholder={t('chat.find.label')}
        aria-label={t('chat.find.label')}
        className="min-w-0 flex-1 bg-transparent px-1 text-[13px] outline-none placeholder:text-faint"
      />
      <span
        aria-live="polite"
        className="flex-none px-1 text-xs text-muted-foreground tabular-nums"
      >
        {query.trim() &&
          (matches.length > 0
            ? t('chat.find.count', { n: index + 1, total: matches.length })
            : t('chat.find.none'))}
      </span>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t('chat.find.previous')}
        disabled={matches.length === 0}
        onClick={() => step(-1)}
      >
        <ChevronUp />
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t('chat.find.next')}
        disabled={matches.length === 0}
        onClick={() => step(1)}
      >
        <ChevronDown />
      </Button>
      <Button variant="ghost" size="icon-xs" aria-label={t('chat.find.close')} onClick={find.close}>
        <X />
      </Button>
    </div>
  )
}
