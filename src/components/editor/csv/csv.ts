/**
 * A CSV file as rows of cells that know where they are in the text (Phase 4 §6.5.7). Every edit is
 * a cut and a splice in that text, so nothing but the edited cell changes: not the quotes, the
 * spaces or the line endings of the others.
 */

/** Where a row is: its text is `from` to `to`, and the next one starts at `next`. */
export type Row = { from: number; to: number; next: number }

/** A cell's value, and where its text (quotes included) is. */
export type Cell = { value: string; from: number; to: number }

/** The delimiters a file can have. */
export const DELIMITERS = [',', ';', '\t', '|'] as const
/** One of them. */
export type Delimiter = (typeof DELIMITERS)[number]

/** A read file. */
export type Csv = { text: string; delimiter: Delimiter; rows: Row[]; columns: number }

const QUOTE = 34
const LF = 10
const CR = 13

/** The end of the cell that starts at `at`: the next delimiter or line end outside its quotes. */
function cellEnd(text: string, at: number, delimiter: number): number {
  let i = at
  if (text.charCodeAt(i) === QUOTE) {
    i++
    for (;;) {
      const close = text.indexOf('"', i)
      if (close === -1) {
        return text.length
      }
      if (text.charCodeAt(close + 1) !== QUOTE) {
        i = close + 1
        break
      }
      i = close + 2
    }
  }
  while (i < text.length) {
    const c = text.charCodeAt(i)
    if (c === delimiter || c === LF || c === CR) {
      break
    }
    i++
  }
  return i
}

/** Finds a text's rows, up to `max` of them. */
export function readCsv(text: string, delimiter: Delimiter, max = Infinity): Csv {
  const code = delimiter.charCodeAt(0)
  const rows: Row[] = []
  let columns = 0
  // A byte order mark isn't part of the first cell.
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0
  while (at < text.length && rows.length < max) {
    const from = at
    let cells = 1
    let to = cellEnd(text, at, code)
    while (text.charCodeAt(to) === code) {
      cells++
      to = cellEnd(text, to + 1, code)
    }
    at = to + (text.charCodeAt(to) === CR && text.charCodeAt(to + 1) === LF ? 2 : 1)
    rows.push({ from, to, next: Math.min(at, text.length) })
    columns = Math.max(columns, cells)
  }
  return { text, delimiter, rows, columns }
}

/** One row's cells. */
export function cellsOf({ text, delimiter }: Csv, row: Row): Cell[] {
  const code = delimiter.charCodeAt(0)
  const cells: Cell[] = []
  for (let from = row.from; ;) {
    const to = cellEnd(text, from, code)
    const raw = text.slice(from, to)
    // After the closing quote anything goes, as other readers do it.
    const quoted = /^"((?:[^"]|"")*)"?/.exec(raw)
    const value = quoted ? quoted[1]!.replaceAll('""', '"') + raw.slice(quoted[0].length) : raw
    cells.push({ value, from, to })
    if (to >= row.to) {
      return cells
    }
    from = to + 1
  }
}

/** How many rows are looked at to find the delimiter. */
const SAMPLE = 20

/** The delimiter a file uses: the one that splits its first rows most evenly, then most often. */
export function findDelimiter(path: string, text: string): Delimiter {
  if (/\.tsv$/i.test(path)) {
    return '\t'
  }
  // Only the start is read, however big the file.
  const start = text.slice(0, 64 * 1024)
  let best: { delimiter: Delimiter; even: number; columns: number } | null = null
  for (const delimiter of DELIMITERS) {
    const csv = readCsv(start, delimiter, SAMPLE)
    // The last one may be cut off.
    const rows =
      csv.rows.length > 1 && start.length < text.length ? csv.rows.slice(0, -1) : csv.rows
    const counts = rows.filter((r) => r.to > r.from).map((r) => cellsOf(csv, r).length)
    const columns = counts[0] ?? 1
    const even = counts.filter((n) => n === columns).length / Math.max(counts.length, 1)
    if (
      columns > 1 &&
      (!best || even > best.even || (even === best.even && columns > best.columns))
    ) {
      best = { delimiter, even, columns }
    }
  }
  return best?.delimiter ?? ','
}

/** A value as a cell's text; `quoted` keeps the quotes a cell already had. */
function written(value: string, delimiter: Delimiter, quoted = false): string {
  return quoted || value.includes(delimiter) || /["\r\n]/.test(value)
    ? `"${value.replaceAll('"', '""')}"`
    : value
}

const splice = (text: string, from: number, to: number, put: string) =>
  text.slice(0, from) + put + text.slice(to)

/** The line ending a text uses. */
const ending = (text: string) => /\r\n|\n|\r/.exec(text)?.[0] ?? '\n'

/** The text with one cell changed. A row that is too short gets the cells before it. */
export function setCell(csv: Csv, row: number, column: number, value: string): string {
  const { text, delimiter } = csv
  const at = csv.rows[row]!
  const cells = cellsOf(csv, at)
  const cell = cells[column]
  if (!cell) {
    const put = delimiter.repeat(column - cells.length + 1) + written(value, delimiter)
    return value ? splice(text, at.to, at.to, put) : text
  }
  return cell.value === value
    ? text
    : splice(text, cell.from, cell.to, written(value, delimiter, text[cell.from] === '"'))
}

/** The text with an empty row put before row `at`; at the end when there is no such row. */
export function addRow(csv: Csv, at: number): string {
  const { text, delimiter, rows, columns } = csv
  const eol = ending(text)
  // A lone empty cell is written in quotes: an empty line would be no row to most readers.
  const line = columns > 1 ? delimiter.repeat(columns - 1) : '""'
  const next = rows[at]
  if (next) {
    return splice(text, next.from, next.from, line + eol)
  }
  const last = rows.at(-1)
  // The file goes on ending as it did: with a line ending, or without.
  return last && last.next === last.to ? text + eol + line : text + line + eol
}

/** The text without a row. */
export function removeRow({ text, rows }: Csv, at: number): string {
  const row = rows[at]!
  const before = rows[at - 1]
  // The last row takes the line ending before it along when it has none of its own.
  return before && row.next === row.to
    ? splice(text, before.to, row.to, '')
    : splice(text, row.from, row.next, '')
}

/** Changes every row of a text, from the last to the first so the places stay right. */
function eachRow(csv: Csv, change: (cells: Cell[], row: Row) => [number, number, string] | null) {
  const parts: string[] = []
  let end = csv.text.length
  for (let i = csv.rows.length - 1; i >= 0; i--) {
    const row = csv.rows[i]!
    const cut = change(cellsOf(csv, row), row)
    if (cut) {
      const [from, to, put] = cut
      parts.push(csv.text.slice(to, end), put)
      end = from
    }
  }
  parts.push(csv.text.slice(0, end))
  return parts.toReversed().join('')
}

/** The text with an empty column put before column `at`. */
export function addColumn(csv: Csv, at: number): string {
  const { delimiter } = csv
  return eachRow(csv, (cells, row) => {
    const cell = cells[at]
    return cell
      ? [cell.from, cell.from, delimiter]
      : [row.to, row.to, delimiter.repeat(at - cells.length + 1)]
  })
}

/** The text without a column. */
export function removeColumn(csv: Csv, at: number): string {
  return eachRow(csv, (cells) => {
    const cell = cells[at]
    if (!cell) {
      return null
    }
    // The delimiter after it goes too; the one before it when it is the last.
    return at + 1 < cells.length
      ? [cell.from, cell.to + 1, '']
      : [at > 0 ? cell.from - 1 : cell.from, cell.to, '']
  })
}

/** How a table is looked at; the file's order never changes. */
export type View = { filter: string; sort: { column: number; down: boolean } | null }

/** The rows to show (all but the first, the heading), as places in `csv.rows`. */
export function viewOf(csv: Csv, { filter, sort }: View): number[] {
  const want = filter.trim().toLowerCase()
  const shown: number[] = []
  for (let i = 1; i < csv.rows.length; i++) {
    const { from, to } = csv.rows[i]!
    if (!want || csv.text.slice(from, to).toLowerCase().includes(want)) {
      shown.push(i)
    }
  }
  if (!sort) {
    return shown
  }
  const words = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  const keys = new Map(
    shown.map((i) => [i, cellsOf(csv, csv.rows[i]!)[sort.column]?.value.trim() ?? ''])
  )
  const way = sort.down ? -1 : 1
  return shown.toSorted((a, b) => {
    const [x, y] = [keys.get(a)!, keys.get(b)!]
    // Empty cells go last whichever way it is sorted.
    if (!x || !y) {
      return x ? -1 : y ? 1 : a - b
    }
    const n = Number(x) - Number(y)
    return (Number.isNaN(n) ? words.compare(x, y) : n) * way || a - b
  })
}
