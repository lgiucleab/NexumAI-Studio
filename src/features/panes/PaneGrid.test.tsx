/** Tests for the main area's tab groups (spec item 3.11): tabs, drags, splits, keys, the empty group. */
import {
  act,
  createEvent,
  fireEvent,
  render as rtlRender,
  screen,
  within
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'

vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }))
vi.mock('../terminals/registry', () => ({
  terminals: {
    onLink: () => () => {},
    onSearch: () => () => {},
    search: () => null,
    subscribe: () => () => {},
    attach() {},
    detach() {},
    isRunning: () => false,
    start: async () => {}
  }
}))

const { useApp, initialState, activeLayout } = await import('../../stores/app')
const { columns, layoutOf, allTabs, focusedTab, groupOrder } = await import('../../stores/layout')
const { TooltipProvider } = await import('../../components/ui/tooltip')
/** Renders inside the tooltip provider, as the app does. */
const render = (ui: React.ReactElement) => rtlRender(<TooltipProvider>{ui}</TooltipProvider>)
const { PaneGrid } = await import('./PaneGrid')
const { PANE_MIME } = await import('./drag')
const { WindowButtons } = await import('../shell/WindowButtons')
const { account, project, session } = await import('./testing')

const chat = (id: string) => ({ kind: 'session' as const, id, view: 'chat' as const })
const term = (id: string) => ({ kind: 'terminal' as const, id })
/** The active project's layout. */
const layout = () => activeLayout(useApp.getState())
/** The tab keys of each group, in tree order. */
const shape = () =>
  groupOrder(layout().root).map((g) =>
    layout().groups[g].tabs.map((t) => `${t.kind}:${'id' in t ? t.id : ''}`)
  )
/** A drag carrying `content`. */
const carrying = (content: unknown) => ({
  types: [PANE_MIME],
  getData: () => JSON.stringify(content)
})

/** Drops `content` on `el` at (x, y) (happy-dom's drag events take no pointer position). */
function dropAt(el: HTMLElement, content: unknown, x: number, y: number) {
  el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect
  const e = createEvent.drop(el, { dataTransfer: carrying(content) })
  Object.defineProperties(e, { clientX: { value: x }, clientY: { value: y } })
  fireEvent(el, e)
}

beforeEach(() => {
  useApp.setState({
    ...initialState,
    ready: 'ok',
    accounts: [account],
    projects: [project],
    sessions: { p1: [session('s1'), session('s2'), session('s3')] },
    events: { s1: [], s2: [], s3: [] },
    activeProject: 'p1',
    terminalsByProject: { p1: [{ id: 't1' }] }
  })
})

test('each group of a split has its tab strip; the focused one marks its shown tab', () => {
  useApp.setState({ layouts: { p1: columns(chat('s1'), chat('s2')) } })
  render(<PaneGrid />)
  const strips = screen.getAllByRole('tablist')
  expect(strips).toHaveLength(2)
  const first = within(strips[0]).getByRole('tab', { name: /Title s1/ })
  expect(first).toHaveAttribute('aria-selected', 'true')
  expect(first).toHaveAttribute('data-focused')
  expect(within(strips[1]).getByRole('tab', { name: /Title s2/ })).not.toHaveAttribute(
    'data-focused'
  )
})

test('a click shows a tab; a middle click closes it', () => {
  useApp.setState({ layouts: { p1: layoutOf(chat('s1'), chat('s2')) } })
  render(<PaneGrid />)
  fireEvent.click(screen.getByRole('tab', { name: /Title s2/ }))
  expect(focusedTab(layout())).toEqual(chat('s2'))
  fireEvent(
    screen.getByRole('tab', { name: /Title s1/ }),
    new MouseEvent('auxclick', { bubbles: true, button: 1 })
  )
  expect(allTabs(layout())).toEqual([chat('s2')])
})

test("dropping a chat on a group's right half splits side by side, on its bottom half stacked", () => {
  useApp.setState({ layouts: { p1: layoutOf(chat('s1')) } })
  render(<PaneGrid />)
  dropAt(screen.getByTestId('pane'), chat('s2'), 90, 50)
  expect(shape()).toEqual([['session:s1'], ['session:s2']])
  expect(layout().root).toMatchObject({ dir: 'row' })

  dropAt(screen.getAllByTestId('pane')[0], chat('s3'), 50, 95)
  expect(shape()).toEqual([['session:s1'], ['session:s3'], ['session:s2']])
  expect(layout().root).toMatchObject({ a: { dir: 'column' } })
})

test("dropping in a group's middle adds the tab to it; dropping on a strip moves it there", () => {
  useApp.setState({ layouts: { p1: columns(chat('s1'), chat('s2')) } })
  render(<PaneGrid />)
  dropAt(screen.getAllByTestId('pane')[0], chat('s3'), 30, 30)
  expect(shape()).toEqual([['session:s1', 'session:s3'], ['session:s2']])
  // The right group's only tab moves onto the left strip; its group closes.
  dropAt(screen.getAllByRole('tablist')[0], chat('s2'), 1000, 10)
  expect(shape()).toEqual([['session:s1', 'session:s3', 'session:s2']])
})

test('the tab menu moves a tab to a split on the right', async () => {
  useApp.setState({ layouts: { p1: layoutOf(chat('s1'), chat('s2')) } })
  render(<PaneGrid />)
  fireEvent.contextMenu(screen.getByRole('tab', { name: /Title s2/ }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Move Tab to Split' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Right' }))
  expect(shape()).toEqual([['session:s1'], ['session:s2']])
})

test('a terminal tab can split a new shell to the right', async () => {
  useApp.setState({ layouts: { p1: layoutOf(term('t1')) } })
  render(<PaneGrid />)
  fireEvent.contextMenu(screen.getByRole('tab', { name: /Terminal/ }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Split terminal right' }))
  expect(shape()).toHaveLength(2)
  expect(layout().root).toMatchObject({ dir: 'row' })
})

test('⌘⇧] shows the next tab, ⌘⌥] the next of the same kind, Ctrl-Tab the last one used', () => {
  useApp.setState({ layouts: { p1: layoutOf(chat('s1'), term('t1'), chat('s2')) } })
  render(<PaneGrid />)
  const mod = navigator.userAgent.includes('Mac') ? { metaKey: true } : { ctrlKey: true }
  fireEvent.keyDown(window, { code: 'BracketRight', key: '}', shiftKey: true, ...mod })
  expect(focusedTab(layout())).toEqual(term('t1'))
  fireEvent.keyDown(window, { code: 'BracketLeft', key: '{', shiftKey: true, ...mod })
  fireEvent.keyDown(window, { code: 'BracketRight', key: '”', altKey: true, ...mod })
  expect(focusedTab(layout())).toEqual(chat('s2'))
  fireEvent.keyDown(window, { code: 'Tab', key: 'Tab', ctrlKey: true })
  expect(focusedTab(layout())).toEqual(chat('s1'))
})

test('a tab moves along its strip from the keyboard: Space, arrows, Space', () => {
  useApp.setState({ layouts: { p1: layoutOf(chat('s1'), chat('s2'), chat('s3')) } })
  render(<PaneGrid />)
  const tab = screen.getByRole('tab', { name: /Title s1/ })
  fireEvent.keyDown(tab, { key: ' ' })
  fireEvent.keyDown(tab, { key: 'ArrowRight' })
  fireEvent.keyDown(screen.getByRole('tab', { name: /Title s1/ }), { key: 'ArrowRight' })
  fireEvent.keyDown(screen.getByRole('tab', { name: /Title s1/ }), { key: ' ' })
  expect(shape()).toEqual([['session:s2', 'session:s3', 'session:s1']])
})

test('the divider resizes a split from the keyboard', () => {
  useApp.setState({ layouts: { p1: columns(chat('s1'), chat('s2')) } })
  render(<PaneGrid />)
  const divider = screen.getByRole('separator')
  expect(divider).toHaveAttribute('aria-valuenow', '50')
  fireEvent.keyDown(divider, { key: 'ArrowRight' })
  expect(layout().root).toMatchObject({ ratio: 0.55 })
})

test('with nothing open the project starts at a new chat', () => {
  render(<PaneGrid />)
  expect(
    screen.getByRole('heading', { name: 'What should we work on in nexum?' })
  ).toBeInTheDocument()
  expect(screen.queryByPlaceholderText('Search agents and files')).toBeNull()
})

test('an empty side of a split searches agents and files: / focuses the search, Enter opens the pick', async () => {
  const split = columns(chat('s2'), chat('s1'))
  const [first] = groupOrder(split.root)
  split.groups[first] = { ...split.groups[first], tabs: [] }
  useApp.setState({ layouts: { p1: split } })
  render(<PaneGrid />)
  const search = screen.getByPlaceholderText('Search agents and files')
  fireEvent.keyDown(window, { key: '/' })
  expect(search).toHaveFocus()
  await userEvent.type(search, 'Title s2{Enter}')
  expect(focusedTab(layout())).toEqual(chat('s2'))
})

test('a single group with a chat keeps the full chat header, with the way back while the chat is in its terminal', () => {
  const cli = { ...chat('s1'), view: 'cli' as const }
  useApp.setState({ layouts: { p1: layoutOf(cli) } })
  render(
    <>
      <WindowButtons work />
      <PaneGrid />
    </>
  )
  expect(screen.getAllByRole('group', { name: 'Chat or terminal' })).toHaveLength(1)
  expect(screen.getByRole('banner')).toContainElement(
    screen.getByRole('group', { name: 'Chat or terminal' })
  )
})

test('the groups hold no sidebar or panel button: those are fixed to the window', () => {
  useApp.setState({ layouts: { p1: columns(chat('s1'), chat('s2')) } })
  render(<PaneGrid />)
  expect(screen.queryByRole('button', { name: 'Toggle the right panel' })).toBeNull()
  expect(screen.queryByRole('button', { name: /sidebar/i })).toBeNull()
  act(() => {})
})

test('a chat alone has one row: its header drags the window and has the new tab button', () => {
  useApp.setState({ layouts: { p1: layoutOf(chat('s1')) } })
  render(<PaneGrid />)
  expect(screen.queryByRole('tablist')).toBeNull()
  const header = screen.getByRole('banner')
  expect(header).toHaveAttribute('data-tauri-drag-region')
  expect(within(header).getByRole('button', { name: 'New tab' })).toBeInTheDocument()
  act(() => useApp.setState({ layouts: { p1: layoutOf(chat('s1'), term('t1')) } }))
  expect(screen.getAllByRole('tab')).toHaveLength(2)
  expect(screen.getByRole('banner')).not.toHaveAttribute('data-tauri-drag-region')
})
