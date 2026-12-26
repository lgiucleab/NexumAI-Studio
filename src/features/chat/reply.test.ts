/** Tests for the quote a reply carries. */
import { expect, test } from 'vitest'
import { excerptOf, quoteOf, withQuote } from './reply'

test('a reply quotes the message and is read back as quote and words', () => {
  const sent = withQuote('Does it cover the API?', {
    agent: 'Claude',
    text: '## Done\n\n- The limiter is in place'
  })
  expect(sent).toBe(
    '> Replying to the earlier message from Claude:\n> Done\n>\n> The limiter is in place\n\nDoes it cover the API?'
  )
  expect(quoteOf(sent)).toEqual({
    excerpt: 'Done\n\nThe limiter is in place',
    rest: 'Does it cover the API?'
  })
})

test('a reply to a reply quotes only its own words; a long message is cut', () => {
  const first = withQuote('And now?', { agent: null, text: 'One' })
  expect(excerptOf(first)).toBe('And now?')
  expect(Array.from(excerptOf('é'.repeat(900)))).toHaveLength(500)
})

test('no target sends the words as they are, and ordinary quotes are no reply', () => {
  expect(withQuote('hi', null)).toBe('hi')
  expect(quoteOf('> Replying to nobody\nhi')).toBeNull()
  expect(quoteOf('> Replying to my earlier message:\nhi')).toBeNull()
})
