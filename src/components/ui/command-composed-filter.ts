/**
 * The command list's filter: cmdk's ranking, retried on composed (NFC) text so a name macOS
 * stored decomposed (NFD) still matches what the user typed.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { defaultFilter } from 'cmdk'

const NON_ASCII = /[^\p{ASCII}]/u

/** NFC form of non-ASCII text (ASCII is returned as is), lowercased first. */
const composeLowerText = (text: string): string => {
  const lower = text.toLowerCase()
  return NON_ASCII.test(lower) ? lower.normalize('NFC') : lower
}

/** cmdk's default ranking, retried on NFC text so a name stored decomposed (NFD) still matches. */
export function composedCommandFilter(value: string, search: string, keywords?: string[]): number {
  const score = defaultFilter(value, search, keywords)
  if (score > 0) {
    return score
  }
  // Only a non-ASCII query can gain a match from composing the text.
  const lower = search.toLowerCase()
  if (!NON_ASCII.test(lower)) {
    return 0
  }
  return defaultFilter(
    composeLowerText(value),
    lower.normalize('NFC'),
    keywords?.map(composeLowerText)
  )
}
