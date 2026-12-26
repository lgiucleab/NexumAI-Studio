/**
 * Quick Open's matching (Phase 4 §6.5.4): every word typed must be in the path, whole or in pieces
 * ("authlim" finds `auth/limit.ts`). A match in the file's name beats one in its folders, a file
 * opened lately beats another as good, and files git ignores come last.
 */

/** A file found: its path and which parts of it matched. */
export type Found = { path: string; ranges: [number, number][]; recent: boolean; ignored: boolean }

/** The most files shown. */
export const MAX_FOUND = 50

/** What was typed: the words to find, and the line after a colon (`limit:42` or `limit:42:7`). */
export function parse(typed: string): { words: string[]; line?: number; column?: number } {
  const m = /^(.*?):(\d+)(?::(\d+))?:?$/.exec(typed.trim())
  const text = m ? m[1]! : typed.trim().replace(/:$/, '')
  return {
    // Windows paths are pasted with backslashes; git's have slashes.
    words: text.toLowerCase().replaceAll('\\', '/').split(/\s+/).filter(Boolean),
    ...(m && { line: Math.max(1, Number(m[2])) }),
    ...(m?.[3] && { column: Math.max(1, Number(m[3])) })
  }
}

/** Whether a word of the path starts at `at`; `path` keeps its case, for camelCase names. */
function startsWord(path: string, at: number): boolean {
  return (
    at === 0 || /[^a-z0-9]/i.test(path[at - 1]!) || /[a-z][A-Z]/.test(path.slice(at - 1, at + 1))
  )
}

/** How well a word matches (0 is best) and where, or null. */
function match(word: string, path: string, low: string, name: number) {
  const whole = (at: number, base: number) => ({
    score: base + (startsWord(path, at) ? 0 : 1),
    ranges: [[at, at + word.length]] as [number, number][]
  })
  const inName = low.indexOf(word, name)
  if (inName === name) {
    return whole(name, 0)
  }
  if (inName !== -1) {
    return whole(inName, 1)
  }
  const inPath = low.indexOf(word)
  if (inPath !== -1) {
    return whole(inPath, 3)
  }
  // In pieces, each as long as it can be; a single letter only counts at the start of a word.
  const ranges: [number, number][] = []
  let from = 0
  let rest = word
  while (rest) {
    let long = 0
    let found = -1
    for (let n = 1; n <= rest.length; n++) {
      let at = low.indexOf(rest.slice(0, n), from)
      while (n === 1 && at !== -1 && !startsWord(path, at)) {
        at = low.indexOf(rest[0]!, at + 1)
      }
      if (at === -1 && n > 1) {
        break
      }
      if (at !== -1) {
        long = n
        found = at
      }
    }
    if (!long) {
      return null
    }
    ranges.push([found, found + long])
    from = found + long
    rest = rest.slice(long)
  }
  return { score: 4 + ranges.length, ranges }
}

/** The files that match, best first; with nothing typed, the recent ones and then the rest. */
export function find(
  words: string[],
  files: string[],
  ignored: string[],
  recents: string[]
): Found[] {
  const lately = new Map(recents.map((path, i) => [path, i]))
  const found: (Found & { score: number })[] = []
  const add = (paths: string[], skipped: boolean) => {
    for (const path of paths) {
      const low = path.toLowerCase()
      const name = path.lastIndexOf('/') + 1
      const all = []
      for (const word of words) {
        const m = match(word, path, low, name)
        if (!m) {
          break
        }
        all.push(m)
      }
      if (all.length === words.length) {
        found.push({
          path,
          ignored: skipped,
          recent: lately.has(path),
          score: all.reduce((n, m) => n + m.score, 0),
          ranges: merge(all.flatMap((m) => m.ranges))
        })
      }
    }
  }
  add(files, false)
  add(ignored, true)
  const age = (f: Found) => lately.get(f.path) ?? Infinity
  return found
    .toSorted(
      (a, b) =>
        Number(a.ignored) - Number(b.ignored) ||
        a.score - b.score ||
        (age(a) === age(b) ? 0 : age(a) - age(b)) ||
        a.path.length - b.path.length ||
        a.path.localeCompare(b.path)
    )
    .slice(0, MAX_FOUND)
}

/** Ranges in order, with those that touch made one. */
function merge(ranges: [number, number][]): [number, number][] {
  const out: [number, number][] = []
  for (const [a, b] of ranges.toSorted((x, y) => x[0] - y[0])) {
    const last = out.at(-1)
    if (last && a <= last[1]) {
      last[1] = Math.max(last[1], b)
    } else {
      out.push([a, b])
    }
  }
  return out
}
