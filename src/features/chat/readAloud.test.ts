/** Tests for reading a reply aloud: what is said, and that one reply is read at a time. */
import { beforeEach, expect, test, vi } from 'vitest'
import { readAloud, sentences, stopReading, useReading } from './readAloud'

/** What the voices were asked to say. */
let said: SpeechSynthesisUtterance[] = []
const cancel = vi.fn()
beforeEach(() => {
  said = []
  const voices = [
    { lang: 'en-US', localService: false, default: true, name: 'cloud' },
    { lang: 'de-DE', localService: true, default: true, name: 'Anna' },
    { lang: 'en-GB', localService: true, default: false, name: 'Daniel' }
  ]
  vi.stubGlobal('speechSynthesis', {
    getVoices: () => voices,
    speak: (u: SpeechSynthesisUtterance) => said.push(u),
    cancel
  })
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class {
      constructor(public text: string) {}
    }
  )
})

test('code and addresses are skipped, lists and tables read as sentences', () => {
  const reply = [
    '## Done',
    'I fixed `login`. See [the guide](https://a.dev/x) or https://b.dev/y',
    '```ts\nconst secret = 1\n```',
    '- First **one**\n- Second one',
    '| A | B |\n| - | - |\n| 1 | 2 |',
    '---'
  ].join('\n\n')
  expect(sentences(reply)).toEqual([
    'Done',
    'I fixed login.',
    'See the guide or',
    'First one',
    'Second one',
    'A, B',
    '1, 2'
  ])
})

test('reads with a voice of this computer, one reply at a time, until its end', () => {
  readAloud('s1:a', 'One. Two.')
  expect(said.map((u) => [u.text, u.voice?.name])).toEqual([
    ['One.', 'Daniel'],
    ['Two.', 'Daniel']
  ])
  const first = said.at(-1)!
  readAloud('s2:b', 'Three.')
  // The end of the one that was cut off is not the end of this one.
  first.onend?.({} as SpeechSynthesisEvent)
  expect(useReading.getState().key).toBe('s2:b')
  stopReading('s1')
  expect(useReading.getState().key).toBe('s2:b')
  said.at(-1)!.onend?.({} as SpeechSynthesisEvent)
  expect(useReading.getState().key).toBeNull()
  // Only code: nothing to read.
  readAloud('s2:c', '```\nx\n```')
  expect(useReading.getState().key).toBeNull()
})
