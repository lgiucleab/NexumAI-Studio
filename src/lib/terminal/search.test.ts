/** Tests for terminal find's options and its guarded search call. */
import { expect, test, vi } from 'vitest'
import { safeFind, searchOptions } from './search'

test('options carry the toggles and always the decorations', () => {
  const o = searchOptions({ caseSensitive: true, regex: false })
  expect(o).toMatchObject({ caseSensitive: true, regex: false, incremental: false })
  // Without decorations the addon never reports its result count.
  expect(o.decorations?.activeMatchBackground).toBe('#c4580e')
  expect(searchOptions({ caseSensitive: false, regex: true, incremental: true }).incremental).toBe(
    true
  )
})

test('a half-typed regex clears the matches instead of throwing', () => {
  const search = vi.fn((term: string) => {
    if (term === '(') {
      throw new SyntaxError('Unterminated group')
    }
    return false
  })
  expect(safeFind(search, '(', searchOptions({ caseSensitive: false, regex: true }))).toBe(false)
  expect(search).toHaveBeenLastCalledWith('', expect.anything())
})

test("xterm's negative-width highlight error is swallowed; others are not", () => {
  const narrow = () => {
    throw new Error('This API only accepts positive integers')
  }
  expect(safeFind(narrow, 'x')).toBe(false)
  const broken = () => {
    throw new Error('boom')
  }
  expect(() => safeFind(broken, 'x')).toThrow('boom')
})
