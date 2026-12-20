/**
 * Settings search: Orca's matching and ranking, made smaller for Nexum's
 * settings. Exact beats starts-with beats contains; a section's name beats a
 * setting's title, which beats its description, then its keywords. Words may
 * come from different fields, and one typo is forgiven in words of four
 * letters or more (Latin or Cyrillic).
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */

/** What one search hit is matched against. `pane` marks a section's own entry. */
export type SearchEntry = {
  title: string
  description?: string
  keywords?: readonly string[]
  pane?: boolean
}

type Tier = { exact: number; prefix: number; substring: number }
const PANE: Tier = { exact: 900, prefix: 850, substring: 800 }
const TITLE: Tier = { exact: 700, prefix: 650, substring: 600 }
const DESCRIPTION: Tier = { exact: 500, prefix: 450, substring: 400 }
const KEYWORD: Tier = { exact: 300, prefix: 250, substring: 200 }
// Below every whole-query tier: words spread over one entry's fields only fill gaps.
const ALL_WORDS = 100
const PANE_TYPO = 80
const TITLE_TYPO = 60
const ANY_TYPO = 40
/** An empty query keeps everything, in order. */
const EMPTY = 1
const TYPO_MIN = 4
/** Longer queries are pasted text, not a search. */
const MAX_QUERY = 2048
const WORD = /[\p{L}\p{N}]+/gu

/** `text` lowercased, without accents; Turkish ı folds to i, so plain queries match. */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replaceAll('ı', 'i')
}

/** The words of folded text. */
const words = (folded: string) => folded.match(WORD) ?? []

/** 'latin' or 'cyrillic' when a typo may be forgiven in `word`, else null. */
function typoScript(word: string): 'latin' | 'cyrillic' | null {
  if (word.length < TYPO_MIN) {
    return null
  }
  const latin = /^[a-z0-9]+$/.test(word) && /[a-z]/.test(word)
  const cyrillic = /^[а-яё0-9]+$/.test(word) && /[а-яё]/.test(word)
  return latin ? 'latin' : cyrillic ? 'cyrillic' : null
}

/** One substitution, insertion, deletion or swap of neighbours apart, in one script. */
function oneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || typoScript(a) === null) {
    return false
  }
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) {
    i++
  }
  if (i === a.length && i === b.length) {
    return true
  }
  if (a.length === b.length) {
    const swapped = a[i] === b[i + 1] && a[i + 1] === b[i]
    return a.slice(i + 1) === b.slice(i + 1) || (swapped && a.slice(i + 2) === b.slice(i + 2))
  }
  return a.length < b.length ? a.slice(i) === b.slice(i + 1) : a.slice(i + 1) === b.slice(i)
}

/** Whether `token` names `word`: starts it, or (with `typo`) is one edit from the whole word. */
const hits = (token: string, word: string, typo: boolean) =>
  word.startsWith(token) || (typo && oneEdit(token, word))

/** The tier's score for the whole query against one field, or 0. */
function tier(query: string, field: string | undefined, t: Tier): number {
  if (!field) {
    return 0
  }
  return field === query
    ? t.exact
    : field.startsWith(query)
      ? t.prefix
      : field.includes(query)
        ? t.substring
        : 0
}

/** Every token names a word of `pool`, with or without typos. */
const allHit = (tokens: string[], pool: string[], typo: boolean) =>
  tokens.every((tok) => pool.some((w) => hits(tok, w, typo)))

/** How well `query` matches `entry`; 0 for no match. */
export function score(query: string, entry: SearchEntry): number {
  if (query.length > MAX_QUERY) {
    return 0
  }
  const q = fold(query.trim())
  if (!q) {
    return EMPTY
  }
  const titleTier = entry.pane ? PANE : TITLE
  const title = fold(entry.title)
  const byTitle = tier(q, title, titleTier)
  if (byTitle) {
    return byTitle
  }
  const description = entry.description ? fold(entry.description) : undefined
  const keywords = (entry.keywords ?? []).map(fold)
  const whole = Math.max(
    tier(q, description, DESCRIPTION),
    ...keywords.map((k) => tier(q, k, KEYWORD))
  )
  const tokens = words(q)
  const titleWords = words(title)
  // Every word starts a word of the title ("family font"): above description hits.
  if (tokens.length > 1 && allHit(tokens, titleWords, false)) {
    const inOrder = titleWords.join(' ').includes(tokens.join(' '))
    return Math.max(whole, titleTier.substring - (inOrder ? 20 : 40))
  }
  if (whole || tokens.length === 0) {
    return whole
  }
  const pool = [...titleWords, ...words(description ?? ''), ...keywords.flatMap(words)]
  if (tokens.length > 1 && allHit(tokens, pool, false)) {
    return ALL_WORDS
  }
  if (allHit(tokens, titleWords, true)) {
    return entry.pane ? PANE_TYPO : TITLE_TYPO
  }
  return allHit(tokens, pool, true) ? ANY_TYPO : 0
}

/** The items that match `query`, best first; equal scores keep their order. */
export function rank<T>(
  query: string,
  items: readonly T[],
  entryOf: (item: T) => SearchEntry
): { item: T; score: number }[] {
  return items
    .map((item, index) => ({ item, index, score: score(query, entryOf(item)) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ item, score: s }) => ({ item, score: s }))
}

/** The [start, end) ranges of `title` (in its own characters) that `query` matched. */
export function matchRanges(title: string, query: string): [number, number][] {
  // Fold one character at a time, remembering where each folded character came from.
  let folded = ''
  const from: number[] = []
  for (let i = 0; i < title.length; i++) {
    for (const c of fold(title[i])) {
      folded += c
      from.push(i)
    }
  }
  /** The title range of folded [start, end). */
  const range = (start: number, end: number): [number, number] => [from[start], from[end - 1] + 1]
  const q = fold(query.trim())
  if (!q) {
    return []
  }
  const at = folded.indexOf(q)
  if (at !== -1) {
    return [range(at, at + q.length)]
  }
  const found: [number, number][] = []
  for (const tok of words(q)) {
    const start = [...folded.matchAll(WORD)].find((m) => m[0].startsWith(tok))?.index
    if (start !== undefined) {
      found.push(range(start, start + tok.length))
    }
  }
  return found.sort((a, b) => a[0] - b[0])
}
