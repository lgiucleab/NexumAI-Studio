/** Dictation's plain parts: pieces, packing and spacing. */
import { expect, test } from 'vitest'
import { clock, cutAt, insertSpoken, loudness, pack, rewrite, type Frame } from './speech'

/** A frame this loud. */
const frame = (loud: number): Frame => ({ samples: new Float32Array([loud]), loud })

test('a full piece ends after its quietest recent moment', () => {
  const frames = Array.from({ length: 280 }, () => frame(0.2))
  frames[10] = frame(0)
  frames[260] = frame(0.01)
  expect(cutAt(frames)).toBe(261)
  // No pause at all: the whole piece goes.
  expect(cutAt(Array.from({ length: 280 }, () => frame(0.2)))).toBe(280)
})

test('sound is packed as 16-bit PCM, clipped at full scale', () => {
  const bytes = atob(pack([{ samples: new Float32Array([0, 0.5, 2, -2]), loud: 1 }]))
  const pcm = new DataView(Uint8Array.from(bytes, (c) => c.charCodeAt(0)).buffer)
  expect([0, 2, 4, 6].map((at) => pcm.getInt16(at, true))).toEqual([0, 16383, 32767, -32767])
  expect(loudness(new Float32Array([0.5, -0.5]))).toBeCloseTo(0.5)
  // Longer than one call can take as arguments.
  const long = { samples: new Float32Array(400_000), loud: 0 }
  expect(atob(pack([long]))).toHaveLength(800_000)
})

test('words are spaced where they land, and replace a selection', () => {
  expect(insertSpoken('', 0, 0, 'Hello.')).toEqual({ text: 'Hello.', caret: 6 })
  expect(insertSpoken('Add a limit', 11, 11, 'of five')).toEqual({
    text: 'Add a limit of five',
    caret: 19
  })
  expect(insertSpoken('Add limit', 3, 3, 'a')).toEqual({ text: 'Add a limit', caret: 5 })
  expect(insertSpoken('say (now)', 5, 8, 'later').text).toBe('say (later)')
  expect(insertSpoken('It is "', 7, 7, 'so').text).toBe('It is "so')
  expect(insertSpoken('Wait', 4, 4, ', no').text).toBe('Wait, no')
  expect(insertSpoken('你好', 2, 2, '世界').text).toBe('你好世界')
})

test('the clock', () => {
  expect([0, 7, 65].map(clock)).toEqual(['0:00', '0:07', '1:05'])
})

test('my words: whole words only, in any case, the longest first', () => {
  const words = [
    { heard: 'next', write: 'Next.js' },
    { heard: 'next um', write: 'Nexum' },
    { heard: 'c++', write: 'C++' },
    { heard: 'tory', write: '' },
    { heard: ' ', write: 'x' },
    { heard: 'ラスト', write: 'Rust' }
  ]
  expect(rewrite('Next  um, open next umbrella and next.', words)).toBe(
    'Nexum, open Next.js umbrella and Next.js.'
  )
  expect(rewrite('A c++ tory, but not nextdoor', words)).toBe('A C++ tory, but not nextdoor')
  expect(rewrite('私はラストが好き', words)).toBe('私はRustが好き')
  // A `$` in what is written stays as it is.
  expect(rewrite('cost', [{ heard: 'cost', write: '$& $1' }])).toBe('$& $1')
  expect(rewrite('as it is', [])).toBe('as it is')
})
