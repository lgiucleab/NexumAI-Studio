/**
 * A terminal's find bar (Orca's terminal search, spec Phase 3 item 12): floats
 * top-right over the terminal, searches the scrollback as you type, with case,
 * whole-word and regex toggles and the match position.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { SearchAddon } from '@xterm/addon-search'
import {
  CaseSensitiveIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  RegexIcon,
  WholeWordIcon,
  XIcon
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { safeFind, searchOptions } from '../../lib/terminal/search'

/** No search yet; xterm reports index -1 past its highlight limit. */
const NO_RESULTS = { resultIndex: -1, resultCount: 0 }

/** Clears the highlights, and the selection xterm keeps on the last match. */
function clearSearch(search: SearchAddon) {
  search.clearDecorations()
  search.findNext('')
}

/** Props: the terminal's search addon (null until it loads), and how to close the bar. */
type Props = { search: SearchAddon | null; onClose: () => void; step?: { dir: 1 | -1; n: number } }

/** The open bar; the parent mounts it while find is open. `step` steps from outside (⌘G). */
export function TerminalFind({ search, onClose, step }: Props) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [wholeWord, setWholeWord] = useState(false)
  const [regex, setRegex] = useState(false)
  const [results, setResults] = useState(NO_RESULTS)
  const searched = useRef(false)

  const go = useCallback(
    (dir: 1 | -1) => {
      if (search && query) {
        const run = dir === 1 ? search.findNext.bind(search) : search.findPrevious.bind(search)
        safeFind(run, query, searchOptions({ caseSensitive, wholeWord, regex }))
      }
    },
    [search, query, caseSensitive, wholeWord, regex]
  )

  // The addon reports the count and position after each search; closing clears the highlights.
  useEffect(() => {
    if (!search) {
      return
    }
    const sub = search.onDidChangeResults(setResults)
    return () => {
      sub.dispose()
      if (searched.current) {
        clearSearch(search)
      }
    }
  }, [search])

  // Search as you type (and when a toggle changes), from the current match on.
  useEffect(() => {
    if (!search) {
      return
    }
    if (!query) {
      if (searched.current) {
        searched.current = false
        clearSearch(search)
        setResults(NO_RESULTS)
      }
      return
    }
    searched.current = true
    safeFind(
      search.findNext.bind(search),
      query,
      searchOptions({ caseSensitive, wholeWord, regex, incremental: true })
    )
  }, [search, query, caseSensitive, wholeWord, regex])

  // ⌘G / ⇧⌘G from the terminal.
  const goRef = useRef(go)
  goRef.current = go
  useEffect(() => {
    if (step?.n) {
      goRef.current(step.dir)
    }
  }, [step])

  /** Enter steps from the field; Escape closes from anywhere in the bar. */
  const onKeyDown = (e: KeyboardEvent) => {
    // Keys typed here are not the terminal's.
    e.stopPropagation()
    if (e.key === 'Escape') {
      onClose()
    } else if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
      go(e.shiftKey ? -1 : 1)
    }
  }

  const status = !query
    ? '0/0'
    : results.resultCount === 0
      ? t('terminal.find.noResults')
      : results.resultIndex === -1
        ? `${results.resultCount}+`
        : `${results.resultIndex + 1}/${results.resultCount}`

  return (
    <div
      role="search"
      onKeyDown={onKeyDown}
      className="absolute top-2 right-2 z-20 flex w-[340px] max-w-[calc(100%-16px)] items-center gap-1 rounded-lg border border-border bg-popover/95 px-2 py-1 text-popover-foreground shadow-lg backdrop-blur-sm"
    >
      <input
        // oxlint-disable-next-line jsx-a11y/no-autofocus -- the bar opens to be typed in
        autoFocus
        aria-label={t('terminal.find.label')}
        placeholder={t('terminal.find.placeholder')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="min-w-0 flex-1 border-none bg-transparent text-sm outline-none placeholder:text-muted-foreground"
      />
      <Button
        variant={caseSensitive ? 'secondary' : 'ghost'}
        size="icon-xs"
        aria-pressed={caseSensitive}
        aria-label={t('terminal.find.caseSensitive')}
        title={t('terminal.find.caseSensitive')}
        onClick={() => setCaseSensitive((v) => !v)}
      >
        <CaseSensitiveIcon size={14} />
      </Button>
      <Button
        variant={wholeWord ? 'secondary' : 'ghost'}
        size="icon-xs"
        aria-pressed={wholeWord}
        aria-label={t('terminal.find.wholeWord')}
        title={t('terminal.find.wholeWord')}
        onClick={() => setWholeWord((v) => !v)}
      >
        <WholeWordIcon size={14} />
      </Button>
      <Button
        variant={regex ? 'secondary' : 'ghost'}
        size="icon-xs"
        aria-pressed={regex}
        aria-label={t('terminal.find.regex')}
        title={t('terminal.find.regex')}
        onClick={() => setRegex((v) => !v)}
      >
        <RegexIcon size={14} />
      </Button>
      <span
        aria-live="polite"
        className="shrink-0 px-1 text-xs whitespace-nowrap text-muted-foreground tabular-nums"
      >
        {status}
      </span>
      <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t('terminal.find.previous')}
        title={t('terminal.find.previous')}
        onClick={() => go(-1)}
      >
        <ChevronUpIcon size={14} />
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t('terminal.find.next')}
        title={t('terminal.find.next')}
        onClick={() => go(1)}
      >
        <ChevronDownIcon size={14} />
      </Button>
      <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t('terminal.find.close')}
        title={t('terminal.find.close')}
        onClick={onClose}
      >
        <XIcon size={14} />
      </Button>
    </div>
  )
}
