/** Tests for the right panel's file preview: diff, text with line numbers, error. */
import { fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'
import type { FileDiff } from '../../lib/api'
import { ensurePierreHighlightsLoaded } from '../../lib/syntax/pierre-loader'
import { servePierreWasm } from '../../test/pierre'

let read: (path: string) => Promise<string> = async () => ''
let diff: (path: string) => Promise<FileDiff> = async () => {
  throw new Error('no diff')
}
const opened: unknown[][] = []
const pdfReads: string[] = []
const saves: unknown[][] = []
vi.mock('../../lib/api', async (orig) => ({
  ...(await orig<object>()),
  filesRead: (_t: unknown, path: string) => read(path),
  filesReadPdf: async (_t: unknown, path: string) => {
    pdfReads.push(path)
    return new Uint8Array([37, 80, 68, 70]).buffer
  },
  // "é" as Windows writes it: no UTF-8.
  filesReadData: async () => new Uint8Array([97, 44, 0xe9, 10, 49, 44, 50]).buffer,
  filesDraft: async () => null,
  filesKeepDraft: async () => undefined,
  filesSave: async (...args: unknown[]) => void saves.push(args),
  reviewDiff: (_t: unknown, path: string) => diff(path),
  listEditors: async () => [{ id: 'cursor', name: 'Cursor' }],
  openInEditor: async (...args: unknown[]) => void opened.push(args)
}))
// Monaco needs a real browser (e2e/file-view.spec.ts); here the editor shows its props.
vi.mock('../../components/editor/CodeEditor', () => ({
  default: (p: { path: string; value: string; onChange: (text: string) => void }) => (
    <>
      <pre data-testid="code-editor" data-path={p.path}>
        {p.value}
      </pre>
      <textarea aria-label="type" value={p.value} onChange={(e) => p.onChange(e.target.value)} />
    </>
  )
}))
vi.mock('../../components/editor/MarkdownView', () => ({
  default: ({ path, value }: { path: string; value: string }) => (
    <div data-testid="markdown-view" data-path={path}>
      {value}
    </div>
  )
}))
// pdf.js needs a real browser (e2e/viewers.spec.ts); here the viewer shows what it was given.
vi.mock('../../components/pdf/PdfViewer', () => ({
  default: ({ name, bytes }: { name: string; bytes: Uint8Array }) => (
    <div data-testid="pdf-viewer" data-name={name} data-size={bytes.length} />
  )
}))
vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false }
}))
const { useApp, initialState, focusedContent } = await import('../../stores/app')
const { FilePreview } = await import('./FilePreview')
const { useBuffers } = await import('../files/buffers')
const { TooltipProvider } = await import('../../components/ui/tooltip')
/** Renders inside the app's tooltip provider, as App does. */
const render = (ui: ReactElement) => rtlRender(<TooltipProvider>{ui}</TooltipProvider>)

const target = { projectId: 'p1' }

beforeEach(() => {
  opened.length = 0
  saves.length = 0
  useBuffers.setState({ files: {}, closing: null })
  useApp.setState({
    ...initialState,
    activeProject: 'p1',
    git: {
      'p:p1': {
        branch: 'main',
        upstream: null,
        ahead: 0,
        behind: 0,
        hasCommits: true,
        merging: null,
        files: [{ path: 'src/changed.ts', code: 'M', staged: false, unstaged: true }]
      }
    }
  })
})

test('a file without changes opens in the code editor with its text', async () => {
  read = async () => 'one\ntwo\n'
  render(<FilePreview target={target} path="src/a.ts" />)
  expect(screen.getByText('src/a.ts')).toBeInTheDocument()
  const code = await screen.findByTestId('code-editor')
  expect(code).toHaveAttribute('data-path', 'src/a.ts')
  expect(code).toHaveTextContent('one two')
})

test('a changed file opens as text, and Changes shows its diff', async () => {
  read = async () => 'new line'
  const text = render(<FilePreview target={target} path="src/changed.ts" />)
  expect(await screen.findByTestId('code-editor')).toHaveTextContent('new line')
  fireEvent.click(screen.getByRole('radio', { name: en.changes.changes }))
  expect(focusedContent(useApp.getState())).toMatchObject({ path: 'src/changed.ts', changes: true })
  text.unmount()
  diff = async (path) => ({
    path,
    binary: false,
    untracked: false,
    hunks: [
      {
        header: '@@ -1 +1 @@',
        kept: false,
        patch: '',
        lines: [
          { kind: '-', old: 1, new: null, text: 'old line' },
          { kind: '+', old: null, new: 1, text: 'new line' }
        ]
      }
    ]
  })
  servePierreWasm()
  await ensurePierreHighlightsLoaded()
  render(<FilePreview target={target} path="src/changed.ts" showChanges />)
  // Drawn by @pierre/diffs, in its shadow root.
  await waitFor(
    () => {
      const root = document.querySelector('diffs-container')?.shadowRoot
      expect(
        root?.querySelector('[data-line][data-line-type="change-addition"]')
      ).toHaveTextContent('new line')
      expect(
        root?.querySelector('[data-line][data-line-type="change-deletion"]')
      ).toHaveTextContent('old line')
    },
    { timeout: 5000 }
  )
})

test('typing shows that the text is not in the file yet', async () => {
  read = async () => 'one'
  render(<FilePreview target={target} path="src/a.ts" />)
  expect(await screen.findByText(en.editor.saved)).toBeInTheDocument()
  fireEvent.change(await screen.findByLabelText('type'), { target: { value: 'two' } })
  expect(screen.getByText(en.editor.saving)).toBeInTheDocument()
  expect(await screen.findByText(en.editor.saved, {}, { timeout: 3000 })).toBeInTheDocument()
  expect(saves).toEqual([[target, 'src/a.ts', 'two', 'one']])
})

test("a file that can't be read says so and still offers the editor on that file", async () => {
  read = async () => {
    throw { code: 'file.no_preview', message: 'binary' }
  }
  render(<FilePreview target={target} path="src/a.ts" />)
  expect(await screen.findByText(en.changes.noPreview)).toBeInTheDocument()
  fireEvent.click(await screen.findByRole('button', { name: 'Open in Cursor' }))
  expect(opened).toEqual([[target, 'cursor', 'src/a.ts']])
})

test('a Markdown file opens in the Rich Editor, and the toggle switches to its source and back', async () => {
  read = async () => '# Title\n'
  render(<FilePreview target={target} path="docs/README.md" />)
  expect(await screen.findByTestId('markdown-view')).toHaveAttribute('data-path', 'docs/README.md')
  const rich = screen.getByRole('radio', { name: en.changes.richEditor })
  expect(rich).toHaveAttribute('aria-checked', 'true')
  fireEvent.click(screen.getByRole('radio', { name: en.changes.source }))
  expect(await screen.findByTestId('code-editor')).toHaveTextContent('# Title')
  expect(screen.queryByTestId('markdown-view')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('radio', { name: en.changes.richEditor }))
  expect(await screen.findByTestId('markdown-view')).toBeInTheDocument()
})

test('Open Markdown Preview opens the file in a Markdown preview tab', async () => {
  read = async () => '# Title\n'
  render(<FilePreview target={target} path="docs/README.md" />)
  await screen.findByTestId('markdown-view')
  fireEvent.click(screen.getByRole('button', { name: en.changes.openMarkdownPreview }))
  expect(focusedContent(useApp.getState())).toMatchObject({
    kind: 'preview',
    path: 'docs/README.md',
    markdown: true
  })
})

test('other files have no Source/Preview toggle', async () => {
  read = async () => 'x'
  render(<FilePreview target={target} path="src/a.ts" />)
  await screen.findByTestId('code-editor')
  expect(screen.queryByRole('radio', { name: en.changes.source })).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: en.changes.openMarkdownPreview })
  ).not.toBeInTheDocument()
})

test('a .mmd file opens as its diagram', async () => {
  read = async () => 'flowchart LR\n  A[Start] --> B[End]'
  const { container } = render(<FilePreview target={target} path="docs/flow.mmd" />)
  await waitFor(() => expect(container.querySelector('.mermaid-block svg.pele')).not.toBeNull())
  expect(screen.queryByTestId('code-editor')).toBeNull()
})

test('a PDF is read as bytes and opens in the PDF viewer', async () => {
  render(<FilePreview target={target} path="docs/spec.pdf" />)
  const viewer = await screen.findByTestId('pdf-viewer')
  expect(viewer).toHaveAttribute('data-name', 'spec.pdf')
  expect(viewer).toHaveAttribute('data-size', '4')
  expect(pdfReads).toEqual(['docs/spec.pdf'])
  expect(screen.queryByTestId('code-editor')).toBeNull()
})

test('a table that is not UTF-8 opens read-only, and says why', async () => {
  read = async () => {
    throw { code: 'file.no_preview', message: '' }
  }
  render(<FilePreview target={target} path="old.csv" />)
  const grid = await screen.findByRole('grid', { name: 'old.csv' })
  expect(grid.getAttribute('aria-readonly')).toBe('true')
  expect(screen.getByRole('status').textContent).toBe(`${en.csv.encoding} · Rows: 1`)
  expect(screen.queryByRole('button', { name: en.csv.row })).toBeNull()
})
