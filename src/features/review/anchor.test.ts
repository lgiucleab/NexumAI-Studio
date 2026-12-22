/** Tests for finding a comment's line again after edits. */
import { expect, test } from 'vitest'
import { alike, anchorAt, locate } from './anchor'

const FILE = ['a() {', '  let count = 1', '}', 'b() {', '  let total = 2', '}']

test('a line keeps its comment when lines come before it', () => {
  const at = anchorAt(FILE, 5)
  expect(locate(['// new', '// two', ...FILE], at)).toBe(7)
})

test('of two lines with the same text, the one between the same lines wins', () => {
  const lines = ['x', 'same()', 'y', 'z', 'same()', 'w']
  const at = anchorAt(lines, 5)
  // Everything moved down, so the first one is where the second was.
  expect(locate(['1', '2', '3', ...lines], at)).toBe(8)
  expect(locate(lines, { ...at, around: [null, null] })).toBe(5)
})

test('a changed line is still the same line; a replaced one is gone', () => {
  const at = anchorAt(FILE, 2)
  const edited = FILE.with(1, '  const count = 10')
  expect(locate(edited, at)).toBe(2)
  expect(locate(FILE.with(1, '  return render(page)'), at)).toBeNull()
  expect(alike('abc', 'xyz')).toBe(0)
})

test('a bare bracket is found by its neighbors only', () => {
  const at = anchorAt(FILE, 6)
  expect(locate(['b() {', '  let total = 2', '}'], at)).toBe(3)
  expect(locate(['q() {', '  other()', '}'], at)).toBeNull()
})
