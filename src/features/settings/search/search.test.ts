/** Tests for settings search's matching and ranking (Orca's rules). */
import { expect, test } from 'vitest'
import { fold, matchRanges, rank, score } from './search'

const theme = { title: 'Theme', keywords: ['dark mode'] }
const font = { title: 'Font family', description: 'Font used for messages and the message box.' }
const match = { title: 'Match terminal interface', description: 'Keep chat fonts in sync.' }

test('folding ignores case and accents, and Turkish dotless i', () => {
  expect(fold('Diseño ÁRBOL')).toBe('diseno arbol')
  expect(fold('Dİl ılık')).toBe('dil ilik')
})

test('title beats description beats keyword; exact beats prefix beats contains', () => {
  expect(score('font family', font)).toBeGreaterThan(score('font', font))
  expect(score('font', font)).toBeGreaterThan(score('amily', font))
  expect(score('fonts', match)).toBeGreaterThan(0)
  expect(score('amily', font)).toBeGreaterThan(score('fonts', match))
  expect(score('fonts', match)).toBeGreaterThan(score('dark', theme))
  expect(score('dark', theme)).toBeGreaterThan(0)
})

test('words may come from different fields, and in any order', () => {
  expect(score('family messages', font)).toBeGreaterThan(0)
  expect(score('family font', font)).toBeGreaterThan(0)
  expect(score('family kubernetes', font)).toBe(0)
})

test('one typo is forgiven in words of four letters or more', () => {
  expect(score('thme', theme)).toBeGreaterThan(0)
  expect(score('fnot', font)).toBeGreaterThan(0)
  expect(score('thm', theme)).toBe(0)
  expect(score('tehme', theme)).toBeGreaterThan(0)
  // A typo is against whole words, not their starts: "font" is not "cont" of Contrast.
  expect(score('font', { title: 'Contrast' })).toBe(0)
  expect(score('tzzme', theme)).toBe(0)
})

test('rank keeps matches only, best first, ties in their order', () => {
  const items = [match, theme, font]
  expect(rank('font', items, (e) => e).map((r) => r.item)).toEqual([font, match])
  expect(rank('  ', items, (e) => e)).toHaveLength(3)
  expect(rank('zzz', items, (e) => e)).toEqual([])
})

test('the matched letters of a title, for bold', () => {
  expect(matchRanges('Font family', 'font')).toEqual([[0, 4]])
  expect(matchRanges('Match terminal interface', 'inter term')).toEqual([
    [6, 10],
    [15, 20]
  ])
  expect(matchRanges('Diseño', 'diseno')).toEqual([[0, 6]])
  expect(matchRanges('Theme', 'zzz')).toEqual([])
})
