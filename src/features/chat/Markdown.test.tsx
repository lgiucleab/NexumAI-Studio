/** Tests for chat replies as Markdown: Orca's sanitizing, safe HTML and math. */
import { render, waitFor } from '@testing-library/react'
import { beforeAll, expect, test } from 'vitest'
import { ensurePierreHighlightsLoaded } from '../../lib/syntax/pierre-loader'
import { servePierreWasm } from '../../test/pierre'
import { TooltipProvider } from '../../components/ui/tooltip'
import { Markdown } from './Markdown'

/** Renders `text` as a reply and returns its container. */
const reply = (text: string) =>
  render(
    <TooltipProvider>
      <Markdown text={text} />
    </TooltipProvider>
  ).container

// Every parse may start the highlighter's WASM load; it must find the file.
beforeAll(servePierreWasm)

test('HTML that could run code is removed from agent text', () => {
  const c = reply(
    'Hi <img src=x onerror=alert(1)> there\n\n<script>alert(2)</script>\n\n[go](javascript:alert(3)) <a href="javascript:alert(4)" onclick="alert(5)">x</a>'
  )
  expect(c.querySelector('script')).toBeNull()
  expect(c.innerHTML).not.toMatch(/onerror|onclick|javascript:|alert\(2\)/)
  expect(c).toHaveTextContent('Hi there')
})

test('safe HTML from agent text is kept', () => {
  const c = reply(
    'Press <kbd>Ctrl</kbd>, H<sub>2</sub>O\n\n<details><summary>Trace</summary>\n\nall\n\n</details>'
  )
  expect(c.querySelector('kbd')).toHaveTextContent('Ctrl')
  expect(c.querySelector('sub')).toHaveTextContent('2')
  expect(c.querySelector('details summary')).toHaveTextContent('Trace')
})

test('math renders with KaTeX, and dollar amounts stay text', () => {
  const c = reply('Area $\\pi r^2$ costs $5 and $10.\n\n$$\nE = mc^2\n$$')
  expect(c.querySelectorAll('.katex')).toHaveLength(2)
  expect(c.querySelector('.katex-display')).not.toBeNull()
  expect(c).toHaveTextContent('costs $5 and $10.')
})

test('fenced code is coloured by the shared highlighter', async () => {
  await ensurePierreHighlightsLoaded()
  const c = reply('```ts\nconst a = "x"\n```')
  expect(c.querySelectorAll('pre .code-hl').length).toBeGreaterThan(1)
  expect(c.querySelector('pre')).toHaveTextContent('const a = "x"')
})

test('a mermaid block is drawn as a diagram once the reply is done, and stays code while it streams', async () => {
  const md = '```mermaid\nflowchart LR\n  A[Start] --> B[End]\n```'
  const live = render(
    <TooltipProvider>
      <Markdown text={md} live />
    </TooltipProvider>
  )
  expect(live.container.querySelector('svg.pele')).toBeNull()
  expect(live.container.querySelector('pre')).toHaveTextContent('A[Start]')
  live.unmount()
  const done = render(
    <TooltipProvider>
      <Markdown text={md} />
    </TooltipProvider>
  )
  await waitFor(() => expect(done.container.querySelector('svg.pele')).not.toBeNull())
})
