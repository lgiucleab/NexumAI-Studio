/** Tests for selecting several chats and folding child chats. */
import { beforeEach, expect, test } from 'vitest'
import { useSelection } from './selection'

const plain = { shiftKey: false, metaKey: false, ctrlKey: false }
const add = { ...plain, metaKey: true }
const range = { ...plain, shiftKey: true }
const click = (id: string, e = plain) => useSelection.getState().click(id, e)
const ids = () => useSelection.getState().ids

beforeEach(() =>
  useSelection.setState({ ids: [], anchor: null, order: [['a', 'b', 'c', 'd'], ['x']], folded: [] })
)

test('a plain click opens and clears; ⌘ and Ctrl add and remove', () => {
  expect(click('a')).toBe(false)
  expect(click('a', add)).toBe(true)
  click('c', { ...plain, ctrlKey: true })
  expect(ids()).toEqual(['a', 'c'])
  click('a', add)
  expect(ids()).toEqual(['c'])
  click('b')
  expect(ids()).toEqual([])
})

test('Shift takes the range from the last clicked chat, either way', () => {
  click('c')
  click('a', range)
  expect(ids()).toEqual(['a', 'b', 'c'])
  click('d', range)
  expect(ids()).toEqual(['a', 'b', 'c', 'd'])
})

test('a range never crosses projects or takes chats that are not shown', () => {
  click('a')
  click('x', range)
  expect(ids()).toEqual(['x'])
  click('folded-away', range)
  expect(ids()).toEqual(['x', 'folded-away'])
})

test('folds are remembered', () => {
  useSelection.getState().toggleFold('a')
  expect(JSON.parse(localStorage.getItem('nexum.foldedChats')!)).toEqual(['a'])
  useSelection.getState().toggleFold('a')
  expect(useSelection.getState().folded).toEqual([])
})
