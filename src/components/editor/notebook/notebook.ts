/**
 * A Jupyter notebook (nbformat 4) as cells, and its edits as changes to the file's text: only what
 * was edited is written again, so an agent's or Jupyter's file stays as it was everywhere else.
 */
import { items, members, rootOf, type Span } from './json'

/** What a cell holds; anything unknown is shown as raw text. */
export type CellKind = 'code' | 'markdown' | 'raw'

/** One output as the file keeps it (nbformat's `output_type` and the rest). */
export type Output = Record<string, unknown>

/** One cell. */
export type Cell = {
  /** Tells it from the others: its id, or its place when it has none of its own. */
  key: string
  kind: CellKind
  source: string
  outputs: Output[]
  /** The number of its last run. */
  count: number | null
  /** Pictures its Markdown shows as `attachment:<name>`: name → data by type. */
  attachments: Record<string, unknown>
}

/** A notebook that could be read. */
export type Notebook = {
  cells: Cell[]
  /** The language of its code, as the notebook names it (`python`). */
  language: string
}

/** Whether `v` is an object with keys. */
export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** Text as nbformat keeps it: one string, or the list of its lines. */
export function textOf(v: unknown): string {
  return typeof v === 'string'
    ? v
    : Array.isArray(v)
      ? v.map((l) => (typeof l === 'string' ? l : '')).join('')
      : ''
}

/** The notebook's data; an error says it isn't one. */
function read(text: string): { root: Record<string, unknown>; cells: unknown[] } {
  const root: unknown = JSON.parse(text.replace(/^\uFEFF/, ''))
  if (!isRecord(root) || !Array.isArray(root.cells)) {
    throw new Error('no cells')
  }
  return { root, cells: root.cells }
}

/** Reads a notebook; null when the text isn't one (or is older than nbformat 4). */
export function parseNotebook(text: string): Notebook | null {
  try {
    const { root, cells } = read(text)
    const meta = isRecord(root.metadata) ? root.metadata : {}
    const info = isRecord(meta.language_info) ? meta.language_info.name : undefined
    const spec = isRecord(meta.kernelspec) ? meta.kernelspec.language : undefined
    const seen = new Set<unknown>()
    return {
      language: String(info ?? spec ?? 'python').toLowerCase(),
      cells: cells.map((c, i) => {
        const cell = isRecord(c) ? c : {}
        const own = typeof cell.id === 'string' && !seen.has(cell.id)
        seen.add(cell.id)
        return {
          key: own ? (cell.id as string) : `#${i}`,
          kind: cell.cell_type === 'code' || cell.cell_type === 'markdown' ? cell.cell_type : 'raw',
          source: textOf(cell.source),
          outputs: Array.isArray(cell.outputs) ? cell.outputs.filter(isRecord) : [],
          count: typeof cell.execution_count === 'number' ? cell.execution_count : null,
          attachments: isRecord(cell.attachments) ? cell.attachments : {}
        }
      })
    }
  } catch {
    return null
  }
}

/** `next` with the cells that are as they were in `before` taken from it. */
export function sameCells(next: Notebook | null, before: Notebook | null): Notebook | null {
  if (!next || !before) {
    return next
  }
  const old = new Map(before.cells.map((c) => [c.key, c]))
  const cells = next.cells.map((c) => {
    const was = old.get(c.key)
    return was && isEqual(was, c) ? was : c
  })
  return { ...next, cells }
}

/** Whether two values read from JSON are the same. */
function isEqual(a: unknown, b: unknown): boolean {
  if (a === b || typeof a !== 'object' || typeof b !== 'object' || !a || !b) {
    return a === b
  }
  const [x, y] = [Object.entries(a), Object.entries(b)]
  return x.length === y.length && x.every(([k, v]) => isEqual(v, (b as Output)[k]))
}

/** Whether a cell is told by its place, which another cell can take. */
export const byPlace = (key: string) => key.startsWith('#')

/** How the file is laid out: its line end and the indent of one level ('' when all on one line). */
function layoutOf(text: string) {
  const [, eol = '', indent = ''] = /^\{(\r?\n)([ \t]*)/.exec(text.slice(rootOf(text))) ?? []
  const line = (depth: number) => eol + indent.repeat(depth)
  /** `value` as JSON, for a place `depth` levels deep. */
  const write = (value: unknown, depth: number) => {
    const json = JSON.stringify(value, null, eol && indent)
    return json.replaceAll('\n', line(depth))
  }
  return { line, write, colon: eol ? ': ' : ':' }
}

/** Text as nbformat keeps it: a list of its lines, each with its line end. */
const linesOf = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? []

/** Where the cells are, and each of them. */
function cellSpans(text: string): { array: Span; cells: Span[] } {
  const array = members(text, rootOf(text)).get('cells')!
  return { array, cells: items(text, array[0]) }
}

/** What an edit of a cell may change. */
export type CellChange = { source?: string; outputs?: Output[]; count?: number | null }

/** The notebook's text with cell `i` changed. */
export function setCell(text: string, i: number, change: CellChange): string {
  const [start] = cellSpans(text).cells[i]
  const { line, write, colon } = layoutOf(text)
  const source = members(text, start).get('source')
  const edits: [key: string, value: unknown][] = []
  if (change.source !== undefined) {
    // A file that keeps the source as one string goes on doing so.
    const whole = source && text[source[0]] === '"'
    edits.push(['source', whole ? change.source : linesOf(change.source)])
  }
  if (change.outputs !== undefined) {
    edits.push(['outputs', change.outputs])
  }
  if (change.count !== undefined) {
    edits.push(['execution_count', change.count])
  }
  // One at a time: an edit moves what comes after it. The cell's start stays.
  return edits.reduce((out, [key, value]) => {
    const now = members(out, start)
    const last = Math.max(start + 1, ...[...now.values()].map((s) => s[1]))
    const [from, to] = now.get(key) ?? [last, last]
    const name = now.has(key) ? '' : `${now.size ? ',' : ''}${line(3)}"${key}"${colon}`
    return out.slice(0, from) + name + write(value, 3) + out.slice(to)
  }, text)
}

/** The notebook's text with its list of cells (each one's own text) changed. */
function withCells(text: string, change: (cells: string[]) => string[]): string {
  const { array, cells } = cellSpans(text)
  const { line } = layoutOf(text)
  const next = change(cells.map(([a, b]) => text.slice(a, b)))
  const json = next.length ? `[${line(2)}${next.join(`,${line(2)}`)}${line(1)}]` : '[]'
  return text.slice(0, array[0]) + json + text.slice(array[1])
}

/** The text of cell `i`, to put back later. */
export function cellText(text: string, i: number): string {
  const [a, b] = cellSpans(text).cells[i]
  return text.slice(a, b)
}

/** Puts a cell's text before cell `i`, or at the end. */
export const insertCellText = (text: string, i: number, cell: string) =>
  withCells(text, (cells) => cells.toSpliced(i, 0, cell))

/** Puts a new empty cell before cell `i`, or at the end. */
export function insertCell(text: string, i: number, kind: CellKind): string {
  const { root } = read(text)
  // Cells have had ids since nbformat 4.5; an older file must not.
  const ids = root.nbformat === 4 && Number(root.nbformat_minor) >= 5
  const cell = {
    cell_type: kind,
    ...(kind === 'code' && { execution_count: null }),
    ...(ids && { id: crypto.randomUUID().slice(0, 8) }),
    metadata: {},
    ...(kind === 'code' && { outputs: [] }),
    source: []
  }
  return insertCellText(text, i, layoutOf(text).write(cell, 2))
}

/** Takes cell `i` out. */
export const removeCell = (text: string, i: number) =>
  withCells(text, (cells) => cells.toSpliced(i, 1))

/** Moves cell `i` to place `to`. */
export const moveCell = (text: string, i: number, to: number) =>
  withCells(text, (cells) => cells.toSpliced(i, 1).toSpliced(to, 0, cells[i]))

/** Turns cell `i` into another kind. Only code has outputs. */
export function setKind(text: string, i: number, kind: CellKind): string {
  return withCells(text, (cells) => {
    const { outputs, execution_count, ...rest } = JSON.parse(cells[i]) as Record<string, unknown>
    const cell = {
      ...rest,
      cell_type: kind,
      ...(kind === 'code' && {
        execution_count: execution_count ?? null,
        outputs: outputs ?? []
      })
    }
    return cells.with(i, layoutOf(text).write(cell, 2))
  })
}

/** Takes every output out. */
export function clearOutputs(text: string): string {
  const cells = parseNotebook(text)?.cells ?? []
  return cells.reduce(
    (out, c, i) =>
      c.kind === 'code' && (c.outputs.length || c.count !== null)
        ? setCell(out, i, { outputs: [], count: null })
        : out,
    text
  )
}
