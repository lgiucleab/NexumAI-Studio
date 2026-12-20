/** Tests for a terminal's recent images (the footer's chips). */
import { beforeEach, expect, test, vi } from 'vitest'
import { termImages } from './images'

beforeEach(() => termImages.clear('k'))

/** An image named `name`. */
const image = (name: string) => ({
  name,
  path: `/x/${name}`,
  size: 1,
  url: `blob:${name}`,
  pasted: false
})

test('newest first, at most five; one pushed out frees its URL', () => {
  const revoke = vi.fn()
  URL.revokeObjectURL = revoke
  for (const n of ['a', 'b', 'c', 'd', 'e', 'f']) {
    termImages.add('k', image(n))
  }
  expect(termImages.list('k').map((i) => i.name)).toEqual(['f', 'e', 'd', 'c', 'b'])
  expect(revoke).toHaveBeenCalledWith('blob:a')
})

test('the same file again moves to the front instead of repeating', () => {
  termImages.add('k', image('a'))
  termImages.add('k', image('b'))
  termImages.add('k', image('a'))
  expect(termImages.list('k').map((i) => i.name)).toEqual(['a', 'b'])
})

test('the list is stable between changes, and subscribers hear each change', () => {
  const heard = vi.fn()
  const stop = termImages.subscribe(heard)
  expect(termImages.list('k')).toBe(termImages.list('k'))
  termImages.add('k', image('a'))
  expect(heard).toHaveBeenCalledTimes(1)
  stop()
  termImages.clear('k')
  expect(heard).toHaveBeenCalledTimes(1)
  expect(termImages.list('k')).toEqual([])
})
