/** Tests for which lines agents wrote. */
import { expect, test } from 'vitest'
import type { AgentEdit } from '../../lib/api'
import { writers } from './agents'

const edit = (title: string, unified: string): AgentEdit => ({
  sessionId: title,
  client: 'claude',
  title,
  at: 0,
  unified
})
/** Who wrote each line of `text`: "2 a, 3 b". */
const who = (text: string, ...edits: AgentEdit[]) =>
  [...writers(text, edits)]
    .sort(([a], [b]) => a - b)
    .map(([line, e]) => `${line} ${e.title}`)
    .join(', ')

const added = edit('a', '@@ -1,2 +1,4 @@\n top\n+const x = 1\n+const y = 2\n end\n')

test('added lines are marked, the ones around them are not', () => {
  expect(who('top\nconst x = 1\nconst y = 2\nend', added)).toBe('2 a, 3 a')
})

test('they are followed when lines come before them, and with Windows line ends', () => {
  expect(who('new\r\nnew\r\ntop\r\nconst x = 1\r\nconst y = 2\r\nend', added)).toBe('4 a, 5 a')
})

test('a line someone changed loses its mark', () => {
  expect(who('top\nconst x = 100\nconst y = 2\nend', added)).toBe('3 a')
})

test('the same text elsewhere is not marked', () => {
  expect(who('else\nconst x = 1\nother', added)).toBe('')
  const brace = edit('b', '@@ -1,2 +1,3 @@\n run()\n+}\n next()\n')
  expect(who('other()\n}\nnext()\nrun()\n}\nnext()', brace)).toBe('5 b')
})

test('the newest edit of a line is the one shown', () => {
  const newer = edit('n', '@@ -1,3 +1,3 @@\n top\n-const x = 0\n+const x = 1\n const y = 2\n')
  expect(who('top\nconst x = 1\nconst y = 2\nend', newer, added)).toBe('2 n, 3 a')
})
