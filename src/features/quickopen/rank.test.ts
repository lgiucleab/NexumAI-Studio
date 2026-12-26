/** Tests of Quick Open's matching and order. */
import { expect, test } from 'vitest'
import { find, parse } from './rank'

const files = [
  'docs/auth-limits.md',
  'src/auth/limit.test.ts',
  'src/auth/limit.ts',
  'src/components/QuickOpen.tsx',
  'src/main.ts'
]
const paths = (typed: string, recents: string[] = [], ignored: string[] = []) =>
  find(parse(typed).words, files, ignored, recents).map((f) => f.path)

test('a line and a column after colons', () => {
  expect(parse('authlim:42')).toEqual({ words: ['authlim'], line: 42 })
  expect(parse(' src\\a.ts:3:9 ')).toEqual({ words: ['src/a.ts'], line: 3, column: 9 })
  expect(parse('limit:')).toEqual({ words: ['limit'] })
  expect(parse(':12')).toEqual({ words: [], line: 12 })
})

test('names beat folders, words can be apart or in pieces', () => {
  expect(paths('main')).toEqual(['src/main.ts'])
  expect(paths('limit')).toEqual([
    'src/auth/limit.ts',
    'src/auth/limit.test.ts',
    'docs/auth-limits.md'
  ])
  expect(paths('test auth')).toEqual(['src/auth/limit.test.ts'])
  expect(paths('authlim')).toHaveLength(3)
  expect(paths('qo')).toEqual(['src/components/QuickOpen.tsx'])
  expect(paths('zzz')).toEqual([])
})

test('recent files first among equals, ignored ones last, and what matched is marked', () => {
  expect(paths('authlim', ['src/auth/limit.test.ts'])[0]).toBe('src/auth/limit.test.ts')
  expect(paths('limit', [], ['dist/limit.ts']).at(-1)).toBe('dist/limit.ts')
  expect(paths('', ['src/main.ts', 'docs/auth-limits.md']).slice(0, 2)).toEqual([
    'src/main.ts',
    'docs/auth-limits.md'
  ])
  const [best] = find(['authlim'], ['src/auth/limit.ts'], [], [])
  expect(best!.ranges).toEqual([
    [4, 8],
    [9, 12]
  ])
})
