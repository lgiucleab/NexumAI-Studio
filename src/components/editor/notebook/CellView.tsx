/** One cell of a notebook: its run button and number, its source, its outputs and its menu. */
import { memo, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { GitTarget } from '../../../lib/api'
import { cn } from '../../../lib/cn'
import { DotsIcon, PlayIcon } from '../../icons'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '../../ui/dropdown-menu'
import { MarkdownBody } from '../MarkdownPreview'
import { CellEditor, CodeText, type Press } from './CellEditor'
import type { Session } from './kernel'
import { byPlace, isRecord, textOf, type Cell } from './notebook'
import { Outputs } from './OutputView'

/** What can be done to a cell; the menu's texts are `notebook.menu.<name>`. */
export type CellAction =
  | 'codeBelow'
  | 'textBelow'
  | 'up'
  | 'down'
  | 'toText'
  | 'toCode'
  | 'clear'
  | 'delete'

/** What a cell tells the notebook. Kept stable, so typing in one cell doesn't draw the others. */
export type CellHandlers = {
  edit: (key: string, press: Press) => void
  leave: (key: string, back: boolean) => void
  change: (key: string, source: string) => void
  run: (key: string, next: boolean) => void
  act: (key: string, action: CellAction) => void
  save: () => void
}

/** Props: the cell and its place, and what the notebook knows about it. */
type Props = {
  file: string
  target: GitTarget
  path: string
  cell: Cell
  index: number
  language: string
  /** Being edited: where it was clicked. */
  editing: { press: Press } | null
  /** Outputs that aren't in the file. */
  live?: Session['live'][string]
  /** In line to run, or running. */
  waiting: 'running' | 'queued' | null
  runs: boolean
  /** Without them the notebook is read-only. */
  on?: CellHandlers
  /** The actions that can't be done now, split by spaces: one text, so it compares equal. */
  off: string
}

/** The Markdown with its attached pictures written into it. */
function withAttachments(cell: Cell): string {
  return cell.source.replace(/\battachment:([^\s)"'>]+)/g, (whole, name: string) => {
    // Names are written as in a link: spaces as %20.
    const data =
      cell.attachments[name] ??
      Object.entries(cell.attachments).find(([k]) => encodeURI(k) === name)?.[1]
    const found = isRecord(data)
      ? Object.entries(data).find(([type]) => type.startsWith('image/'))
      : undefined
    return found ? `data:${found[0]};base64,${textOf(found[1]).replace(/\s/g, '')}` : whole
  })
}

/** The cell. */
export const CellView = memo(function CellView(p: Props) {
  const { t } = useTranslation()
  const { cell, on, editing, live, waiting, index } = p
  const { key, kind, source } = cell
  const code = kind === 'code'
  const text = useMemo(() => (kind === 'markdown' ? withAttachments(cell) : ''), [cell, kind])
  const outputs = live?.outputs ?? cell.outputs
  const number = waiting === 'running' ? '*' : ((live ? live.count : cell.count) ?? ' ')
  const count = `[${number}]`
  const label = t('notebook.cell', { n: index + 1 })
  const actions: CellAction[] = [
    'codeBelow',
    'textBelow',
    'up',
    'down',
    code ? 'toText' : 'toCode',
    ...(code ? (['clear'] as const) : []),
    'delete'
  ]
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the keys act on the cell as a whole; each has a button too
    <div
      role="group"
      aria-label={label}
      data-cell={key}
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the arrows go from cell to cell
      tabIndex={0}
      onKeyDown={(e) => {
        if (!on || e.target !== e.currentTarget) {
          return
        }
        const { currentTarget: here } = e
        const to = { ArrowUp: here.previousElementSibling, ArrowDown: here.nextElementSibling }
        if (e.key === 'Enter') {
          e.preventDefault()
          if (e.shiftKey || e.ctrlKey || e.metaKey) {
            on.run(key, e.shiftKey)
          } else {
            on.edit(key, null)
          }
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          const next = to[e.key]
          if (next instanceof HTMLElement && next.dataset.cell) {
            e.preventDefault()
            next.focus()
          }
        }
      }}
      className={cn(
        'notebook-cell group/cell flex gap-1 rounded-lg border border-transparent p-1.5 outline-none focus:border-border',
        editing && 'border-theme-accent-fill'
      )}
    >
      <div className="flex w-12 flex-none flex-col items-end gap-1 pt-1 font-mono text-[12px] text-faint">
        {code && (
          <span className="flex items-center gap-1">
            <span className={cn(waiting && 'text-foreground')}>{count}</span>
            {on && p.runs && (
              <button
                type="button"
                aria-label={t('notebook.runCell')}
                title={t('notebook.runCell')}
                disabled={!!waiting}
                onClick={() => on.run(key, false)}
                className="grid size-6 flex-none place-items-center rounded hover:bg-default hover:text-foreground disabled:opacity-40"
              >
                <PlayIcon className="size-3" />
              </button>
            )}
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        {editing && on ? (
          <div className="rounded-md bg-code">
            <CellEditor
              file={p.file}
              cell={byPlace(key) ? null : key}
              label={label}
              source={source}
              language={code ? p.language : kind === 'markdown' ? 'markdown' : 'plaintext'}
              press={editing.press}
              onChange={(s) => on.change(key, s)}
              onLeave={(back) => on.leave(key, back)}
              onRun={(next) => on.run(key, next)}
              onSave={on.save}
            />
          </div>
        ) : kind === 'markdown' ? (
          // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- Enter on the cell does the same
          <div className="min-h-6 px-2" onDoubleClick={() => on?.edit(key, null)}>
            {source.trim() ? (
              <MarkdownBody target={p.target} path={p.path} value={text} />
            ) : (
              <span className="text-[13px] text-faint">{t('notebook.empty')}</span>
            )}
          </div>
        ) : (
          // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- Enter on the cell does the same
          <div
            className={cn('rounded-md bg-code', on && 'cursor-text')}
            onMouseDown={(e) => {
              if (on && e.button === 0) {
                e.preventDefault()
                on.edit(key, { x: e.clientX, y: e.clientY })
              }
            }}
          >
            <CodeText source={source} language={code ? p.language : 'plaintext'} />
          </div>
        )}
        {code && outputs.length > 0 && (
          <div className="px-2">
            <Outputs outputs={outputs} target={p.target} path={p.path} />
          </div>
        )}
        {live?.tooBig && (
          <p role="status" className="px-2 pt-1 text-[12px] text-warning">
            {t('notebook.tooBig')}
          </p>
        )}
      </div>
      {on && (
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={t('notebook.options', { n: index + 1 })}
            className="grid size-6 flex-none place-items-center rounded text-faint opacity-0 group-focus-within/cell:opacity-100 group-hover/cell:opacity-100 hover:bg-default hover:text-foreground focus:opacity-100 data-[state=open]:opacity-100"
          >
            <DotsIcon className="size-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {actions.map((a) => (
              <DropdownMenuItem
                key={a}
                disabled={p.off.split(' ').includes(a)}
                onSelect={() => on.act(key, a)}
              >
                {t(`notebook.menu.${a}`)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
})
