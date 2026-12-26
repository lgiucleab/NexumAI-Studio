/** Tests for the code shown over a review comment. */
import { expect, test } from 'vitest'
import { tail } from './hunk'

test('the last lines keep their numbers on both sides', () => {
  const hunk = '@@ -10,4 +20,5 @@ fn main() {\n a\n-b\n+c\n+d\n e\n\\ No newline at end of file'
  expect(tail(hunk, 2)).toBe('@@ -12,1 +22,2 @@\n+d\n e\n')
  expect(tail(hunk, 9)).toBe('@@ -10,3 +20,4 @@\n a\n-b\n+c\n+d\n e\n')
})
