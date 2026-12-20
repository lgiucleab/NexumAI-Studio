/** Tests for the Markdown preview tab: Orca's plugins, sanitizing and the Contents panel. */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'
import { mockLayout } from '../../test/layout'
import MarkdownPreview from './MarkdownPreview'

const DOC = [
  '---',
  'title: hidden',
  '---',
  '# demo-app',
  '',
  '## Setup',
  '',
  '<script>alert(1)</script><img src=x onerror=alert(2)>',
  '',
  '### Commands',
  '',
  '$$E = mc^2$$'
].join('\n')

/** Renders the preview of DOC for a file in the project root. */
const preview = (contents = false) =>
  render(
    <MarkdownPreview
      target={{ projectId: 'p1' }}
      path="README.md"
      value={DOC}
      contents={contents}
      onCloseContents={() => {}}
    />
  )

test('headings get ids, front matter is hidden, scripts are stripped, math renders', () => {
  const { container } = preview()
  expect(screen.getByRole('heading', { level: 2, name: 'Setup' })).toHaveAttribute('id', 'setup')
  expect(container).not.toHaveTextContent('title: hidden')
  expect(container.querySelector('script')).toBeNull()
  expect(container.innerHTML).not.toMatch(/onerror/)
  expect(container.querySelector('.katex')).not.toBeNull()
})

test('the Contents panel lists the headings and scrolls to the one clicked', () => {
  preview(true)
  const panel = screen.getByRole('navigation', { name: en.changes.tableOfContents })
  const scroll = vi.fn()
  const heading = screen.getByRole('heading', { level: 3, name: 'Commands' })
  heading.scrollIntoView = scroll
  fireEvent.click(within(panel).getByRole('button', { name: 'Commands' }))
  expect(scroll).toHaveBeenCalled()
  expect(within(panel).getByRole('button', { name: 'demo-app' })).toBeInTheDocument()
})

test('fenced code is coloured once the highlighter has loaded', async () => {
  const { servePierreWasm } = await import('../../test/pierre')
  const { ensurePierreHighlightsLoaded } = await import('../../lib/syntax/pierre-loader')
  servePierreWasm()
  const { container } = render(
    <MarkdownPreview
      target={{ projectId: 'p1' }}
      path="README.md"
      value={'```ts\nconst a = 1\n```'}
      contents={false}
      onCloseContents={() => {}}
    />
  )
  await ensurePierreHighlightsLoaded()
  await vi.waitFor(() =>
    expect(container.querySelectorAll('pre .code-hl').length).toBeGreaterThan(1)
  )
})

test('a mermaid block is drawn as a diagram', async () => {
  const { container } = render(
    <MarkdownPreview
      target={{ projectId: 'p1' }}
      path="README.md"
      value={'```mermaid\nflowchart LR\n  A[Start] --> B[End]\n```'}
      contents={false}
      onCloseContents={() => {}}
    />
  )
  await vi.waitFor(() => expect(container.querySelector('.mermaid-block svg.pele')).not.toBeNull())
})

test('a long Contents panel renders only a window of headings (Orca virtualizes it)', () => {
  mockLayout()
  const doc = Array.from({ length: 300 }, (_, i) => `## Part ${i}`).join('\n\n')
  render(
    <MarkdownPreview
      target={{ projectId: 'p1' }}
      path="LONG.md"
      value={doc}
      contents
      onCloseContents={() => {}}
    />
  )
  const panel = screen.getByRole('navigation', { name: en.changes.tableOfContents })
  const shown = within(panel).getAllByRole('button', { name: /^Part / }).length
  expect(shown).toBeGreaterThan(0)
  expect(shown).toBeLessThan(100)
})
