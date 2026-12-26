/** Tests for the editor's texts: what counts as the same, and which part changes. */
import { expect, test, vi } from 'vitest'

vi.mock('monaco-editor', () => ({}))
vi.mock('../../features/files/buffers', () => ({ whenDropped: () => {} }))
const { modelUri, plain, sameEnds } = await import('./model')

test('a file name with special characters keeps its place and extension', () => {
  expect(modelUri('p:1|src/a #1?.ts', 'src/a #1?.ts')).toBe('file:///p%3A1/src/a%20%231%3F.ts')
})

test('line endings and a byte order mark are not differences', () => {
  expect(plain('\uFEFFa\r\nb\rc\n')).toBe('a\nb\nc\n')
})

test('only the middle that differs is replaced', () => {
  expect(sameEnds('one two three', 'one 2 three')).toEqual({ start: 4, end: 6 })
  expect(sameEnds('aaa', 'aa')).toEqual({ start: 2, end: 0 })
  expect(sameEnds('', 'x')).toEqual({ start: 0, end: 0 })
  expect(sameEnds('same', 'same')).toEqual({ start: 4, end: 0 })
})
