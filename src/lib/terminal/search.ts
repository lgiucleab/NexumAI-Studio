/**
 * Terminal find's search options and a guarded search call (spec Phase 3 item 12).
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { ISearchOptions } from '@xterm/addon-search'

/** Orca's match colours; xterm needs hex, and these stay visible over any terminal theme. */
const DECORATIONS = {
  matchBackground: '#5c4a00',
  matchBorder: '#5c4a00',
  matchOverviewRuler: '#ffcc00',
  activeMatchBackground: '#c4580e',
  activeMatchBorder: '#ffcf6b',
  activeMatchColorOverviewRuler: '#ff9900'
}

/** Options for one search; decorations always, or the addon never reports its results. */
export function searchOptions(s: {
  caseSensitive: boolean
  regex: boolean
  wholeWord?: boolean
  incremental?: boolean
}): ISearchOptions {
  return {
    caseSensitive: s.caseSensitive,
    regex: s.regex,
    wholeWord: s.wholeWord ?? false,
    incremental: s.incremental ?? false,
    decorations: DECORATIONS
  }
}

/**
 * Runs `search`. A half-typed regex (`(`) clears the matches instead of throwing; xterm's
 * error for a highlight of negative width (a narrow, unreflowed view) is dropped, the
 * match having been reached already.
 */
export function safeFind(
  search: (term: string, options?: ISearchOptions) => boolean,
  term: string,
  options?: ISearchOptions
): boolean {
  try {
    return search(term, options)
  } catch (error) {
    if (error instanceof Error && /only accepts positive integers/i.test(error.message)) {
      return false
    }
    if (options?.regex && error instanceof SyntaxError) {
      return search('', options)
    }
    throw error
  }
}
