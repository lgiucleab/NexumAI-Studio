/** Tests for the Files tab's git letters. */
import { expect, test } from 'vitest'
import { statusLetter, statusLetters } from './tree'

test('git status codes become one letter', () => {
  expect(statusLetter(' M')).toBe('M')
  expect(statusLetter('A ')).toBe('A')
  expect(statusLetter('??')).toBe('U')
  expect(statusLetter('UU')).toBe('U')
  expect(statusLetter(' D')).toBe('D')
})

test('a folder is new when all its changes are, else changed', () => {
  const of = (path: string, code: string) => ({ path, code })
  const letters = statusLetters([of('a/b/new.ts', '??'), of('a/old.ts', ' M'), of('top.ts', ' D')])
  expect(Object.fromEntries(letters)).toEqual({
    'a/b/new.ts': 'U',
    'a/b': 'U',
    'a/old.ts': 'M',
    a: 'M',
    'top.ts': 'D'
  })
})
