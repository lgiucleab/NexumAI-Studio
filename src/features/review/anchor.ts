/**
 * Where a review comment's line is now. The line is looked for by its text: the same text first,
 * then the most alike one near where it was, with the lines around it breaking ties. (Orca shifts
 * comments by the edit between two versions; Nexum reads the file only now and then, so it
 * compares what each comment remembers of its line.) A comment on several lines finds each of them.
 */

/** What a comment remembers of its line. */
export type Anchor = {
  /** Its number, from 1. */
  line: number
  code: string
  /** The lines before and after it; null at an end, or when not known. */
  around: [string | null, string | null]
}

/** How alike two lines must be to be the same line changed. */
const ALIKE = 0.6
/** How far from its old place a changed line is looked for. */
const REACH = 200
/** What a line around it that is still there adds. */
const NEIGHBOR = 0.15
/** How far from the others a line of a range is looked for. */
const SPREAD = 20
/** Shorter lines (`}`, `end`) are everywhere: they only count next to a line they had. */
const WEAK = 4

/** Pairs of letters in `s`, counted. */
function pairs(s: string): Map<string, number> {
  const all = new Map<string, number>()
  for (let i = 0; i + 1 < s.length; i++) {
    const pair = s.slice(i, i + 2)
    all.set(pair, (all.get(pair) ?? 0) + 1)
  }
  return all
}

/** How alike two lines are, 0 to 1 (Dice's coefficient over pairs of letters). */
export function alike(a: string, b: string): number {
  if (a === b) {
    return 1
  }
  if (a.length < 2 || b.length < 2) {
    return 0
  }
  const left = pairs(a)
  let shared = 0
  for (const [pair, n] of pairs(b)) {
    shared += Math.min(n, left.get(pair) ?? 0)
  }
  return (2 * shared) / (a.length + b.length - 2)
}

/** The line `a` is on in `lines` now, or null when it is gone. */
export function locate(lines: string[], a: Anchor): number | null {
  const code = a.code.trim()
  const weak = code.length < WEAK
  const [before, after] = a.around.map((l) => l?.trim() || null)
  const known = Boolean(before || after)
  /** How many of the lines around it are still next to line `i`. */
  const near = (i: number) =>
    Number(!!before && lines[i - 1]?.trim() === before) +
    Number(!!after && lines[i + 1]?.trim() === after)
  let best: { i: number; score: number } | null = null
  const offer = (i: number, likeness: number) => {
    const neighbors = near(i)
    if (weak && known && neighbors === 0) {
      return
    }
    const score = likeness + NEIGHBOR * neighbors - Math.abs(i + 1 - a.line) / 1e6
    if (!best || score > best.score) {
      best = { i, score }
    }
  }
  lines.forEach((line, i) => line.trim() === code && offer(i, 1))
  if (!best && !weak) {
    const from = Math.max(0, a.line - 1 - REACH)
    lines.slice(from, a.line + REACH).forEach((line, k) => {
      const likeness = alike(line.trim(), code)
      if (likeness >= ALIKE) {
        offer(from + k, likeness)
      }
    })
  }
  const found = best as { i: number } | null
  return found && found.i + 1
}

/** What to remember of line `line` of `lines`. */
export function anchorAt(lines: string[], line: number): Anchor {
  return {
    line,
    code: lines[line - 1] ?? '',
    around: [lines[line - 2] ?? null, lines[line] ?? null]
  }
}

/**
 * Where a range is in `lines` now: from the first to the last of its lines that are left, or null
 * when none is. The longest one says where the others should be, so that a bracket or a copy
 * somewhere else is not taken for one of them.
 */
export function locateRange(lines: string[], range: Anchor[]): [number, number] | null {
  for (const guide of range.toSorted((a, b) => b.code.trim().length - a.code.trim().length)) {
    const found = locate(lines, guide)
    if (found === null) {
      continue
    }
    const from = Math.max(0, found - range.length - SPREAD)
    const near = lines.slice(from, found + range.length + SPREAD)
    const all = range.flatMap((a) => {
      const line = a.line + found - guide.line - from
      const now = a === guide ? found - from : locate(near, { ...a, line })
      return now === null ? [] : [now + from]
    })
    return [Math.min(...all), Math.max(...all)]
  }
  return null
}
