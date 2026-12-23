/** Tests for the Files tab: tree, git letters, filter, preview, @ into the composer, open. */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'
import type { FileEntry, Session } from '../../lib/api'
import { mockLayout } from '../../test/layout'
import { FILE_MIME } from '../panes/drag'
import { layoutOf } from '../../stores/layout'

const calls: Record<string, unknown[][]> = {}
let files: string[] | null = []
/** The entries of a folder, from the file list. */
function entries(folder: string): FileEntry[] {
  const inside = (files ?? disk).filter((f) => !folder || f.startsWith(`${folder}/`))
  const names = new Map<string, boolean>()
  for (const f of inside) {
    const [name, ...rest] = f.slice(folder ? folder.length + 1 : 0).split('/')
    names.set(name!, rest.length > 0)
  }
  return [...names].map(([name, isFolder]) => ({ name, isFolder, ignored: false }))
}
/** What is there when git knows nothing of the folder. */
let disk: string[] = []
/** Notes a call, for `calls`. */
const note =
  (name: string) =>
  async (...args: unknown[]) =>
    void (calls[name] ??= []).push(args)
vi.mock('../../lib/api', async (orig) => ({
  ...(await orig<object>()),
  gitFiles: async () => files,
  filesList: async (_t: unknown, folder: string) => entries(folder),
  filesCreate: note('create'),
  filesRename: note('rename'),
  filesTrash: note('trash'),
  filesImport: note('import'),
  gitStatus: async () => useApp.getState().git['s:s1'],
  openProjectFile: note('open')
}))
vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false }
}))
const { useApp, initialState, focusedContent } = await import('../../stores/app')
const { FilesTab } = await import('./FilesTab')

const session = { id: 's1', projectId: 'p1', accountId: 'a1', title: 't' } as Session

beforeEach(() => {
  for (const k of Object.keys(calls)) {
    delete calls[k]
  }
  files = ['src/a.ts', 'src/b.ts', 'README.md']
  useApp.setState({
    ...initialState,
    activeProject: 'p1',
    sessions: { p1: [session] },
    layouts: {
      p1: layoutOf({ kind: 'session', id: 's1', view: 'chat' })
    },
    git: {
      's:s1': {
        branch: 'main',
        upstream: null,
        ahead: 0,
        behind: 0,
        hasCommits: true,
        merging: null,
        files: [{ path: 'src/a.ts', code: ' M', staged: false, unstaged: true }]
      }
    }
  })
})

test('shows the tree with git letters; folders open on click', async () => {
  render(<FilesTab />)
  fireEvent.click(await screen.findByRole('button', { name: 'src' }))
  expect(await screen.findByRole('button', { name: /^a\.ts/ })).toHaveTextContent('M')
  expect(screen.getByText('3 files')).toBeInTheDocument()
})

test('a file click opens its preview as a main-area tab, the work screen stays', async () => {
  render(<FilesTab />)
  fireEvent.click(await screen.findByRole('button', { name: 'README.md' }))
  expect(focusedContent(useApp.getState())).toMatchObject({
    kind: 'preview',
    target: { sessionId: 's1' },
    path: 'README.md'
  })
  expect(useApp.getState().screen).toBe('work')
})

test('@ adds the path to the focused composer; ↗ opens it', async () => {
  const got: unknown[] = []
  const listen = (e: Event) => {
    const d = (e as CustomEvent).detail
    got.push({ id: d.id, path: d.path })
    d.received = true
  }
  window.addEventListener('nexum:mention', listen)
  render(<FilesTab />)
  fireEvent.click(await screen.findByRole('button', { name: `${en.changes.mention} README.md` }))
  expect(got).toEqual([{ id: 's1', path: 'README.md' }])
  expect(screen.queryByText(en.changes.noComposer)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: `${en.changes.openFile} README.md` }))
  await vi.waitFor(() => expect(calls.open).toEqual([[{ sessionId: 's1' }, 'README.md']]))
  window.removeEventListener('nexum:mention', listen)
})

test('the filter lists matching files flat', async () => {
  render(<FilesTab />)
  await screen.findByRole('button', { name: 'src' })
  fireEvent.change(screen.getByPlaceholderText(en.changes.filterFiles), {
    target: { value: 'b.ts' }
  })
  expect(screen.getByRole('button', { name: 'src/b.ts' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'src' })).toBeNull()
})

test("a folder that isn't a git repository has its files, but no filter", async () => {
  files = null
  disk = ['notes.md']
  render(<FilesTab />)
  await screen.findByRole('button', { name: 'notes.md' })
  fireEvent.change(screen.getByPlaceholderText(en.changes.filterFiles), { target: { value: 'n' } })
  expect(screen.getByText(en.changes.filesNotRepo)).toBeInTheDocument()
})

test('F2 renames, ＋ makes a file in the picked folder, Escape gives up', async () => {
  render(<FilesTab />)
  const readme = await screen.findByRole('button', { name: 'README.md' })
  fireEvent.keyDown(readme, { key: 'F2' })
  const field = () => screen.getByRole('textbox', { name: en.files.name })
  expect(field()).toHaveValue('README.md')
  fireEvent.keyDown(field(), { key: 'Escape' })
  expect(screen.queryByRole('textbox', { name: en.files.name })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'src' }))
  fireEvent.click(screen.getByRole('button', { name: en.files.newFile }))
  fireEvent.change(field(), { target: { value: 'c.ts' } })
  fireEvent.keyDown(field(), { key: 'Enter' })
  await vi.waitFor(() => expect(calls.create).toEqual([[{ sessionId: 's1' }, 'src/c.ts', false]]))
  expect(calls.rename).toBeUndefined()
})

test('Delete asks before the Trash, and the open tab closes', async () => {
  useApp.getState().openPreview({ sessionId: 's1' }, 'README.md')
  render(<FilesTab />)
  fireEvent.keyDown(await screen.findByRole('button', { name: 'README.md' }), { key: 'Delete' })
  expect(calls.trash).toBeUndefined()
  fireEvent.click(await screen.findByRole('button', { name: en.files.trashConfirm }))
  await vi.waitFor(() => expect(calls.trash).toEqual([[{ sessionId: 's1' }, 'README.md']]))
  await vi.waitFor(() =>
    expect(focusedContent(useApp.getState())).not.toMatchObject({ kind: 'preview' })
  )
})

test("a dragged file moves to the folder it's dropped on; outside files are copied in", async () => {
  render(<FilesTab />)
  const src = await screen.findByRole('button', { name: 'src' })
  const file = JSON.stringify({ target: { sessionId: 's1' }, path: 'README.md' })
  const data = { types: [FILE_MIME], getData: (t: string) => (t === FILE_MIME ? file : '') }
  fireEvent.drop(src, { dataTransfer: data })
  await vi.waitFor(() =>
    expect(calls.rename).toEqual([[{ sessionId: 's1' }, 'README.md', 'src/README.md']])
  )
  const outside = new File(['hi'], 'hi.txt')
  fireEvent.drop(src, { dataTransfer: { types: ['Files'], files: [outside], getData: () => '' } })
  await vi.waitFor(() =>
    expect(calls.import).toEqual([
      [{ sessionId: 's1' }, 'src', 'hi.txt', new Uint8Array([104, 105])]
    ])
  )
})

test('@ with no chat composer showing says so', async () => {
  render(<FilesTab />)
  fireEvent.click(await screen.findByRole('button', { name: `${en.changes.mention} README.md` }))
  expect(screen.getByText(en.changes.noComposer)).toBeInTheDocument()
})

test('a folder of 5,000 files mounts only a window of rows', async () => {
  mockLayout()
  files = Array.from({ length: 5000 }, (_, i) => `f${i}.ts`)
  render(<FilesTab />)
  await screen.findByText('f0.ts')
  const rows = screen.getAllByText(/^f\d+\.ts$/).length
  expect(rows).toBeLessThan(100)
})

test("a host's files are not handed to this computer's apps", async () => {
  const there = '/nexum-ssh/0198c5a2-7c1e-7000-8000-000000000001/home/me/wt'
  const reveal = new RegExp(
    `^(${en.files.revealMac}|${en.files.revealWindows}|${en.files.revealLinux})`
  )
  const openers = () => screen.queryByRole('button', { name: `${en.changes.openFile} README.md` })
  const { unmount } = render(<FilesTab />)
  fireEvent.contextMenu(await screen.findByRole('button', { name: /^README/ }))
  expect(await screen.findByRole('menuitem', { name: reveal })).toBeInTheDocument()
  unmount()
  useApp.setState({ sessions: { p1: [{ ...session, worktreePath: there }] } })
  render(<FilesTab />)
  fireEvent.contextMenu(await screen.findByRole('button', { name: /^README/ }))
  expect(await screen.findByRole('menuitem', { name: en.files.copyPath })).toBeInTheDocument()
  expect(screen.queryByRole('menuitem', { name: reveal })).toBeNull()
  expect(openers()).toBeNull()
})
