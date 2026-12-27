/** Tests for how a turn's steps are named, grouped and read. */
import { expect, test } from 'vitest'
import type { ToolEntry } from './transcript'
import { groupSteps, sourcesOf, stepKind, webPages } from './steps'

const tool = (id: string, name: string, input: unknown = {}, over: Partial<ToolEntry> = {}) =>
  ({ id, name, summary: '', input, output: 'x', isError: false, ms: 1, ...over }) as ToolEntry

const RESULTS =
  'Web search results for query: "tokens"\n\nLinks: [{"title":"Refresh \\"tokens\\"","url":"https://oauth.net/2/"},{"title":"B","url":"https://b.dev/x"}]\n\nText'

test('a tool is known by its name in any case, or by its command', () => {
  expect(stepKind(tool('a', 'read'))).toBe('read')
  expect(stepKind(tool('a', 'WebFetch'))).toBe('page')
  expect(stepKind(tool('a', 'list files', { command: 'ls' }))).toBe('run')
  expect(stepKind(tool('a', 'mcp__x__y'))).toBe('other')
})

test('looking steps in a row are one group; a thought or a failure ends it', () => {
  const thought = { key: '9', text: 'hm', ms: 1, after: 4, live: false }
  const tools = [
    tool('a', 'Read'),
    tool('l', 'TodoWrite'),
    tool('b', 'Grep'),
    tool('c', 'Bash'),
    tool('d', 'Read'),
    tool('e', 'Read', {}, { isError: true }),
    tool('f', 'Glob')
  ]
  const steps = groupSteps({ tools, thoughts: [thought] })
  expect(
    steps.map((s) => (s.kind === 'look' ? s.tools.map((x) => x.id) : 'tool' in s ? s.tool.id : '?'))
  ).toEqual([['a', 'b'], 'c', '?', 'd', 'e', 'f'])
})

test('sources are the pages it opened, with the title a search gave them', () => {
  expect(webPages(RESULTS)).toEqual([
    { title: 'Refresh "tokens"', url: 'https://oauth.net/2/' },
    { title: 'B', url: 'https://b.dev/x' }
  ])
  const tools = [
    tool('s', 'WebSearch', { query: 'tokens' }, { output: RESULTS }),
    tool('1', 'WebFetch', { url: 'https://oauth.net/2/' }),
    tool('2', 'WebFetch', { url: 'https://oauth.net/2/' }),
    tool('3', 'WebFetch', { url: 'https://c.dev/' }),
    tool('4', 'WebFetch', { url: 'https://down.dev/' }, { isError: true })
  ]
  expect(sourcesOf(tools)).toEqual([
    { title: 'Refresh "tokens"', url: 'https://oauth.net/2/' },
    { title: '', url: 'https://c.dev/' }
  ])
})
