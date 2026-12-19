/** Tests for fitting a converted image within the agents' size limits. */
import { expect, test } from 'vitest'
import { encodeWithinLimit, sizeWithinEdge } from './fit'

test('a long edge over the limit scales down, keeping the shape; a small image stays', () => {
  expect(sizeWithinEdge({ width: 4032, height: 3024 }, 2000)).toEqual({ width: 2000, height: 1500 })
  expect(sizeWithinEdge({ width: 800, height: 600 }, 2000)).toEqual({ width: 800, height: 600 })
})

test('an encoding over the byte limit is redone smaller until it fits', async () => {
  const sizes: number[] = []
  const out = await encodeWithinLimit(
    { width: 2000, height: 1000 },
    (size) => {
      sizes.push(size.width)
      return size.width * size.height
    },
    (n) => n,
    500_000
  )
  expect(out).toBeLessThanOrEqual(500_000)
  expect(sizes[0]).toBe(2000)
  expect(sizes.length).toBeGreaterThan(1)
})
