/**
 * The changed files list in the Changes tab: file name, its folder in faint
 * text, and git's status letter in its color.
 */
import { useTranslation } from 'react-i18next'
import type { ChangedFile } from '../../lib/api'
import { VirtualizedList } from '../../components/ui/virtualized-list'
import { cn } from '../../lib/cn'

/** Text color per status letter: additions green, deletions red, the rest amber. */
const COLOR: Record<string, string> = { A: 'text-green', '?': 'text-green', D: 'text-red' }

/** A file's key; module-level so the windowed list sees the same function every render. */
const fileKey = (f: ChangedFile) => f.path

/**
 * One row per file; clicking one calls `onOpen`. Paths use `/` on every OS (git's own separator).
 * Given its scroller, a long list is windowed (only rows near the viewport are mounted).
 */
export function ChangedFiles({
  files,
  onOpen,
  scrollElement = null
}: {
  files: ChangedFile[]
  onOpen?: (path: string) => void
  scrollElement?: HTMLDivElement | null
}) {
  const { t } = useTranslation()
  // A list role, not <ul>: a windowed row sits in wrapper divs, which <ul> may not hold.
  return (
    <div role="list" className="flex flex-col">
      <VirtualizedList
        rows={files}
        getRowKey={fileKey}
        scrollElement={scrollElement}
        estimateRowHeightPx={28}
        renderRow={(f) => {
          const cut = f.path.lastIndexOf('/')
          // An openable row is a real button, so the keyboard and screen readers reach it.
          const Row = onOpen ? 'button' : 'div'
          return (
            <div role="listitem" key={f.path}>
              <Row
                type={onOpen ? 'button' : undefined}
                className={cn(
                  'flex w-full items-center gap-2 px-3.5 py-1 text-left text-[13.5px]',
                  onOpen && 'cursor-pointer outline-none hover:bg-default focus-visible:bg-default'
                )}
                title={f.path}
                onClick={onOpen && (() => onOpen(f.path))}
              >
                <span className="truncate font-mono">{f.path.slice(cut + 1)}</span>
                {cut > 0 && (
                  <span className="truncate font-mono text-[12.5px] text-faint">
                    {f.path.slice(0, cut)}
                  </span>
                )}
                <span
                  aria-label={t(`changes.status.${f.code}`)}
                  className={cn('ml-auto font-mono text-[12px]', COLOR[f.code] ?? 'text-primary')}
                >
                  {f.code}
                </span>
              </Row>
            </div>
          )
        }}
      />
    </div>
  )
}
