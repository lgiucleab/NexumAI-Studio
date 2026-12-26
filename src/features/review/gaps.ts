/** The unchanged lines before, between and after a file's changes, made from its whole text. */
import type { DiffLine, Hunk } from '../../lib/api'

/** A change, or the unchanged lines next to one, drawn as a hunk too. */
export type Part = { gap: boolean; hunk: Hunk }

/** Unchanged lines `from`–`to` (new numbers) of `lines`; `shift` is how far the old ones are. */
function gap(lines: string[], from: number, to: number, shift: number, kept: boolean): Part[] {
  if (to < from) {
    return []
  }
  const count = to - from + 1
  const rows = lines.slice(from - 1, to).map((text, i): DiffLine => ({
    kind: ' ',
    old: from + i + shift,
    new: from + i,
    text
  }))
  const header = `@@ -${from + shift},${count} +${from},${count} @@`
  return [{ gap: true, hunk: { header, lines: rows, kept, patch: '' } }]
}

/** `hunks` (in the file's order) with the lines around them; only the hunks without a `text`. */
export function withGaps(hunks: Hunk[], text: string | null): Part[] {
  if (text === null || hunks.length === 0) {
    return hunks.map((hunk) => ({ gap: false, hunk }))
  }
  const lines = text.split('\n')
  if (lines.at(-1) === '') {
    lines.pop()
  }
  const { kept } = hunks[0]!
  let next = 1
  let shift = 0
  const parts = hunks.flatMap((hunk): Part[] => {
    const added = hunk.lines.filter((l) => l.kind === '+').length
    const removed = hunk.lines.filter((l) => l.kind === '-').length
    const line = hunk.lines.find((l) => l.new !== null)
    const old = hunk.lines.find((l) => l.old !== null)?.old
    // One that only takes lines away has no new number: it starts where its old one falls.
    const start = line?.new ?? (old ? old - shift : next)
    const before = gap(lines, next, start - 1, shift, kept)
    next = start + hunk.lines.length - removed
    shift += removed - added
    return [...before, { gap: false, hunk }]
  })
  return [...parts, ...gap(lines, next, lines.length, shift, kept)]
}
