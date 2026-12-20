/** Tests for the Jump palette's matching (Orca's palette-match, trimmed to Nexum's fields). */
import { expect, test } from 'vitest'
import { matchDoc, parseQuery } from './match'

const q = (s: string) => parseQuery(s)!
const doc = { title: 'Fix the login bug', branch: 'fix-login', project: 'demo-app' }

test('an empty or blank query is no query', () => {
  expect(parseQuery('')).toBeNull()
  expect(parseQuery('   ')).toBeNull()
})

test('every word must match some field', () => {
  expect(matchDoc(q('login bug'), doc)).not.toBeNull()
  expect(matchDoc(q('login demo'), doc)).not.toBeNull()
  expect(matchDoc(q('login zebra'), doc)).toBeNull()
})

test('better matches rank first: whole field, word, prefix, then inside a word', () => {
  const exact = matchDoc(q('fix the login bug'), doc)!.quality
  const word = matchDoc(q('login'), doc)!.quality
  const prefix = matchDoc(q('log'), doc)!.quality
  const inside = matchDoc(q('ogin'), doc)!.quality
  expect(exact).toBeLessThan(word)
  expect(word).toBeLessThan(prefix)
  expect(prefix).toBeLessThan(inside)
})

test('project/branch matches the pair', () => {
  expect(matchDoc(q('demo/fix'), doc)).not.toBeNull()
  expect(matchDoc(q('api/fix'), doc)).toBeNull()
})

test('#482 finds only the PR; a bare number finds it too', () => {
  const pr = { ...doc, title: 'Keep users signed in', pr: 482 }
  expect(matchDoc(q('#482'), pr)).not.toBeNull()
  expect(matchDoc(q('482'), pr)).not.toBeNull()
  expect(matchDoc(q('#48'), pr)).toBeNull()
  expect(matchDoc(q('#482'), { ...doc, title: 'Issue #482 notes' })).toBeNull()
})

test('punctuation-free matching: 1.4.2 finds 142', () => {
  expect(matchDoc(q('142'), { title: 'Release 1.4.2' })).not.toBeNull()
})

test('ranges mark the matched words in the title', () => {
  expect(matchDoc(q('login'), doc)!.ranges).toEqual([[8, 13]])
})
