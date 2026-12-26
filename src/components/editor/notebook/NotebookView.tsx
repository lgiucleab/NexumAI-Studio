/**
 * A Jupyter notebook (Phase 4 §6.5.8): its cells drawn, edited in place and, when it is in Python,
 * run on this computer. Edits go to the file's shared text, so autosave, the disk-change warning
 * and the Text view work as for any file. Callers load this module lazily: it carries Monaco.
 */
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { editBuffer, saveBuffer, useBuffers } from '../../../features/files/buffers'
import type { GitTarget } from '../../../lib/api'
import { isMac } from '../../../lib/platform'
import { PlusIcon } from '../../icons'
import { Button } from '../../ui/button'
import { ShortcutKeyCombo } from '../../ui/ShortcutKeyCombo'
import type { Press } from './CellEditor'
import { CellView, type CellAction, type CellHandlers } from './CellView'
import { KernelBar } from './KernelBar'
import { KernelDialog } from './KernelDialog'
import { canRearrange, clearLive, run, useSession } from './kernel'
import {
  cellText,
  clearOutputs,
  insertCell,
  insertCellText,
  moveCell,
  parseNotebook,
  removeCell,
  sameCells,
  setCell,
  setKind,
  type CellKind,
  type Notebook
} from './notebook'

/** Props: the open file (none when it is only read), its folder, path and text. */
type Props = {
  id?: string
  target: GitTarget
  path: string
  value: string
  /** Why it can't be edited. */
  readOnly?: string
}

/** The notebook, or that the file isn't one. */
export default function NotebookView({ id = '', target, path, value, readOnly }: Props) {
  const { t } = useTranslation()
  // Cells that didn't change stay the same objects, so only the edited one is drawn again.
  const before = useRef<Notebook | null>(null)
  const notebook = useMemo(
    () => (before.current = sameCells(parseNotebook(value), before.current)),
    [value]
  )
  const session = useSession(id)
  const [editing, setEditing] = useState<{ key: string; press: Press } | null>(null)
  const list = useRef<HTMLDivElement>(null)

  /** Focuses a cell as a whole, once it is drawn. */
  const focus = (key: string | undefined) =>
    requestAnimationFrame(() =>
      list.current?.querySelector<HTMLElement>(`[data-cell="${CSS.escape(key ?? '')}"]`)?.focus()
    )

  /** The file's text and cells as they are now, not as last drawn. */
  const now = () => {
    const text = useBuffers.getState().files[id]?.text ?? ''
    return { text, cells: parseNotebook(text)?.cells ?? [] }
  }

  /** Adds a cell at `i` and opens it. */
  const add = (i: number, kind: CellKind) => {
    const next = insertCell(now().text, i, kind)
    editBuffer(id, next)
    setEditing({ key: parseNotebook(next)!.cells[i].key, press: null })
  }

  /** Does what a cell's menu says. */
  const act = (key: string, action: CellAction) => {
    const { text, cells } = now()
    const i = cells.findIndex((c) => c.key === key)
    if (i === -1) {
      return
    }
    switch (action) {
      case 'codeBelow':
      case 'textBelow':
        add(i + 1, action === 'codeBelow' ? 'code' : 'markdown')
        break
      case 'up':
      case 'down':
        editBuffer(id, moveCell(text, i, action === 'up' ? i - 1 : i + 1))
        break
      case 'toText':
      case 'toCode':
        clearLive(id, [key])
        editBuffer(id, setKind(text, i, action === 'toText' ? 'markdown' : 'code'))
        break
      case 'clear':
        clearLive(id, [key])
        editBuffer(id, setCell(text, i, { outputs: [], count: null }))
        break
      case 'delete': {
        const cell = cellText(text, i)
        clearLive(id, [key])
        editBuffer(id, removeCell(text, i))
        toast(t('notebook.deleted'), {
          action: {
            label: t('rewind.undo'),
            onClick: () => {
              const { text: later, cells: left } = now()
              editBuffer(id, insertCellText(later, Math.min(i, left.length), cell))
            }
          }
        })
      }
    }
  }

  const python = notebook?.language === 'python'
  // The handlers read what is current when called, so they can stay the same between draws.
  const latest = useRef({ add, act, focus, python })
  latest.current = { add, act, focus, python }
  const on = useMemo<CellHandlers | undefined>(
    () =>
      readOnly
        ? undefined
        : {
            edit: (key, press) => setEditing({ key, press }),
            leave: (key, back) => {
              setEditing((e) => (e?.key === key ? null : e))
              if (back) {
                latest.current.focus(key)
              }
            },
            change: (key, source) => {
              const text = useBuffers.getState().files[id]?.text ?? ''
              const i = parseNotebook(text)?.cells.findIndex((c) => c.key === key) ?? -1
              if (i >= 0) {
                editBuffer(id, setCell(text, i, { source }))
              }
            },
            run: (key, next) => {
              const cells = parseNotebook(useBuffers.getState().files[id]?.text ?? '')?.cells ?? []
              const i = cells.findIndex((c) => c.key === key)
              if (cells[i]?.kind === 'code' && latest.current.python) {
                run(id, [key])
              }
              if (next && i === cells.length - 1) {
                latest.current.add(i + 1, 'code')
              } else if (next) {
                setEditing(null)
                latest.current.focus(cells[i + 1]?.key)
              } else if (cells[i]?.kind === 'markdown') {
                setEditing(null)
                latest.current.focus(key)
              }
            },
            act: (key, action) => latest.current.act(key, action),
            save: () => void saveBuffer(id)
          },
    [id, readOnly]
  )

  if (!notebook) {
    return <p className="p-3.5 text-[13px] text-muted-foreground">{t('notebook.broken')}</p>
  }
  const { cells } = notebook
  const fixed: CellAction[] = canRearrange(session, cells)
    ? []
    : ['codeBelow', 'textBelow', 'up', 'down', 'delete']
  const runs = !readOnly && python
  const code = cells.filter((c) => c.kind === 'code').map((c) => c.key)
  return (
    <div className="flex h-full flex-col">
      {runs ? (
        <KernelBar
          id={id}
          target={target}
          path={path}
          onRunAll={() => run(id, code)}
          onClear={() => {
            clearLive(id, code)
            editBuffer(id, clearOutputs(now().text))
          }}
        />
      ) : (
        <p role="status" className="border-b border-border px-3 py-1.5 text-[12px] text-faint">
          {readOnly ?? t('notebook.onlyPython')}
        </p>
      )}
      {session.error && (
        <pre
          role="alert"
          className="max-h-40 flex-none overflow-auto border-b border-border bg-destructive/10 px-3 py-1.5 font-mono text-[12px] whitespace-pre-wrap select-text"
        >
          {session.error}
        </pre>
      )}
      <div
        ref={list}
        role="region"
        aria-label={path}
        className="min-h-0 flex-1 overflow-y-auto px-2 py-3"
      >
        {cells.map((cell, i) => (
          <CellView
            key={cell.key}
            file={id}
            target={target}
            path={path}
            cell={cell}
            index={i}
            language={notebook.language}
            editing={editing?.key === cell.key ? editing : null}
            live={session.live[cell.key]}
            waiting={
              session.queue[0] === cell.key && session.state === 'on'
                ? 'running'
                : session.queue.includes(cell.key)
                  ? 'queued'
                  : null
            }
            runs={runs}
            on={on}
            off={[...fixed, i === 0 && 'up', i === cells.length - 1 && 'down']
              .filter(Boolean)
              .join(' ')}
          />
        ))}
        {!readOnly && (
          <div className="flex gap-1.5 py-1.5 pl-14">
            {(['code', 'markdown'] as const).map((kind) => (
              <Button
                key={kind}
                size="xs"
                variant="outline"
                disabled={fixed.length > 0}
                onClick={() => add(cells.length, kind)}
              >
                <PlusIcon />
                {t(kind === 'code' ? 'notebook.code' : 'notebook.text')}
              </Button>
            ))}
          </div>
        )}
      </div>
      {runs && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-3 py-1 text-[12px] text-faint">
          {[
            { keys: [isMac ? '⇧' : 'Shift', '↵'], text: 'notebook.runNext' },
            { keys: [isMac ? '⌃' : 'Ctrl', '↵'], text: 'notebook.runStay' }
          ].map((k) => (
            <span key={k.text} className="flex items-center gap-1.5">
              <ShortcutKeyCombo keys={k.keys} size="compact" />
              {t(k.text)}
            </span>
          ))}
        </div>
      )}
      {runs && <KernelDialog id={id} />}
    </div>
  )
}
