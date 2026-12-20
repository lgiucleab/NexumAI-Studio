/**
 * The Jump palette's matching (after Orca's `shared/palette-match`, trimmed to Nexum's fields):
 * the query is split into words and every word must match some field. A word's match is, best
 * first: the whole field, a whole word, the field's start, a word's start, inside a word, or the
 * same letters and digits once punctuation is dropped. "project/branch" must match that pair;
 * "#123" only reaches a pull request number, and a bare number reaches it too.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */

/** A parsed query: the words, and the whole text for whole-field matches. */
export type Query = { text: string; tokens: string[] }

/** What a row offers to match. */
export type Doc = {
  title: string
  branch?: string | null
  project?: string
  pr?: number | null
  keywords?: string[]
}

/** A match: lower `quality` ranks first; `ranges` mark the title. */
export type Match = { quality: number; ranges: [number, number][] }

/** Orca's limits: longer queries match nothing. */
const MAX_TOKENS = 16
const MAX_LENGTH = 2048

/** The query, or null when it is blank or too long. */
export function parseQuery(text: string): Query | null {
  const norm = text.trim().toLowerCase()
  if (!norm || norm.length > MAX_LENGTH) {
    return null
  }
  const tokens = [...new Set(norm.split(/\s+/))]
  return tokens.length > MAX_TOKENS ? null : { text: norm, tokens }
}

/** Letters and digits only, for the punctuation-free match. */
const compact = (s: string) => s.replaceAll(/[^\p{L}\p{N}]/gu, '')
/** Where each word of `s` starts. */
const wordStarts = (s: string) => [...s.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => m.index)

/** How well `token` matches `field` (0 best … 5), or null. */
function fieldClass(token: string, field: string): number | null {
  const f = field.toLowerCase()
  if (f === token) {
    return 0
  }
  const words = f.split(/[^\p{L}\p{N}]+/u)
  if (words.includes(token)) {
    return 1
  }
  if (f.startsWith(token)) {
    return 2
  }
  if (words.some((w) => w.startsWith(token))) {
    return 3
  }
  if (f.includes(token)) {
    return 4
  }
  const c = compact(token)
  return c.length >= 2 && compact(f).includes(c) ? 5 : null
}

/** The best class of `token` over `fields`, or null. */
function best(token: string, fields: (string | null | undefined)[]): number | null {
  let out: number | null = null
  for (const f of fields) {
    const c = f ? fieldClass(token, f) : null
    if (c !== null && (out === null || c < out)) {
      out = c
    }
  }
  return out
}

/** How one word matches the doc, or null. */
function tokenClass(token: string, doc: Doc, all: (string | null | undefined)[]): number | null {
  if (token.startsWith('#')) {
    return doc.pr != null && token.slice(1) === String(doc.pr) ? 0 : null
  }
  const slash = token.indexOf('/')
  if (slash > 0 && slash < token.length - 1) {
    const repo = best(token.slice(0, slash), [doc.project])
    const rest = best(token.slice(slash + 1), [doc.branch, doc.title])
    return repo === null || rest === null ? null : Math.max(repo, rest)
  }
  if (/^\d+$/.test(token) && doc.pr != null && token === String(doc.pr)) {
    return 0
  }
  return best(token, all)
}

/** Where the words matched in the title, merged and in order. */
function titleRanges(q: Query, title: string, whole: boolean): [number, number][] {
  if (whole) {
    return [[0, title.length]]
  }
  const t = title.toLowerCase()
  const starts = wordStarts(t)
  const out: [number, number][] = []
  for (const token of q.tokens) {
    if (token.startsWith('#') || token.includes('/')) {
      continue
    }
    // A word start beats the first place it occurs.
    const at = starts.find((s) => t.startsWith(token, s)) ?? t.indexOf(token)
    if (at !== -1) {
      out.push([at, at + token.length])
    }
  }
  out.sort((a, b) => a[0] - b[0])
  return out.reduce<[number, number][]>((acc, r) => {
    const last = acc.at(-1)
    if (last && r[0] <= last[1]) {
      last[1] = Math.max(last[1], r[1])
    } else {
      acc.push(r)
    }
    return acc
  }, [])
}

/** How `q` matches `doc`, or null when some word matches nothing. */
export function matchDoc(q: Query, doc: Doc): Match | null {
  const all = [doc.title, doc.branch, doc.project, ...(doc.keywords ?? [])]
  // The whole query equal to a field is Orca's strongest match.
  if (all.some((f) => f?.toLowerCase() === q.text)) {
    return { quality: 0, ranges: titleRanges(q, doc.title, doc.title.toLowerCase() === q.text) }
  }
  let worst = 0
  let sum = 0
  for (const token of q.tokens) {
    const c = tokenClass(token, doc, all)
    if (c === null) {
      return null
    }
    worst = Math.max(worst, c)
    sum += c
  }
  return { quality: worst * 1000 + sum + 1, ranges: titleRanges(q, doc.title, false) }
}
