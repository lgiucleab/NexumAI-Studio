/** Tests for the rail's sampling. */
import { expect, test } from 'vitest'
import { sample } from './MessageRail'

test('a long chat keeps the first and last marks and spreads the rest', () => {
  const all = Array.from({ length: 100 }, (_, i) => i)
  const some = sample(all, 5)
  expect(some).toEqual([0, 25, 50, 74, 99])
  expect(sample([1, 2], 5)).toEqual([1, 2])
})
