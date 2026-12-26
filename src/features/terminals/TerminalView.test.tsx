/**
 * Tests for a terminal tab's body: its find bar, link popover, right-click
 * menu, file drop and pasted images. The registry is faked: xterm needs a canvas.
 */
import { act, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'
import type { Session } from '../../lib/api'
import { errorToasts } from '../../test/toasts'

/** What the fake registry was asked to do, in order. */
const did: unknown[][] = []
let selection = ''
/** The search addon, and who hears that it loaded. */
let search: object | null = null
let searchLoaded = () => {}
let onLink: ((e: MouseEvent, uri: string) => void) | null = null
vi.mock('./registry', () => ({
  terminals: {
    subscribe: () => () => {},
    watch: () => () => {},
    isRunning: () => false,
    attach: () => {},
    detach: () => {},
    focus: () => {},
    paste: (key: string, text: string) => did.push(['paste', key, text]),
    reset: (key: string) => did.push(['reset', key]),
    clear: (key: string) => did.push(['clear', key]),
    selectAll: (key: string) => did.push(['selectAll', key]),
    selection: () => selection,
    search: () => search,
    onSearch: (fn: () => void) => {
      searchLoaded = fn
      return () => {}
    },
    onLink: (_key: string, fn: typeof onLink) => {
      onLink = fn
      return () => (onLink = null)
    }
  }
}))
const staged: [string, number, string?][] = []
vi.mock('../../lib/api', async (real) => ({
  ...(await real<object>()),
  openLink: async (url: string) => void did.push(['openLink', url]),
  filesList: async (_t: object, folder: string) =>
    folder === 'src'
      ? [
          { name: 'a.ts', isFolder: false, ignored: false },
          { name: 'lib', isFolder: true, ignored: false }
        ]
      : [],
  terminalDropStage: async (name: string, bytes: Uint8Array, chat?: string) => {
    staged.push(chat ? [name, bytes.length, chat] : [name, bytes.length])
    return `/tmp/nexum-drops/x/${name}`
  }
}))
const { useApp, initialState } = await import('../../stores/app')
const { TerminalView } = await import('./TerminalView')
const { TerminalImages } = await import('./TerminalImages')
const { Links } = await import('../weblinks/Links')
const { termImages } = await import('./images')
const { pathTargets } = await import('../../lib/terminal/pathLinks')
const { useReveal } = await import('../files/open')
const { FILE_MIME } = await import('../panes/drag')
const { TooltipProvider } = await import('../../components/ui/tooltip')

const openBrowser = vi.fn()
beforeEach(() => {
  did.length = 0
  staged.length = 0
  selection = ''
  search = null
  termImages.clear('terminal:t1')
  openBrowser.mockClear()
  useApp.setState({
    ...initialState,
    openBrowser,
    projects: [{ id: 'p1', name: 'app', path: '/work/app', createdAt: 1 }]
  })
  URL.createObjectURL = () => 'blob:x'
  URL.revokeObjectURL = () => {}
})

/** Renders terminal `t1` with split and close handlers. */
function show() {
  const onSplit = vi.fn()
  const onClose = vi.fn()
  render(
    <TooltipProvider>
      <Links>
        <TerminalView termKey="terminal:t1" onSplit={onSplit} onClose={onClose} />
      </Links>
      {/* The footer's chips, which the pane puts under the terminal. */}
      <TerminalImages termKey="terminal:t1" />
    </TooltipProvider>
  )
  return { onSplit, onClose, box: screen.getByTestId('terminal') }
}

test('Ctrl+F opens the find bar; Escape closes it', () => {
  const { box } = show()
  fireEvent.keyDown(box, { key: 'f', code: 'KeyF', ctrlKey: true })
  const field = screen.getByRole('textbox', { name: en.terminal.find.label })
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(screen.queryByRole('textbox', { name: en.terminal.find.label })).toBeNull()
})

test('a plain click on a link asks where to open it; Ctrl+click opens it in the built-in browser', async () => {
  show()
  const click = (extra: object) =>
    new MouseEvent('click', { button: 0, clientX: 40, clientY: 30, ...extra })
  act(() => onLink!(click({}), 'https://vitest.dev/'))
  await userEvent.click(screen.getByRole('button', { name: en.terminal.link.builtin }))
  expect(openBrowser).toHaveBeenCalledWith('https://vitest.dev/')
  act(() => onLink!(click({}), 'https://vitest.dev/'))
  await userEvent.click(screen.getByRole('button', { name: en.terminal.link.system }))
  expect(did).toContainEqual(['openLink', 'https://vitest.dev/'])
  act(() => onLink!(click({ ctrlKey: true }), 'https://a.dev/'))
  expect(openBrowser).toHaveBeenLastCalledWith('https://a.dev/')
  act(() => onLink!(click({ ctrlKey: true, shiftKey: true }), 'https://b.dev/'))
  expect(did).toContainEqual(['openLink', 'https://b.dev/'])
})

test('the right-click menu: Copy needs a selection; the rest act on this terminal', async () => {
  const { box, onSplit, onClose } = show()
  const menu = async () => {
    fireEvent.contextMenu(box)
    return screen.findByRole('menu')
  }
  await menu()
  expect(screen.getByRole('menuitem', { name: en.terminal.menu.copy })).toHaveAttribute(
    'data-disabled'
  )
  await userEvent.click(screen.getByRole('menuitem', { name: en.terminal.menu.reset }))
  await menu()
  await userEvent.click(screen.getByRole('menuitem', { name: en.terminal.menu.clear }))
  await menu()
  await userEvent.click(screen.getByRole('menuitem', { name: en.terminal.menu.selectAll }))
  await menu()
  await userEvent.click(screen.getByRole('menuitem', { name: en.terminal.menu.splitDown }))
  await menu()
  await userEvent.click(screen.getByRole('menuitem', { name: en.terminal.menu.close }))
  expect(did).toEqual([
    ['reset', 'terminal:t1'],
    ['clear', 'terminal:t1'],
    ['selectAll', 'terminal:t1']
  ])
  expect(onSplit).toHaveBeenCalledWith('down')
  expect(onClose).toHaveBeenCalled()
  selection = 'hello'
  await menu()
  expect(screen.getByRole('menuitem', { name: en.terminal.menu.copy })).not.toHaveAttribute(
    'data-disabled'
  )
  await userEvent.click(
    screen.getByRole('menuitem', { name: new RegExp(`^${en.terminal.menu.find}`) })
  )
  expect(screen.getByRole('textbox', { name: en.terminal.find.label })).toBeInTheDocument()
})

/** Drops `transfer` on `el`. */
function dropOn(el: HTMLElement, transfer: object) {
  const ev = createEvent.drop(el)
  Object.defineProperty(ev, 'dataTransfer', { value: transfer })
  fireEvent(el, ev)
}

test('files from outside are copied and their quoted paths typed; images get chips', async () => {
  const { box } = show()
  const a = new File(['hello'], "it's.md", { type: 'text/markdown' })
  const img = new File(['png'], 'shot.png', { type: 'image/png' })
  const entry = (dir: boolean) => ({ webkitGetAsEntry: () => ({ isDirectory: dir }) })
  dropOn(box, { types: ['Files'], files: [a, img], items: [entry(false), entry(false)] })
  await waitFor(() =>
    expect(did).toContainEqual([
      'paste',
      'terminal:t1',
      `'/tmp/nexum-drops/x/it'\\''s.md' '/tmp/nexum-drops/x/shot.png' `
    ])
  )
  expect(staged).toEqual([
    ["it's.md", 5],
    ['shot.png', 3]
  ])
  expect(await screen.findByRole('button', { name: 'shot.png' })).toBeInTheDocument()
})

test('a folder from outside is refused and nothing is typed', async () => {
  const { box } = show()
  dropOn(box, {
    types: ['Files'],
    files: [new File([], 'src')],
    items: [{ webkitGetAsEntry: () => ({ isDirectory: true }) }]
  })
  await waitFor(() => expect(errorToasts()).toContain('terminal.drop.folder'))
  expect(did).toEqual([])
})

test('a file dragged from the Files tool types its real path', async () => {
  const { box } = show()
  const data = { [FILE_MIME]: JSON.stringify({ target: { projectId: 'p1' }, path: 'src/a b.ts' }) }
  dropOn(box, {
    types: Object.keys(data),
    getData: (t: string) => data[t as keyof typeof data],
    files: []
  })
  await waitFor(() =>
    expect(did).toContainEqual(['paste', 'terminal:t1', `'/work/app/src/a b.ts' `])
  )
  expect(staged).toEqual([])
})

test('on a host, files are copied there and paths are the ones it knows', async () => {
  const root = '/nexum-ssh/0198c5a2-7c1e-7000-8000-000000000001/home/me/wt'
  useApp.setState({
    sessions: { p1: [{ id: 's1', projectId: 'p1', worktreePath: root } as Session] },
    terminalsByProject: { p1: [{ id: 't1', session: 's1' }] }
  })
  const { box } = show()
  const data = { [FILE_MIME]: JSON.stringify({ target: { sessionId: 's1' }, path: 'a.ts' }) }
  dropOn(box, {
    types: Object.keys(data),
    getData: (t: string) => data[t as keyof typeof data],
    files: []
  })
  await waitFor(() => expect(did).toContainEqual(['paste', 'terminal:t1', `'/home/me/wt/a.ts' `]))
  const entry = { webkitGetAsEntry: () => ({ isDirectory: false }) }
  dropOn(box, { types: ['Files'], files: [new File(['x'], 'x.md')], items: [entry] })
  await waitFor(() => expect(staged).toEqual([['x.md', 1, 's1']]))
})

test('a pasted image is saved, its path typed, and it gets a "Pasted image" chip', async () => {
  const { box } = show()
  const img = new File(['png!'], 'image.png', { type: 'image/png' })
  const ev = createEvent.paste(box)
  Object.defineProperty(ev, 'clipboardData', {
    value: { files: [img], getData: () => '' }
  })
  fireEvent(box, ev)
  await waitFor(() => expect(did[0]?.[0]).toBe('paste'))
  expect(String(did[0][2])).toMatch(/^'\/tmp\/nexum-drops\/x\/pasted-.*\.png' $/)
  expect(await screen.findByRole('button', { name: en.terminal.images.pasted })).toBeInTheDocument()
})

test('copied files are pasted as paths, each under its own name', async () => {
  const { box } = show()
  const ev = createEvent.paste(box)
  const files = [
    new File(['%PDF'], 'plan.pdf', { type: 'application/pdf' }),
    new File(['a'], 'a.md')
  ]
  Object.defineProperty(ev, 'clipboardData', { value: { files, getData: () => 'plan.pdf\na.md' } })
  fireEvent(box, ev)
  await waitFor(() =>
    expect(did).toContainEqual([
      'paste',
      'terminal:t1',
      `'/tmp/nexum-drops/x/plan.pdf' '/tmp/nexum-drops/x/a.md' `
    ])
  )
})

test('Paste in the menu takes a picture when there is no text', async () => {
  const user = userEvent.setup()
  const { box } = show()
  vi.spyOn(navigator.clipboard, 'readText').mockResolvedValue('')
  const item = {
    types: ['image/png'],
    getType: async () => new Blob(['png!'], { type: 'image/png' })
  }
  vi.spyOn(navigator.clipboard, 'read').mockResolvedValue([item as unknown as ClipboardItem])
  fireEvent.contextMenu(box)
  await user.click(await screen.findByRole('menuitem', { name: en.terminal.menu.paste }))
  await waitFor(() => expect(String(did[0]?.[2])).toMatch(/pasted-.*\.png' $/))
})

test('a path in the output opens its file at the line', async () => {
  useApp.setState({ terminalsByProject: { p1: [{ id: 't1' }] } })
  show()
  const to = pathTargets.get('terminal:t1')!
  expect(to.root()).toBe('/work/app')
  expect(await to.exists('src/a.ts')).toBe(true)
  expect(await to.exists('src/lib')).toBe(false)
  to.open('src/a.ts', 3)
  expect(useReveal.getState().at).toMatchObject({ target: { projectId: 'p1' }, line: 3 })
})

test('find opened before the search has loaded looks once it has', () => {
  render(<TerminalView termKey="terminal:t1" />)
  fireEvent.keyDown(screen.getByTestId('terminal'), { key: 'f', ctrlKey: true })
  fireEvent.change(screen.getByRole('textbox', { name: en.terminal.find.label }), {
    target: { value: 'ready' }
  })
  const findNext = vi.fn(() => true)
  search = {
    findNext,
    clearDecorations: () => {},
    onDidChangeResults: () => ({ dispose: () => {} })
  }
  act(() => searchLoaded())
  expect(findNext).toHaveBeenCalledWith('ready', expect.anything())
})
