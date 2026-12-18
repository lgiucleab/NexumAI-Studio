/** Tests for the shared drag helpers: where a drop lands matches arrayMove. */
import { arrayMove } from '@dnd-kit/sortable'
import { expect, test } from 'vitest'
import { dropSide } from './dnd'

test('the marker side matches where arrayMove puts the item', () => {
  const list = ['a', 'b', 'c', 'd']
  // c onto a: lands before a.
  expect(dropSide(2, 0)).toBe('before')
  expect(arrayMove(list, 2, 0)).toEqual(['c', 'a', 'b', 'd'])
  // a onto c: lands after c.
  expect(dropSide(0, 2)).toBe('after')
  expect(arrayMove(list, 0, 2)).toEqual(['b', 'c', 'a', 'd'])
})

test('no marker on the dragged item itself or outside the list', () => {
  expect(dropSide(1, 1)).toBeNull()
  expect(dropSide(-1, 2)).toBeNull()
  expect(dropSide(2, -1)).toBeNull()
})
