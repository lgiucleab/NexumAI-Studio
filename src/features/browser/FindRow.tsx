/**
 * Find on page: a row over the page (a native view would hide a floating bar) that marks
 * every hit as you type and steps through them.
 * Behaviour ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { ChevronDownIcon, ChevronUpIcon, SearchIcon, XIcon } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { browserFind, type ApiError, type BrowserFound } from '../../lib/api'
import { toastError } from '../../lib/toast'

/** How long typing must pause before the page is searched. */
const PAUSE_MS = 150

/** The find row of tab `tab`, whose page is at `url`; `asked` counts the presses of its key. */
export function FindRow(props: { tab: string; url: string; asked: number; onClose: () => void }) {
  const { tab, url, asked, onClose } = props
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<BrowserFound | null>(null)
  /** The newest search: an older one's late answer is dropped. */
  const newest = useRef(0)

  /** Looks for `query`, at hit `at` or the first in view. */
  const look = useCallback(
    (at: number | null) => {
      const mine = ++newest.current
      browserFind(tab, query, at).then(
        (f) => mine === newest.current && setFound(f),
        (e: ApiError) => toastError(e)
      )
    },
    [tab, query]
  )

  // Asked for again while open: back to the field, its text selected.
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [asked])

  // Typing searches, and so does another page (its marks went with the old one).
  useEffect(() => {
    if (!query) {
      return
    }
    const wait = setTimeout(() => look(null), PAUSE_MS)
    return () => clearTimeout(wait)
  }, [look, query, url])

  // Closed, or emptied: the marks go.
  const empty = !query
  useEffect(() => {
    if (!empty) {
      return () => void browserFind(tab, '', null).catch(() => {})
    }
  }, [tab, empty])

  /** Goes `by` hits on, round the ends; with none, looks again. */
  function step(by: 1 | -1) {
    if (query) {
      look(found?.total ? (found.at + by + found.total) % found.total : null)
    }
  }

  const shown = query ? found : null
  const button = { size: 'icon-xs', variant: 'ghost', disabled: !shown?.total } as const
  return (
    <div
      role="search"
      className="flex items-center gap-1 border-b border-border px-2 py-1"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onClose()
        }
      }}
    >
      <SearchIcon aria-hidden className="size-3.5 flex-none text-faint" />
      <input
        ref={input}
        aria-label={t('browser.find')}
        placeholder={t('browser.find')}
        value={query}
        maxLength={200}
        spellCheck={false}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            step(e.shiftKey ? -1 : 1)
          }
        }}
        className="min-w-0 flex-1 bg-transparent px-1 text-[12.5px] text-foreground outline-none"
      />
      <span aria-live="polite" className="flex-none px-1 text-[12px] text-muted-foreground">
        {shown &&
          (shown.total
            ? t('pdf.matches', { current: shown.at + 1, total: shown.total })
            : t('pdf.noMatches'))}
      </span>
      <Button {...button} aria-label={t('pdf.previous')} onClick={() => step(-1)}>
        <ChevronUpIcon />
      </Button>
      <Button {...button} aria-label={t('pdf.next')} onClick={() => step(1)}>
        <ChevronDownIcon />
      </Button>
      <Button size="icon-xs" variant="ghost" aria-label={t('pdf.closeFind')} onClick={onClose}>
        <XIcon />
      </Button>
    </div>
  )
}
