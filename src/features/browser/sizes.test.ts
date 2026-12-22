/** Tests for where a page goes at a chosen screen size. */
import { expect, test } from 'vitest'
import { placed, screenSize, SIZES } from './sizes'

const area = { x: 100, y: 50, width: 600, height: 900 }

test('without a size the page fills its area', () => {
  expect(placed(area, undefined)).toEqual({ rect: area, fit: 1 })
})

test('a small screen sits in the middle of the area, at its true size', () => {
  const phone = { id: 'custom', width: 400, height: 800 } as const
  expect(placed(area, phone)).toEqual({
    rect: { x: 200, y: 50, width: 400, height: 800 },
    fit: 1
  })
})

test('a screen larger than the area is drawn smaller, never cut', () => {
  const laptop = { id: 'custom', width: 1200, height: 800 } as const
  expect(placed(area, laptop)).toEqual({
    rect: { x: 100, y: 50, width: 600, height: 400 },
    fit: 0.5
  })
  const tall = { id: 'custom', width: 600, height: 1800 } as const
  expect(placed(area, tall)).toEqual({ rect: { x: 250, y: 50, width: 300, height: 900 }, fit: 0.5 })
})

test('a page never shrinks to nothing while its area is still being laid out', () => {
  expect(placed({ x: 0, y: 0, width: 0, height: 0 }, SIZES[0]).fit).toBe(1)
})

test('a typed size is whole and stays within reason', () => {
  expect(screenSize('800', '600')).toEqual({ id: 'custom', width: 800, height: 600 })
  for (const bad of ['', '0', '-5', '99999', 'abc', '10.5']) {
    expect(screenSize(bad, '600')).toBeNull()
  }
})
