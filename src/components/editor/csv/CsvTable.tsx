/**
 * A CSV file as a table (Phase 4 §6.5.7). Click a cell to change it, or move with the arrow keys
 * and type. Sorting and filtering only change what is shown; `csv.ts` puts an edit in the file's
 * text without touching the rest.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ArrowDownIcon, ArrowUpIcon, ChevronsUpDownIcon } from 'lucide-react'
import { cn } from '../../../lib/cn'
import { modHeld } from '../../../lib/platform'
import { CsvToolbar } from './CsvToolbar'
import {
  addColumn,
  addRow,
  cellsOf,
  findDelimiter,
  readCsv,
  removeColumn,
  removeRow,
  setCell,
  viewOf,
  type Delimiter,
  type View
} from './csv'

/** A row's height, and the width of the row numbers. */
const ROW = 28
const NUMBERS = 56
/** The most steps ⌘Z goes back in the table. */
const STEPS = 50

/** Props: the file's path and text, and what happens to it; without `onChange`, why it is read-only. */
type Props = {
  path: string
  value: string
  onChange?: (text: string) => void
  onSave?: () => void
  readOnly?: string
}

/** A cell: its row in the file (0 is the heading) and its column. */
type Place = { row: number; column: number }

/** The table, with its filter and menus. */
export function CsvTable({ path, value, onChange, onSave, readOnly }: Props) {
  const { t } = useTranslation()
  const [chosen, setChosen] = useState<Delimiter | null>(null)
  const found = useMemo(() => findDelimiter(path, value), [path, value])
  // Kept from the start: an edit must not make it read the file another way.
  const [first] = useState(found)
  const delimiter = chosen ?? first
  const csv = useMemo(() => readCsv(value, delimiter), [value, delimiter])
  const [view, setView] = useState<View>({ filter: '', sort: null })
  // Rows don't jump away while they are edited: only another view or number of rows sorts again.
  const shown = useMemo(
    () => viewOf(csv, view),
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [view, csv.rows.length, delimiter]
  )
  const [at, setAt] = useState<Place>({ row: 0, column: 0 })
  /** The text of the cell being typed in. */
  const [draft, setDraft] = useState<string | null>(null)
  const typing = useRef(false)
  const past = useRef<string[]>([])
  const future = useRef<string[]>([])
  const grid = useRef<HTMLDivElement>(null)
  const columns = Math.max(csv.columns, 1)

  const widths = useMemo(() => {
    // The first rows say enough; a long text is cut short.
    const most = Array.from({ length: columns }, () => 0)
    for (const row of csv.rows.slice(0, 100)) {
      cellsOf(csv, row).forEach((c, i) => {
        most[i] = Math.max(most[i]!, c.value.length)
      })
    }
    return most.map((n) => Math.min(Math.max(n * 8 + 44, 90), 340))
    // As the file was opened: columns don't move while one types.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [columns, delimiter])

  const rowsIn = useVirtualizer({
    count: shown.length,
    getScrollElement: () => grid.current,
    estimateSize: () => ROW,
    // The heading stays in sight above them.
    scrollPaddingStart: ROW,
    overscan: 12
  })
  const columnsIn = useVirtualizer({
    horizontal: true,
    count: columns,
    getScrollElement: () => grid.current,
    estimateSize: (i) => widths[i] ?? 90,
    scrollPaddingStart: NUMBERS,
    overscan: 3
  })
  useEffect(() => columnsIn.measure(), [columnsIn, widths])

  const change = (text: string) => {
    if (onChange && text !== value) {
      past.current = [...past.current.slice(1 - STEPS), value]
      future.current = []
      onChange(text)
    }
  }
  const step = (from: typeof past, to: typeof past) => {
    const text = from.current.pop()
    if (text !== undefined && onChange) {
      to.current.push(value)
      onChange(text)
    }
  }

  const text = (p: Place) => {
    const row = csv.rows[p.row]
    return (row && cellsOf(csv, row)[p.column]?.value) ?? ''
  }
  /** The rows in the order they are on screen, the heading first. */
  const order = csv.rows.length > 0 ? [0, ...shown] : []
  const go = (rows: number, cols: number) => {
    const i = Math.max(order.indexOf(at.row), 0)
    const next = {
      row: order[Math.min(Math.max(i + rows, 0), order.length - 1)] ?? 0,
      column: Math.min(Math.max(at.column + cols, 0), columns - 1)
    }
    setAt(next)
    if (next.row > 0) {
      rowsIn.scrollToIndex(shown.indexOf(next.row))
    }
    columnsIn.scrollToIndex(next.column)
  }
  const begin = (typed: string) => {
    typing.current = true
    setDraft(typed)
  }
  /** Ends typing, keeping what was typed or not; once, as leaving the field ends it again. */
  const end = (keep: boolean) => {
    if (draft !== null && typing.current) {
      typing.current = false
      if (keep) {
        change(setCell(csv, at.row, at.column, draft))
      }
      setDraft(null)
    }
  }
  const leave = () => grid.current?.focus({ preventScroll: true })

  const inCell = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) {
      return
    }
    const way: Record<string, [number, number]> = {
      Enter: [e.shiftKey ? -1 : 1, 0],
      Tab: [0, e.shiftKey ? -1 : 1],
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0]
    }
    const to = way[e.key]
    if (to || e.key === 'Escape') {
      e.preventDefault()
      end(!!to)
      if (to) {
        go(...to)
      }
      leave()
    }
    e.stopPropagation()
    if (modHeld(e) && e.key.toLowerCase() === 's') {
      e.preventDefault()
      end(true)
      onSave?.()
    }
  }

  const inGrid = (e: KeyboardEvent) => {
    const page = Math.max(Math.floor((grid.current?.clientHeight ?? 0) / ROW) - 2, 1)
    const way: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
      PageUp: [-page, 0],
      PageDown: [page, 0],
      Home: [0, -columns],
      End: [0, columns]
    }
    const key = e.key.toLowerCase()
    if (modHeld(e)) {
      if (key === 'z' || key === 'y') {
        e.preventDefault()
        if (key === 'y' || e.shiftKey) {
          step(future, past)
        } else {
          step(past, future)
        }
      } else if (key === 's') {
        e.preventDefault()
        onSave?.()
      }
      return
    }
    const to = way[e.key]
    if (to) {
      e.preventDefault()
      go(...to)
    } else if (onChange && csv.rows.length > 0 && !e.altKey) {
      if (e.key === 'Enter' || e.key === 'F2') {
        e.preventDefault()
        begin(text(at))
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        change(setCell(csv, at.row, at.column, ''))
      } else if (e.key.length === 1) {
        // Typing over a cell replaces it, as in a spreadsheet.
        e.preventDefault()
        begin(e.key)
      }
    }
  }

  /** Changes the rows; a new empty one must be seen, so the filter goes. */
  const putRow = (row: number) => {
    change(addRow(csv, row))
    setView((v) => ({ ...v, filter: '' }))
    setAt({ row, column: at.column })
    leave()
  }
  const menus = onChange && {
    row: [
      { key: 'above', off: at.row === 0, run: () => putRow(at.row) },
      { key: 'below', off: false, run: () => putRow(csv.rows.length === 0 ? 0 : at.row + 1) },
      {
        key: 'deleteRow',
        off: at.row === 0,
        run: () => {
          change(removeRow(csv, at.row))
          setAt({ row: Math.min(at.row, csv.rows.length - 2), column: at.column })
        }
      }
    ],
    column: [
      { key: 'left', off: csv.rows.length === 0, run: () => change(addColumn(csv, at.column)) },
      {
        key: 'right',
        off: csv.rows.length === 0,
        run: () => {
          change(addColumn(csv, at.column + 1))
          setAt({ row: at.row, column: at.column + 1 })
        }
      },
      {
        key: 'deleteColumn',
        off: columns < 2,
        run: () => {
          change(removeColumn(csv, at.column))
          setAt({ row: at.row, column: Math.min(at.column, columns - 2) })
          setView((v) => ({ ...v, sort: null }))
        }
      }
    ]
  }

  const cell = (row: number, column: number, value: string, left: number, width: number) => {
    const here = at.row === row && at.column === column
    const sort = row === 0 && view.sort?.column === column ? view.sort : null
    const open = here && draft !== null
    return (
      <div
        key={column}
        id={`csv-${row}-${column}`}
        role={row === 0 ? 'columnheader' : 'gridcell'}
        aria-colindex={column + 2}
        aria-selected={here}
        aria-sort={
          row === 0 ? (sort ? (sort.down ? 'descending' : 'ascending') : 'none') : undefined
        }
        style={{ left: NUMBERS + left, width, height: ROW }}
        onClick={() => {
          if (!open) {
            end(true)
            setAt({ row, column })
            if (onChange) {
              begin(value)
            } else {
              leave()
            }
          }
        }}
        className={cn(
          'absolute top-0 flex items-center border-r border-b border-border px-2',
          here && !open && 'outline-2 -outline-offset-2 outline-theme-accent',
          row === 0 && 'bg-default text-muted-foreground'
        )}
      >
        {open ? (
          <input
            autoFocus
            value={draft}
            aria-label={t('csv.cell', { column: column + 1, row })}
            spellCheck={false}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={inCell}
            onBlur={() => end(true)}
            className="absolute inset-0 z-10 bg-background px-2 text-foreground outline-2 -outline-offset-2 outline-theme-accent"
          />
        ) : (
          <span className="min-w-0 flex-1 truncate" title={value.length > 40 ? value : undefined}>
            {value}
          </span>
        )}
        {row === 0 && (
          <button
            type="button"
            tabIndex={-1}
            aria-label={t('csv.sort', { name: value || column + 1 })}
            onClick={(e) => {
              e.stopPropagation()
              // Up, down, then the file's own order.
              setView((v) => ({
                ...v,
                sort: sort?.down ? null : { column, down: !!sort }
              }))
            }}
            className="hit flex-none rounded p-0.5 text-faint hover:text-foreground"
          >
            {sort ? (
              sort.down ? (
                <ArrowDownIcon aria-hidden className="size-3 text-foreground" />
              ) : (
                <ArrowUpIcon aria-hidden className="size-3 text-foreground" />
              )
            ) : (
              <ChevronsUpDownIcon aria-hidden className="size-3" />
            )}
          </button>
        )}
      </div>
    )
  }
  const row = (index: number, top: number, position: number) => {
    const cells = csv.rows[index] ? cellsOf(csv, csv.rows[index]) : []
    return (
      <div
        key={index}
        role="row"
        aria-rowindex={position}
        style={index === 0 ? { height: ROW } : { transform: `translateY(${top}px)`, height: ROW }}
        className={index === 0 ? 'sticky top-0 z-20 w-full' : 'absolute top-0 left-0 w-full'}
      >
        <div
          role="rowheader"
          style={{ width: NUMBERS, height: ROW }}
          className="sticky left-0 z-10 flex items-center border-r border-b border-border bg-default px-2 text-faint tabular-nums"
        >
          {index === 0 ? '' : index}
        </div>
        {columnsIn
          .getVirtualItems()
          .map((c) => cell(index, c.index, cells[c.index]?.value ?? '', c.start, c.size))}
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col text-[13px]">
      <CsvToolbar
        filter={view.filter}
        onFilter={(filter) => setView((v) => ({ ...v, filter }))}
        delimiter={delimiter}
        onDelimiter={(d) => {
          setChosen(d)
          setView({ filter: view.filter, sort: null })
          setAt({ row: 0, column: 0 })
        }}
        menus={menus}
        status={[readOnly, t('csv.rows', { n: shown.length })].filter(Boolean).join(' · ')}
      />
      <div
        ref={grid}
        role="grid"
        tabIndex={0}
        aria-label={path}
        aria-rowcount={order.length}
        aria-colcount={columns + 1}
        aria-readonly={!onChange}
        aria-activedescendant={`csv-${at.row}-${at.column}`}
        onKeyDown={inGrid}
        onCopy={(e) => {
          if (draft === null) {
            e.preventDefault()
            e.clipboardData.setData('text/plain', text(at))
          }
        }}
        onPaste={(e) => {
          if (draft === null && onChange && csv.rows.length > 0) {
            e.preventDefault()
            // A cell copied in a spreadsheet comes with a line end.
            const put = e.clipboardData.getData('text/plain').replace(/\r?\n$/, '')
            change(setCell(csv, at.row, at.column, put))
          }
        }}
        className="min-h-0 flex-1 overflow-auto outline-none"
      >
        <div
          role="rowgroup"
          className="relative"
          style={{ width: NUMBERS + columnsIn.getTotalSize(), height: ROW + rowsIn.getTotalSize() }}
        >
          {csv.rows.length > 0 && row(0, 0, 1)}
          {rowsIn.getVirtualItems().map((r) => row(shown[r.index]!, ROW + r.start, r.index + 2))}
        </div>
      </div>
    </div>
  )
}
