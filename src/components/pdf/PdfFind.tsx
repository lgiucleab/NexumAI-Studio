/**
 * The PDF viewer's find bar: sends pdf.js's `find` events and shows its match count.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { useEffect, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { EventBus } from 'pdfjs-dist/web/pdf_viewer.mjs'

/** The counts pdf.js reports with its find events. */
type MatchesEvent = { matchesCount?: { current: number; total: number } }

/** The bar, shown at the viewer's top right while `open`. */
export function PdfFind({
  open,
  onClose,
  bus
}: {
  open: boolean
  onClose: () => void
  bus: RefObject<EventBus | null>
}) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState({ current: 0, total: 0 })
  const text = query.trim()

  /** Asks pdf.js to search: `''` for a new query, `'again'` to step. */
  const find = (type: '' | 'again', findPrevious = false) =>
    bus.current?.dispatch('find', {
      source: null,
      type,
      query: text,
      highlightAll: true,
      caseSensitive: false,
      entireWord: false,
      findPrevious
    })

  // Subscribe before searching: pdf.js can report cached counts at once.
  useEffect(() => {
    const events = bus.current
    if (!events || !open) {
      return
    }
    const onCount = ({ matchesCount }: MatchesEvent) =>
      matchesCount && setMatches({ current: matchesCount.current, total: matchesCount.total })
    events.on('updatefindmatchescount', onCount)
    // Steps and searches with no result report on the control-state event.
    events.on('updatefindcontrolstate', onCount)
    return () => {
      events.off('updatefindmatchescount', onCount)
      events.off('updatefindcontrolstate', onCount)
    }
  }, [bus, open])

  useEffect(() => {
    if (!open) {
      return
    }
    if (text) {
      find('')
    } else {
      bus.current?.dispatch('findbarclose', { source: null })
      setMatches({ current: 0, total: 0 })
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `find` reads `text`, listed
  }, [text, open])

  if (!open) {
    return null
  }
  const button =
    'grid size-6 flex-none place-items-center rounded text-muted-foreground hover:bg-accent-soft hover:text-foreground'
  return (
    <div
      className="absolute top-2 right-2 z-10 flex w-[300px] max-w-[calc(100%-16px)] items-center gap-1 rounded-lg border bg-background/95 px-2 py-1 text-[13px] shadow-lg backdrop-blur-sm"
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') {
          onClose()
        }
      }}
    >
      <input
        // oxlint-disable-next-line jsx-a11y/no-autofocus -- the bar opens to be typed in
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && text && find('again', e.shiftKey)}
        placeholder={t('pdf.findPlaceholder')}
        aria-label={t('pdf.find')}
        className="min-w-0 flex-1 bg-transparent outline-none"
      />
      {text && (
        <span className="shrink-0 text-[12px] text-muted-foreground tabular-nums">
          {matches.total > 0 ? t('pdf.matches', matches) : t('pdf.noMatches')}
        </span>
      )}
      <button
        type="button"
        className={button}
        aria-label={t('pdf.previous')}
        disabled={!text}
        onClick={() => find('again', true)}
      >
        <ChevronUp size={14} />
      </button>
      <button
        type="button"
        className={button}
        aria-label={t('pdf.next')}
        disabled={!text}
        onClick={() => find('again')}
      >
        <ChevronDown size={14} />
      </button>
      <button type="button" className={button} aria-label={t('pdf.closeFind')} onClick={onClose}>
        <X size={14} />
      </button>
    </div>
  )
}
