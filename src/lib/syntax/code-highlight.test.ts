/** Tests for Orca's shared code highlighter (@pierre/highlights) and its rehype plugin. */
import { beforeAll, expect, test } from 'vitest'
import { servePierreWasm } from '../../test/pierre'
import { highlightCodeSpans, rehypePierreHighlight } from './code-highlight'
import { ensurePierreHighlightsLoaded, isPierreHighlightsReady } from './pierre-loader'

beforeAll(async () => {
  servePierreWasm()
  await ensurePierreHighlightsLoaded()
})

test('code is split into spans that rebuild it exactly, with light and dark colours', () => {
  expect(isPierreHighlightsReady()).toBe(true)
  const code = 'const a = "x"\nreturn a'
  const spans = highlightCodeSpans('ts', code)!
  expect(spans.map((s) => s.text).join('')).toBe(code)
  const styled = spans.filter((s) => s.style)
  expect(styled.length).toBeGreaterThan(1)
  // Light+ and Dark+, unless a theme plugin sets the variable.
  expect(styled[0]!.style).toMatch(
    /^--hl-light:var\(--code-keyword, #[0-9a-f]+\);--hl-dark:var\(--code-keyword, #[0-9a-f]+\)/i
  )
})

test('plain text, unknown languages and empty code stay plain', () => {
  expect(highlightCodeSpans('text', 'a b')).toBeNull()
  expect(highlightCodeSpans('no-such-lang', 'a b')).toBeNull()
  expect(highlightCodeSpans(null, 'a b')).toBeNull()
  expect(highlightCodeSpans('ts', '')).toBeNull()
})

test('the rehype plugin colours fenced code and leaves inline code alone', () => {
  const code = { type: 'text' as const, value: 'let x = 1' }
  const tree = {
    type: 'root' as const,
    children: [
      {
        type: 'element' as const,
        tagName: 'pre',
        properties: {},
        children: [
          {
            type: 'element' as const,
            tagName: 'code',
            properties: { className: ['language-js'] },
            children: [code]
          }
        ]
      },
      {
        type: 'element' as const,
        tagName: 'code',
        properties: {},
        children: [{ type: 'text' as const, value: 'y' }]
      }
    ]
  }
  rehypePierreHighlight()(tree as never)
  const pre = tree.children[0] as { children: { children: unknown[] }[] }
  const fenced = pre.children[0]!.children as {
    properties?: { className?: string[] }
  }[]
  expect(fenced.some((n) => n.properties?.className?.includes('code-hl'))).toBe(true)
  expect(tree.children[1]!.children).toEqual([{ type: 'text', value: 'y' }])
})
