/**
 * The Changes panel's files: how many changed, Review, and one list (or tree, remembered) where a
 * check box puts each file into the next save. A row's hover action undoes its changes, after
 * asking. The list scrolls by itself, so what is below it stays in view.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { ChevronRightIcon, ListIcon, ListTreeIcon, Undo2Icon } from 'lucide-react'
import type { ChangedFile, LineCount } from '../../lib/api'
import { Button } from '../../components/ui/button'
import { Checkbox } from '../../components/ui/checkbox'
import { VirtualizedList } from '../../components/ui/virtualized-list'
import { Tip } from '../../components/ui/tooltip'
import { cn } from '../../lib/cn'
import { scmRows, tickAll, type ScmRow, type Tick } from './rows'

const VIEW_KEY = 'nexum.scmView'

/** A row's height, px. */
const ROW_PX = 28

/** A row's key; module-level so the windowed list sees one function. */
const rowKey = (r: ScmRow) => r.key

/** Props: the files, which go into the next save, and the panel's handlers. */
type Props = {
  files: ChangedFile[]
  busy: boolean
  /** Whether a file goes in. */
  tick: (path: string) => Tick
  onTick: (paths: string[], on: boolean) => void
  /** Undoes the changes of `paths` (it asks first); `name` is the row's. */
  onDiscard: (paths: string[], name: string) => void
  onOpen: (file: ChangedFile) => void
  /** Opens the Review screen (chunk by chunk, and conflicts). */
  onReview: () => void
}

/** The heading and the rows. */
export function ScmFiles({ files, busy, tick, onTick, onDiscard, onOpen, onReview }: Props) {
  const { t } = useTranslation()
  const [view, setView] = useState<'list' | 'tree'>(() =>
    localStorage.getItem(VIEW_KEY) === 'tree' ? 'tree' : 'list'
  )
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  // The scroller as state: the windowed list needs it once it is attached.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const rows = useMemo(() => scmRows(files, view, collapsed), [files, view, collapsed])
  const byPath = useMemo(() => new Map(files.map((f) => [f.path, f])), [files])
  const conflicts = files.some((f) => f.code === 'U')
  const toggle = (path: string) =>
    setCollapsed((c) => {
      const next = new Set(c)
      if (!next.delete(path)) {
        next.add(path)
      }
      return next
    })
  /** One check box, for a file or all of `paths`. */
  const box = (label: string, paths: string[]) => (
    <Checkbox
      size="sm"
      aria-label={label}
      checked={tickAll(paths.map(tick))}
      // Conflicts are resolved first, then git takes every file.
      disabled={busy || conflicts}
      onCheckedChange={(on) => onTick(paths, on === true)}
    />
  )
  const other = view === 'list' ? 'tree' : 'list'
  const otherLabel = t(other === 'tree' ? 'scm.asTree' : 'scm.asList')
  return (
    <>
      <div className="flex flex-none items-center gap-2 px-3 pt-2.5 pb-1 text-[13px]">
        {box(
          t('scm.allFiles'),
          files.map((f) => f.path)
        )}
        <span className="min-w-0 truncate font-medium text-foreground">
          {t('scm.filesChanged', { count: files.length })}
        </span>
        <Tip label={otherLabel}>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={otherLabel}
            className="ml-auto text-muted-foreground"
            onClick={() => {
              localStorage.setItem(VIEW_KEY, other)
              setView(other)
            }}
          >
            {other === 'tree' ? <ListTreeIcon aria-hidden /> : <ListIcon aria-hidden />}
          </Button>
        </Tip>
        <Button type="button" variant="outline" size="xs" onClick={onReview}>
          {t('review.open')}
        </Button>
      </div>
      <div
        ref={setScroller}
        role="list"
        className="flex shrink flex-col overflow-y-auto"
        // In a low window it keeps four rows in view.
        style={{ minHeight: Math.min(rows.length, 4) * ROW_PX }}
      >
        <VirtualizedList
          rows={rows}
          getRowKey={rowKey}
          scrollElement={scroller}
          estimateRowHeightPx={ROW_PX}
          renderRow={(r) => {
            const paths = r.kind === 'file' ? [r.file.path] : r.paths
            return (
              <div
                role="listitem"
                key={r.key}
                style={{ paddingLeft: 12 + r.depth * 12 }}
                className="group relative flex h-7 items-center gap-2 hover:bg-default"
              >
                {box(r.kind === 'file' ? r.file.path : r.path, paths)}
                {r.kind === 'file' ? (
                  <FileName
                    file={r.file}
                    folder={view === 'list'}
                    className="group-focus-within:pr-10 group-hover:pr-10"
                    onOpen={() => onOpen(r.file)}
                  />
                ) : (
                  <button
                    type="button"
                    aria-expanded={!collapsed.has(r.path)}
                    aria-label={t(collapsed.has(r.path) ? 'scm.expand' : 'scm.collapse', {
                      name: r.path
                    })}
                    onClick={() => toggle(r.path)}
                    className="flex h-full min-w-0 flex-1 items-center gap-1 pr-10 text-left text-[13px] text-muted-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <ChevronRightIcon
                      aria-hidden
                      className={cn(
                        'size-3.5 shrink-0 transition-transform',
                        !collapsed.has(r.path) && 'rotate-90'
                      )}
                    />
                    <span className="truncate">{r.name}</span>
                  </button>
                )}
                <Undo
                  label={undoLabel(t, r, byPath)}
                  name={r.kind === 'file' ? r.file.path : r.path}
                  // Picked with git and not edited since: untick it first.
                  hidden={!paths.some((p) => byPath.get(p)?.work)}
                  disabled={busy}
                  onClick={() => onDiscard(paths, r.name)}
                />
              </div>
            )
          }}
        />
      </div>
    </>
  )
}

/** What the hover action does to a file or a folder. */
function undoLabel(t: TFunction, row: ScmRow, byPath: Map<string, ChangedFile>): string {
  if (row.kind === 'file') {
    return t('scm.discard')
  }
  return row.paths.every((p) => byPath.get(p)?.work === '?')
    ? t('scm.deleteFolder')
    : t('scm.discardFolder')
}

/** The hover action over a row's right end. */
function Undo({
  label,
  name,
  hidden,
  disabled,
  onClick
}: {
  label: string
  name: string
  hidden: boolean
  disabled: boolean
  onClick: () => void
}) {
  if (hidden) {
    return null
  }
  return (
    <Tip label={label}>
      <button
        type="button"
        aria-label={`${label} ${name}`}
        disabled={disabled}
        onClick={onClick}
        className="invisible absolute top-0.5 right-2 flex size-6 items-center justify-center rounded text-muted-foreground group-focus-within:visible group-hover:visible hover:bg-background hover:text-foreground disabled:opacity-40"
      >
        <Undo2Icon aria-hidden className="size-3.5" />
      </button>
    </Tip>
  )
}

/** A changed file: its name, folder, and how much changed (or New, Deleted…); a click opens it. */
export function FileName({
  file,
  folder = true,
  className,
  onOpen
}: {
  file: ChangedFile
  /** Shows the folder it is in. */
  folder?: boolean
  className?: string
  onOpen: () => void
}) {
  // Not a last slash: git lists a repository inside this one as "folder/".
  const at = file.path.lastIndexOf('/', file.path.length - 2)
  return (
    <button
      type="button"
      title={file.path}
      onClick={onOpen}
      className={cn(
        'flex h-7 min-w-0 flex-1 items-center gap-2 pr-3 text-left text-[13px] outline-none focus-visible:ring-1 focus-visible:ring-ring',
        className
      )}
    >
      <span className="shrink-0 truncate">{file.path.slice(at + 1)}</span>
      <span className="min-w-0 truncate text-[12px] text-faint">
        {folder && file.path.slice(0, Math.max(0, at))}
      </span>
      <span className="ml-auto shrink-0 text-[12px]">
        <Change file={file} />
      </span>
    </button>
  )
}

/** `+12 −4`, or a word where there are no lines to count. */
function Change({ file }: { file: ChangedFile }) {
  const { t } = useTranslation()
  const side = (get: (l: LineCount) => number) =>
    [file.linesStaged, file.linesWork].reduce((sum, l) => sum + (l ? get(l) : 0), 0)
  const added = side((l) => l.added)
  const removed = side((l) => l.removed)
  const code = file.code === 'U' ? 'U' : (file.work ?? file.index ?? 'M')
  if (code === 'U') {
    return <span className="text-red-text">{t('changes.status.U')}</span>
  }
  if (code === 'D') {
    return <span className="text-red-text">{t('changes.status.D')}</span>
  }
  if (code === '?' || file.index === 'A') {
    return <span className="text-green">{t('changes.status.?')}</span>
  }
  if (added + removed === 0) {
    return (
      <span className="text-muted-foreground">
        {code === 'R' ? t('changes.status.R') : t('changes.status.M')}
      </span>
    )
  }
  return (
    <span className="font-mono">
      {added > 0 && <span className="text-green">{t('sidebar.added', { count: added })}</span>}
      {removed > 0 && (
        <span className="ml-1 text-red-text">{t('sidebar.removed', { count: removed })}</span>
      )}
    </span>
  )
}
