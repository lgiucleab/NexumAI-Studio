/**
 * The Source Control panel's files (Orca's sections): Changes (untracked
 * included) then Staged, in list or tree view (remembered), with Orca's hover
 * actions on rows, folders and section headers. Discards ask first.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import {
  ChevronRightIcon,
  ListIcon,
  ListTreeIcon,
  MinusIcon,
  PlusIcon,
  Undo2Icon
} from 'lucide-react'
import type { ChangedFile, LineCount } from '../../lib/api'
import { VirtualizedList } from '../../components/ui/virtualized-list'
import { Tip } from '../../components/ui/tooltip'
import { cn } from '../../lib/cn'
import { scmRows, type ScmRow, type Section } from './rows'
import type { Confirm } from './ConfirmDialog'

const VIEW_KEY = 'nexum.scmView'

/** Letter colors, as Orca's git decorations: added/untracked green, deleted and conflicts red. */
const COLOR: Record<string, string> = {
  A: 'text-green',
  U: 'text-green',
  D: 'text-red',
  '!': 'text-red'
}

/** A row's key; module-level so the windowed list sees one function. */
const rowKey = (r: ScmRow) => r.key

/** What the panel does with paths. */
export type PathOp = 'stage' | 'unstage' | 'discard'

/** Props: the files, the scroller (for windowing), and the panel's handlers. */
type Props = {
  files: ChangedFile[]
  scrollElement: HTMLDivElement | null
  busy: boolean
  onOpen: (file: ChangedFile) => void
  onPaths: (op: PathOp, paths: string[]) => void
  ask: (c: Confirm) => void
  /** Opens the Review screen (chunk by chunk, and conflicts). */
  onReview: () => void
}

/** The sticky view toggle and the rows. */
export function ScmFiles({ files, scrollElement, busy, onOpen, onPaths, ask, onReview }: Props) {
  const { t } = useTranslation()
  const [view, setView] = useState<'list' | 'tree'>(() =>
    localStorage.getItem(VIEW_KEY) === 'tree' ? 'tree' : 'list'
  )
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const rows = useMemo(() => scmRows(files, view, collapsed), [files, view, collapsed])
  const byPath = useMemo(() => new Map(files.map((f) => [f.path, f])), [files])
  const toggle = (key: string) =>
    setCollapsed((c) => {
      const next = new Set(c)
      if (!next.delete(key)) {
        next.add(key)
      }
      return next
    })
  /** Discards after Orca's confirm for the case (one file, untracked, deleted, many). */
  const discard = (paths: string[], name: string) => {
    const list = paths.map((p) => byPath.get(p)).filter((f) => f?.work)
    ask(discardConfirm(t, list as ChangedFile[], name, () => onPaths('discard', paths)))
  }
  const other = view === 'list' ? 'tree' : 'list'
  return (
    <div className="flex flex-col">
      <div className="sticky top-0 z-10 flex items-center justify-between bg-background px-2 py-0.5">
        <button
          type="button"
          onClick={onReview}
          className="rounded px-1.5 py-0.5 text-[12px] text-muted-foreground hover:bg-default hover:text-foreground"
        >
          {t('review.open')}
        </button>
        <Tip label={t(other === 'tree' ? 'scm.asTree' : 'scm.asList')}>
          <button
            type="button"
            aria-label={t(other === 'tree' ? 'scm.asTree' : 'scm.asList')}
            onClick={() => {
              localStorage.setItem(VIEW_KEY, other)
              setView(other)
            }}
            className="rounded p-1 text-muted-foreground hover:bg-default hover:text-foreground"
          >
            {other === 'tree' ? (
              <ListTreeIcon className="size-3.5" />
            ) : (
              <ListIcon className="size-3.5" />
            )}
          </button>
        </Tip>
      </div>
      <div role="list" className="flex flex-col">
        <VirtualizedList
          rows={rows}
          getRowKey={rowKey}
          scrollElement={scrollElement}
          estimateRowHeightPx={26}
          renderRow={(r) => (
            <div role="listitem" key={r.key} className="group relative">
              <RowBody row={r} collapsed={collapsed.has(r.key)} onToggle={toggle} onOpen={onOpen} />
              <Actions
                row={r}
                busy={busy}
                untracked={r.kind === 'dir' && r.paths.every((p) => byPath.get(p)?.work === '?')}
                onPaths={onPaths}
                discard={discard}
              />
            </div>
          )}
        />
      </div>
    </div>
  )
}

/** A header, folder or file, as one button. */
function RowBody({
  row,
  collapsed,
  onToggle,
  onOpen
}: {
  row: ScmRow
  collapsed: boolean
  onToggle: (key: string) => void
  onOpen: (f: ChangedFile) => void
}) {
  const { t } = useTranslation()
  const chevron = (
    <ChevronRightIcon
      className={cn('size-3.5 shrink-0 transition-transform', !collapsed && 'rotate-90')}
    />
  )
  const pad = { paddingLeft: `${14 + (row.kind === 'header' ? 0 : row.depth) * 12}px` }
  if (row.kind === 'header') {
    return (
      <button
        type="button"
        aria-expanded={!collapsed}
        onClick={() => onToggle(row.key)}
        className="flex w-full items-center gap-1 px-2 pt-2 pb-1 text-[11.5px] font-semibold tracking-wide text-muted-foreground uppercase"
      >
        {chevron}
        {t(row.section === 'changes' ? 'scm.changes' : 'scm.staged')}
        <span className="rounded-full bg-default px-1.5 text-[11px] font-normal">
          {row.paths.length}
        </span>
      </button>
    )
  }
  if (row.kind === 'dir') {
    return (
      <button
        type="button"
        aria-expanded={!collapsed}
        aria-label={t(collapsed ? 'scm.expand' : 'scm.collapse', { name: row.path })}
        onClick={() => onToggle(row.key)}
        style={pad}
        className="flex w-full items-center gap-1 py-1 pr-3 text-left font-mono text-[13px] text-muted-foreground hover:bg-default"
      >
        {chevron}
        <span className="truncate">{row.name}</span>
      </button>
    )
  }
  const f = row.file
  const letter = sideLetter(f, row.section)
  const lines = row.section === 'staged' ? f.linesStaged : f.linesWork
  const dir = f.path.slice(0, Math.max(0, f.path.lastIndexOf('/')))
  return (
    <button
      type="button"
      title={f.path}
      onClick={() => onOpen(f)}
      style={row.depth > 0 ? pad : undefined}
      className="flex w-full items-center gap-2 px-3.5 py-1 text-left text-[13px] outline-none hover:bg-default focus-visible:bg-default"
    >
      <span className="shrink-0 truncate font-mono">{row.name}</span>
      {row.depth === 0 && dir && (
        <span className="min-w-0 truncate font-mono text-[12px] text-faint">{dir}</span>
      )}
      <span className="ml-auto flex items-center gap-2 group-hover:invisible group-focus-within:invisible">
        <Lines lines={lines} />
        <span
          aria-label={statusLabel(t, letter)}
          className={cn('w-3 text-center font-mono text-[12px]', COLOR[letter] ?? 'text-primary')}
        >
          {letter}
        </span>
      </span>
    </button>
  )
}

/** A changed file in a list without sections: name, folder and letter; a click opens it. */
export function FileName({ file, onOpen }: { file: ChangedFile; onOpen: () => void }) {
  const { t } = useTranslation()
  const letter = sideLetter(file, file.work ? 'changes' : 'staged')
  const at = file.path.lastIndexOf('/')
  return (
    <button
      type="button"
      title={file.path}
      onClick={onOpen}
      className="flex min-w-0 flex-1 items-center gap-2 py-1 pr-3.5 text-left text-[13px] outline-none hover:bg-default focus-visible:bg-default"
    >
      <span className="shrink-0 truncate font-mono">{file.path.slice(at + 1)}</span>
      <span className="min-w-0 truncate font-mono text-[12px] text-faint">
        {file.path.slice(0, Math.max(0, at))}
      </span>
      <span
        aria-label={statusLabel(t, letter)}
        className={cn(
          'ml-auto w-3 text-center font-mono text-[12px]',
          COLOR[letter] ?? 'text-primary'
        )}
      >
        {letter}
      </span>
    </button>
  )
}

/** `+A -R`, nothing for binary or unknown counts. */
function Lines({ lines }: { lines?: LineCount }) {
  const { t } = useTranslation()
  if (!lines || lines.added + lines.removed === 0) {
    return null
  }
  return (
    <span className="font-mono text-[11.5px]">
      {lines.added > 0 && (
        <span className="text-green">{t('sidebar.added', { count: lines.added })}</span>
      )}
      {lines.removed > 0 && (
        <span className="ml-1 text-red">{t('sidebar.removed', { count: lines.removed })}</span>
      )}
    </span>
  )
}

/** The screen-reader name of a side letter. */
function statusLabel(t: TFunction, letter: string): string {
  const labels: Record<string, string> = {
    A: t('changes.status.A'),
    D: t('changes.status.D'),
    R: t('changes.status.R'),
    U: t('changes.status.?'),
    '!': t('changes.status.U')
  }
  return labels[letter] ?? t('changes.status.M')
}

/** One side's letter: untracked shows as U (Orca), a conflict as `!`. */
function sideLetter(f: ChangedFile, section: Section): string {
  const c = section === 'staged' ? f.index : f.work
  return c === '?' ? 'U' : c === 'U' ? '!' : (c ?? 'M')
}

/** The hover actions over a row's right end. */
function Actions({
  row,
  busy,
  untracked,
  onPaths,
  discard
}: {
  row: ScmRow
  busy: boolean
  /** A folder whose changes are all untracked files: its discard deletes them. */
  untracked: boolean
  onPaths: (op: PathOp, paths: string[]) => void
  discard: (paths: string[], name: string) => void
}) {
  const { t } = useTranslation()
  const paths = row.kind === 'file' ? [row.file.path] : row.paths
  const name = row.kind === 'header' ? '' : row.name
  const kind = row.kind === 'header' ? 'All' : row.kind === 'dir' ? 'Folder' : ''
  const button = (label: string, icon: React.ReactNode, run: () => void) => (
    <Tip key={label} label={label}>
      <button
        type="button"
        aria-label={row.kind === 'file' ? `${label} ${row.file.path}` : label}
        disabled={busy}
        onClick={run}
        className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground disabled:opacity-40"
      >
        {icon}
      </button>
    </Tip>
  )
  const icon = 'size-3.5'
  return (
    <div className="invisible absolute top-1/2 right-2 flex -translate-y-1/2 gap-0.5 group-hover:visible group-focus-within:visible">
      {row.section === 'changes'
        ? [
            button(
              kind === 'All'
                ? t('scm.discardAll')
                : kind === 'Folder'
                  ? t(untracked ? 'scm.deleteFolder' : 'scm.discardFolder')
                  : t('scm.discard'),
              <Undo2Icon className={icon} />,
              () => discard(paths, name)
            ),
            button(
              kind === 'All'
                ? t('scm.stageAll')
                : kind === 'Folder'
                  ? t('scm.stageFolder')
                  : t('scm.stage'),
              <PlusIcon className={icon} />,
              () => onPaths('stage', paths)
            )
          ]
        : button(
            kind === 'All'
              ? t('scm.unstageAll')
              : kind === 'Folder'
                ? t('scm.unstageFolder')
                : t('scm.unstage'),
            <MinusIcon className={icon} />,
            () => onPaths('unstage', paths)
          )}
    </div>
  )
}

/** Orca's discard confirm for what is being thrown away. */
export function discardConfirm(
  t: TFunction,
  files: ChangedFile[],
  name: string,
  run: () => void
): Confirm {
  const base = { cancel: t('scm.discardDialog.cancel'), danger: true, run }
  const allUntracked = files.every((f) => f.work === '?')
  if (files.length === 1 && name === files[0].path.split('/').at(-1)) {
    const f = files[0]
    const one = { ...base, detail: f.path }
    if (f.work === '?') {
      return {
        ...one,
        title: t('scm.discardDialog.untracked', { name }),
        text: t('scm.discardDialog.untrackedText'),
        confirm: t('scm.discardDialog.delete')
      }
    }
    if (f.work === 'D') {
      return {
        ...one,
        title: t('scm.discardDialog.deleted', { name }),
        text: t('scm.discardDialog.deletedText'),
        confirm: t('scm.discardDialog.restore')
      }
    }
    return {
      ...one,
      title: t('scm.discardDialog.file', { name }),
      text: t('scm.discardDialog.fileText'),
      confirm: t('scm.discardDialog.discard')
    }
  }
  return {
    ...base,
    title:
      allUntracked && name
        ? t('scm.discardDialog.folderUntracked', { name })
        : t('scm.discardDialog.all'),
    text: t('scm.discardDialog.allText', { count: files.length }),
    confirm: t(allUntracked ? 'scm.discardDialog.delete' : 'scm.discardDialog.discard')
  }
}
