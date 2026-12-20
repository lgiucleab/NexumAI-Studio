/**
 * Settings search (Orca's, spec Phase 3 item 13): the box at the top of the
 * section list, and the results that replace the list while it holds text.
 * Each result names its setting, matched letters in bold, and its section;
 * ↑ ↓ move through them without leaving the box, Enter or a click opens one.
 */
import { SearchIcon, SearchXIcon, XIcon } from 'lucide-react'
import { useEffect, useRef, type KeyboardEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { cn } from '../../lib/cn'
import { matchRanges } from './search/search'
import type { SettingsResult } from './search/results'

/** The search box: a combobox over the results list. */
export function SearchBox(p: {
  inputRef: RefObject<HTMLInputElement | null>
  query: string
  onQuery: (q: string) => void
  activeId: string | undefined
  onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void
}) {
  const { t } = useTranslation()
  return (
    <label className="relative mb-1.5 flex items-center gap-2 rounded-md bg-surface-secondary px-2.5 py-1.5 text-faint">
      <SearchIcon aria-hidden size={14} />
      <input
        ref={p.inputRef}
        value={p.query}
        onChange={(e) => p.onQuery(e.target.value)}
        onKeyDown={p.onKeyDown}
        placeholder={t('settings.search')}
        aria-label={t('settings.search')}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={p.query.trim() !== ''}
        aria-controls={p.query.trim() ? 'settings-results' : undefined}
        aria-activedescendant={p.activeId}
        className="min-w-0 flex-1 bg-transparent text-[14px] text-foreground outline-none placeholder:text-faint"
      />
      {p.query && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={t('settings.clearSearch')}
          // Keep focus in the box.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            p.onQuery('')
            p.inputRef.current?.focus()
          }}
        >
          <XIcon size={13} />
        </Button>
      )}
    </label>
  )
}

/** The Enter key's glyph (a symbol, not language). */
const ENTER_KEY = '↵'

/** `text` with the ranges `query` matched in bold. */
function Highlighted({ text, query }: { text: string; query: string }) {
  let at = 0
  const parts: React.ReactNode[] = []
  for (const [start, end] of matchRanges(text, query)) {
    parts.push(text.slice(at, start), <mark key={start}>{text.slice(start, end)}</mark>)
    at = end
  }
  parts.push(text.slice(at))
  return <>{parts}</>
}

/** The results list, or "No settings match" with a way back. */
export function SearchResults(p: {
  query: string
  results: SettingsResult[]
  hidden: number
  selected: number
  sectionName: (r: SettingsResult) => string
  icon: (r: SettingsResult) => React.ReactNode
  onOpen: (r: SettingsResult) => void
  onClear: () => void
}) {
  const { t } = useTranslation()
  const current = useRef<HTMLButtonElement>(null)
  // A block body: Chrome's scrollIntoView returns a promise, which an effect must not return.
  useEffect(() => {
    current.current?.scrollIntoView?.({ block: 'nearest' })
  }, [p.selected])
  if (p.results.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 px-3 py-6 text-center text-muted-foreground">
        <SearchXIcon aria-hidden size={16} />
        <p role="status" className="line-clamp-3 text-[13px] wrap-anywhere">
          {t('settings.noResults', { query: p.query.trim().slice(0, 48) })}
        </p>
        <Button type="button" variant="ghost-inset" size="sm" onClick={p.onClear}>
          {t('settings.clearSearch')}
        </Button>
      </div>
    )
  }
  return (
    <>
      <div
        id="settings-results"
        role="listbox"
        aria-label={t('settings.results')}
        className="flex flex-col gap-0.5"
      >
        {p.results.map((r, i) => {
          const on = i === p.selected
          const section = p.sectionName(r)
          return (
            <button
              key={r.key}
              ref={on ? current : undefined}
              id={`settings-result-${i}`}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={on}
              // Keep focus in the box, so the arrows keep working.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => p.onOpen(r)}
              className={cn(
                'flex w-full items-start gap-2 rounded-md px-2.5 py-1.5 text-left text-foreground/85 hover:bg-default/60',
                on && 'bg-default text-foreground inset-ring inset-ring-foreground/15'
              )}
            >
              <span className="mt-0.5 flex-none text-muted-foreground">{p.icon(r)}</span>
              <span className="min-w-0 flex-1 wrap-anywhere">
                <span className="block text-[13px] leading-[18px] [&_mark]:bg-transparent [&_mark]:font-semibold [&_mark]:text-foreground">
                  <Highlighted text={r.title} query={p.query} />
                </span>
                {section !== r.title && (
                  <span className="block text-xs leading-4 text-muted-foreground">{section}</span>
                )}
              </span>
              {on && (
                <kbd aria-hidden className="self-center text-[11px] text-faint">
                  {ENTER_KEY}
                </kbd>
              )}
            </button>
          )
        })}
      </div>
      {p.hidden > 0 && (
        <p className="px-2.5 pt-3 text-xs text-muted-foreground">
          {t('settings.moreResults', { n: p.hidden })}
        </p>
      )}
    </>
  )
}
