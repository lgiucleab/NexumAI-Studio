/** Tests for the unchanged lines between a file's changes. */
import { expect, test } from 'vitest'
import type { DiffLine, Hunk } from '../../lib/api'
import { withGaps } from './gaps'

/** A hunk from `sign`, old and new line numbers. */
const hunk = (...lines: [string, number | null, number | null][]): Hunk => ({
  header: '@@',
  kept: false,
  patch: '',
  lines: lines.map(([kind, old, now]): DiffLine => ({ kind, old, new: now, text: 'x' }))
})

test('the lines before, between and after the changes, numbered on both sides', () => {
  // Line 3 became two; line 7 went.
  const first = hunk(['-', 3, null], ['+', null, 3], ['+', null, 4])
  const second = hunk([' ', 6, 7], ['-', 7, null])
  const parts = withGaps([first, second], 'a\nb\nC\nD\nd\ne\nf\nh\n')
  const seen = parts.map((p) => (p.gap ? p.hunk.lines.map((l) => [l.old, l.new, l.text]) : p.hunk))
  expect(seen).toEqual([
    [
      [1, 1, 'a'],
      [2, 2, 'b']
    ],
    first,
    [
      [4, 5, 'd'],
      [5, 6, 'e']
    ],
    second,
    [[8, 8, 'h']]
  ])
  expect(parts[0]!.hunk.header).toBe('@@ -1,2 +1,2 @@')
})

test('without the text there are only the changes', () => {
  const only = hunk(['+', null, 1])
  expect(withGaps([only], null)).toEqual([{ gap: false, hunk: only }])
  expect(withGaps([only], 'x\n')).toHaveLength(1)
})
