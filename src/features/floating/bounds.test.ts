/** Tests for where the floating terminal sits. */
import { beforeEach, expect, test } from 'vitest'
import { anchor, clamp, defaultBounds, maximized, parse, resize, resolve } from './bounds'

const view = { width: 1280, height: 800 }

test('it starts bottom right, above the status bar', () => {
  expect(defaultBounds(view)).toEqual({ left: 336, top: 156, width: 920, height: 560 })
})

test('it never leaves the window or shrinks past its smallest size', () => {
  expect(clamp({ left: -50, top: 0, width: 100, height: 100 }, view)).toEqual({
    left: 8,
    top: 36,
    width: 420,
    height: 280
  })
  expect(clamp({ left: 1200, top: 790, width: 600, height: 300 }, view)).toMatchObject({
    left: 672,
    top: 492
  })
})

test('it keeps its distance to the nearest corner when the window changes size', () => {
  const kept = anchor({ left: 700, top: 400, width: 500, height: 300 }, view)
  expect(resolve(kept, { width: 1600, height: 1000 })).toEqual({
    left: 1020,
    top: 600,
    width: 500,
    height: 300
  })
})

test('an edge moves alone: the opposite one stays, also at the smallest size', () => {
  const b = { left: 300, top: 200, width: 500, height: 300 }
  expect(resize(b, 'w', 40, 0, view)).toEqual({ left: 340, top: 200, width: 460, height: 300 })
  expect(resize(b, 'nw', 400, 400, view)).toEqual({ left: 380, top: 220, width: 420, height: 280 })
  expect(resize(b, 'se', 5000, 5000, view)).toEqual({
    left: 300,
    top: 200,
    width: 972,
    height: 592
  })
})

test('maximized leaves the title bar and the status bar free', () => {
  expect(maximized(view)).toEqual({ left: 12, top: 36, width: 1256, height: 728 })
})

beforeEach(() => localStorage.clear())
test('a saved place that is not one counts as none', () => {
  expect(parse('{"width":"9"}')).toBeNull()
  expect(parse('nope')).toBeNull()
  expect(parse(null)).toBeNull()
  const kept = anchor({ left: 10, top: 40, width: 500, height: 300 }, view)
  expect(parse(JSON.stringify(kept))).toEqual(kept)
})
