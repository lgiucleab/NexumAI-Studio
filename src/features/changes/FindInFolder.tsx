/** The Files tab's "Find in Folder": the lines of a folder's files that hold a text. */
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CaseSensitiveIcon, RegexIcon, WholeWordIcon } from 'lucide-react'
import { XIcon } from '../../components/icons'
import { VirtualizedList } from '../../components/ui/virtualized-list'
import * as api from '../../lib/api'
import type { ApiError, GitTarget, SearchMatch } from '../../lib/api'
import { cn } from '../../lib/cn'
import { openAt } from '../files/open'
import { Marked } from '../jump/JumpRows'
import { nameOf, parentOf } from './useFolders'

/** How long the typing rests before a search. */
const WAIT_MS = 250

/** What to look for. */
type How = { case: boolean; word: boolean; regex: boolean }

/** A result row: a file with how many lines it has, or one of its lines. */
type Row = { key: string; path: string; count: number } | { key: string; match: SearchMatch }

const rowKey = (r: Row) => r.key

/** Where the query is in a line; none when only git understands the expression. */
export function hits(text: string, query: string, how: How): [number, number][] {
  try {
    const source = how.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(how.word ? `\\b(?:${source})\\b` : source, how.case ? 'g' : 'gi')
    return [...text.matchAll(re)].filter((m) => m[0]).map((m) => [m.index, m.index + m[0].length])
  } catch {
    return []
  }
}

/** The panel for one folder ('' is the whole project, called `name`). */
export function FindInFolder({
  target,
  folder,
  name,
  onClose
}: {
  target: GitTarget
  folder: string
  name: string
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [how, setHow] = useState<How>({ case: false, word: false, regex: false })
  const [found, setFound] = useState<{
    query: string
    how: How
    list: SearchMatch[] | null
    error?: string
  } | null>(null)
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!query) {
      return
    }
    let live = true
    const timer = setTimeout(() => {
      api.searchProject(target, query, { ...how, folder: folder || null }).then(
        (list) => live && setFound({ query, how, list }),
        (e: ApiError) => live && setFound({ query, how, list: [], error: e.message })
      )
    }, WAIT_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
    // `target` is fixed: the tab is keyed by it.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [query, how, folder])

  const shown = query ? found : null
  const { rows, files } = useMemo(() => {
    const groups = new Map<string, SearchMatch[]>()
    for (const m of shown?.list ?? []) {
      groups.set(m.path, [...(groups.get(m.path) ?? []), m])
    }
    return {
      files: groups.size,
      rows: [...groups].flatMap(([path, list]): Row[] => [
        { key: path, path, count: list.length },
        ...list.map((match) => ({ key: `${path}\n${match.line}`, match }))
      ])
    }
  }, [shown])

  const options = [
    { key: 'case', label: t('files.find.case'), Icon: CaseSensitiveIcon },
    { key: 'word', label: t('files.find.word'), Icon: WholeWordIcon },
    { key: 'regex', label: t('files.find.regex'), Icon: RegexIcon }
  ] as const
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(e) => e.key === 'Escape' && !e.nativeEvent.isComposing && onClose()}
    >
      <div className="mx-2.5 mt-1 mb-1.5 flex items-center gap-1.5 text-[13px]">
        <span className="min-w-0 flex-1 truncate font-medium">
          {t('files.find.title', { folder: folder || name })}
        </span>
        <button
          type="button"
          aria-label={t('files.find.close')}
          title={t('files.find.close')}
          onClick={onClose}
          className="grid size-6 flex-none place-items-center rounded text-faint hover:bg-default hover:text-foreground"
        >
          <XIcon width={13} height={13} />
        </button>
      </div>
      <div className="mx-2.5 mb-2 flex items-center gap-0.5 rounded-[7px] border border-input bg-background pr-1 focus-within:border-focus">
        <input
          autoFocus
          value={query}
          spellCheck={false}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('files.find.query')}
          aria-label={t('files.find.query')}
          className="min-w-0 flex-1 bg-transparent px-2 py-1 text-[13px] outline-none placeholder:text-faint"
        />
        {options.map(({ key, label, Icon }) => (
          <button
            key={key}
            type="button"
            aria-label={label}
            title={label}
            aria-pressed={how[key]}
            onClick={() => setHow({ ...how, [key]: !how[key] })}
            className={cn(
              'grid size-6 flex-none place-items-center rounded-[4px]',
              how[key] ? 'bg-default text-foreground' : 'text-faint hover:text-foreground'
            )}
          >
            <Icon aria-hidden size={15} />
          </button>
        ))}
      </div>
      <p role="status" className="mx-3 mb-1 text-[13px] text-faint empty:hidden">
        {!shown
          ? ''
          : shown.list === null
            ? t('changes.filesNotRepo')
            : shown.error ||
              (files === 0
                ? t('files.find.none')
                : t('files.find.count', { matches: shown.list.length, files }))}
      </p>
      <div ref={setScroller} className="min-h-0 flex-1 overflow-y-auto px-1.5 text-[13px]">
        <VirtualizedList
          rows={rows}
          getRowKey={rowKey}
          scrollElement={scroller}
          renderRow={(r) =>
            'match' in r ? (
              <button
                key={r.key}
                type="button"
                onClick={() => openAt(target, r.match.path, r.match.line)}
                className="flex w-full items-baseline gap-2 rounded-[5px] py-[2px] pr-1.5 pl-2 text-left font-mono text-muted-foreground hover:bg-default"
              >
                <span className="w-8 flex-none text-right text-[12px] text-faint">
                  {r.match.line}
                </span>
                <span className="truncate">
                  <Marked
                    text={r.match.text}
                    ranges={hits(r.match.text, shown!.query, shown!.how)}
                  />
                </span>
              </button>
            ) : (
              <p
                key={r.key}
                title={r.path}
                className="flex items-baseline gap-1.5 px-1.5 pt-2 pb-0.5"
              >
                <span className="flex-none font-mono">{nameOf(r.path)}</span>
                <span className="min-w-0 flex-1 truncate text-[12px] text-faint">
                  {parentOf(r.path)}
                </span>
                <span className="text-[12px] text-faint">{r.count}</span>
              </p>
            )
          }
        />
      </div>
    </div>
  )
}
