/** Tests for finding text in a chat. */
import { expect, test } from 'vitest'
import { findMatches, rangesIn } from './findMatches'
import { withQuote } from './reply'
import type { Item } from './transcript'

const user = (key: string, text: string): Item => ({ kind: 'user', key, text, attachments: [] })
const answer = (key: string, text: string): Item => ({ kind: 'text', key, text })

test('every hit of messages and answers, in any case, oldest first', () => {
  const items = [user('0', 'Add a Limiter'), answer('1', 'limiter, LIMITER'), user('2', 'no')]
  expect(findMatches(items, 'limiter')).toEqual([
    { key: '0', nth: 0 },
    { key: '1', nth: 0 },
    { key: '1', nth: 1 }
  ])
  expect(findMatches(items, '  ')).toEqual([])
})

test("a reply's heading, which the chat does not show, is not searched", () => {
  const sent = withQuote('Why?', { agent: 'Claude', text: 'Done' })
  expect(findMatches([user('0', sent)], 'replying')).toEqual([])
  expect(findMatches([user('0', sent)], 'done')).toHaveLength(1)
})

test('hits in a row span formatting, not paragraphs, and leave buttons out', () => {
  const row = document.createElement('div')
  row.innerHTML =
    '<p>The lim<b>iter</b> and</p><p>İ limiter</p><button>limiter</button><p>lim</p><p>iter</p>'
  expect(rangesIn(row, 'Limiter').map((r) => r.toString())).toEqual(['limiter', 'limiter'])
})
