/** Search in the reviewed file's changes: how many hits there are, marked, and stepping through them. */
import { ChevronDown, ChevronUp } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { drawnLine, HIT, HITS } from '../../components/diff/find'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import type { FileDiff } from '../../lib/api'
import { pressed } from '../../lib/keyboard/shortcuts'
import { fold, positions, rangesIn } from '../chat/findMatches'

/** The hits in the changed parts, in the order they are drawn: kept parts come first. */
export function findInDiff(diff: FileDiff, query: string) {
  if (!query.trim()) {
    return []
  }
  const parts = diff.hunks.toSorted((a, b) => Number(b.kept) - Number(a.kept))
  return parts.flatMap((h, part) =>
    h.lines.flatMap((line) =>
      positions(line.text, fold(query)).map((_, nth) => ({ part, line, nth }))
    )
  )
}

/** The field; `main` holds the drawn changes. */
export function DiffFind({ diff, main }: { diff: FileDiff; main: RefObject<HTMLElement | null> }) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState(0)
  const hits = useMemo(() => findInDiff(diff, query), [diff, query])
  const index = Math.min(picked, hits.length - 1)
  // Set when the hit should be brought on screen.
  const seek = useRef(false)

  /** Marks every hit, and scrolls to the one it stands on when asked. */
  const mark = useCallback(() => {
    const parts = [...(main.current?.querySelectorAll('[data-change]') ?? [])]
    const all: Range[] = []
    let now: Range | undefined
    hits.forEach((hit, i) => {
      const root = parts[hit.part]?.querySelector('diffs-container')?.shadowRoot
      const line = root && drawnLine(root, hit.line)
      const range = line && rangesIn(line, query)[hit.nth]
      if (range) {
        all.push(range)
        now = i === index ? range : now
      }
      if (line && i === index && seek.current) {
        seek.current = false
        line.scrollIntoView?.({ block: 'center' })
      }
    })
    // Older web views have no highlights: stepping still scrolls to each hit.
    if (typeof Highlight !== 'undefined' && CSS.highlights) {
      CSS.highlights.set(HITS, new Highlight(...all))
      CSS.highlights.set(HIT, new Highlight(...(now ? [now] : [])))
    }
  }, [hits, index, main, query])

  // The diffs draw their lines again for a comment, a colour or a choice in the ⋯ menu.
  useEffect(() => {
    mark()
    const el = main.current
    if (!el || !query) {
      return
    }
    let frame = 0
    const seen = new MutationObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(watch)
    })
    /** Marks again, and follows the diffs there are now: each has its own root. */
    function watch() {
      seen.disconnect()
      const roots = [...el!.querySelectorAll('diffs-container')].flatMap((d) => d.shadowRoot ?? [])
      for (const node of [el!, ...roots]) {
        seen.observe(node, { childList: true, subtree: true })
      }
      mark()
    }
    watch()
    return () => {
      seen.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [main, mark, query])
  useEffect(
    () => () => {
      if (typeof CSS !== 'undefined') {
        CSS.highlights?.delete(HITS)
        CSS.highlights?.delete(HIT)
      }
    },
    []
  )
  useEffect(() => {
    /** The Find keys go to the field. */
    const onKey = (e: KeyboardEvent) => {
      if (pressed('find', e)) {
        e.preventDefault()
        input.current?.focus()
        input.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  /** One hit on or back, round the ends. */
  const step = (by: 1 | -1) => {
    seek.current = true
    setPicked((index + by + hits.length) % hits.length)
    if (hits.length === 1) {
      // The same hit again changes no state, so nothing would scroll.
      mark()
    }
  }
  return (
    <div role="search" className="flex items-center gap-1">
      {query.trim() && (
        <>
          <span aria-live="polite" className="text-xs text-muted-foreground tabular-nums">
            {hits.length > 0
              ? t('chat.find.count', { n: index + 1, total: hits.length })
              : t('chat.find.none')}
          </span>
          {([-1, 1] as const).map((by) => (
            <Button
              key={by}
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={hits.length === 0}
              aria-label={t(by === 1 ? 'chat.find.next' : 'chat.find.previous')}
              onClick={() => step(by)}
            >
              {by === 1 ? <ChevronDown /> : <ChevronUp />}
            </Button>
          ))}
        </>
      )}
      <Input
        ref={input}
        value={query}
        placeholder={t('review.search')}
        aria-label={t('review.search')}
        className="h-7 w-44 text-[13px]"
        onChange={(e) => {
          seek.current = true
          setPicked(0)
          setQuery(e.target.value)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing && hits.length > 0) {
            e.preventDefault()
            step(e.shiftKey ? -1 : 1)
          } else if (e.key === 'Escape' && query) {
            e.stopPropagation()
            setQuery('')
          }
        }}
      />
    </div>
  )
}
