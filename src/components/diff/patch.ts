/**
 * A review chunk (`git::review::Hunk`) as patch text for the diff view. Rust makes every patch,
 * so nothing is diffed here.
 */
import type { Hunk } from '../../lib/api'

/** A review chunk as patch text: its header, then each line with its sign. */
export function hunkPatch(hunk: Hunk): string {
  return `${[hunk.header, ...hunk.lines.map((l) => l.kind + l.text)].join('\n')}\n`
}
