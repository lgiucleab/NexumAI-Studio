/** Tests for the quote "Add to chat" writes. */
import { expect, test } from 'vitest'
import { quoteFor } from './addToChat'

test('a quote names its file and lines, and keeps the indentation', () => {
  expect(quoteFor({ path: 'src/a.ts', from: 3, to: 5 }, '  if (a) {\n\n  }\n')).toBe(
    'From `src/a.ts:3-5`:\n>   if (a) {\n>\n>   }\n\n'
  )
  expect(quoteFor({ path: 'a.ts', from: 3, to: 3 }, 'x')).toContain('From `a.ts:3`:')
  expect(quoteFor({ path: 'README.md' }, 'x')).toContain('From `README.md`:')
})

test('no line break carries text out of the quote', () => {
  expect(quoteFor('terminal', 'a\r\nb\rc\u2028d')).toBe(
    'From the terminal:\n> a\n> b\n> c\n> d\n\n'
  )
})
