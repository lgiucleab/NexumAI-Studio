/** Tests for the lines of the Git graph. */
import { expect, test } from 'vitest'
import type { GraphCommit } from '../../lib/api'
import { lanes } from './lanes'

/** A commit with its parents. */
const c = (id: string, ...parents: string[]): GraphCommit => ({
  id,
  parents,
  refs: [],
  author: 'A',
  at: 0,
  subject: id
})

test('a side branch gets its own line and joins where it started', () => {
  // main: d → b → a; side: c → b.
  const rows = lanes([c('d', 'b'), c('c', 'b'), c('b', 'a'), c('a')])
  expect(rows.map((r) => [r.at, r.color])).toEqual([
    [0, 0],
    [1, 1],
    [0, 0],
    [0, 0]
  ])
  expect(rows[2]!.input.map((l) => l.id)).toEqual(['b', 'b'])
  expect(rows[2]!.output).toEqual([{ id: 'a', color: 0 }])
  expect(rows[3]!.output).toEqual([])
})

test('a merge starts a line for what it brought in', () => {
  const rows = lanes([c('m', 'b', 's'), c('s', 'a'), c('b', 'a'), c('a')])
  expect(rows[0]!.output).toEqual([
    { id: 'b', color: 0 },
    { id: 's', color: 1 }
  ])
  expect([rows[1]!.at, rows[1]!.color]).toEqual([1, 1])
})
