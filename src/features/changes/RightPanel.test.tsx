/** Tests for the right panel: its tabs, the menu, the shortcuts, and the file preview. */
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'

vi.mock('./AgentTab', () => ({ AgentTab: () => <p data-testid="agent" /> }))
vi.mock('./ChangesTab', () => ({ ChangesTab: () => <p data-testid="changes" /> }))
vi.mock('./FilesTab', () => ({ FilesTab: () => <p data-testid="files" /> }))
const { useApp, initialState, activeTab, focusedContent } = await import('../../stores/app')
const { RightPanel } = await import('./RightPanel')
const { usePanel } = await import('../../stores/panel')
const { TooltipProvider } = await import('../../components/ui/tooltip')

/** A project's tabs: one menu tab, or the given ones (the first shown). */
const tabs = (...kinds: string[]) => {
  const list = (kinds.length ? kinds : ['menu']).map((kind, i) => ({ id: `t${i}`, kind }))
  return { p1: { tabs: list, active: 't0' } } as never
}
/** A tab's × button. */
const closeButton = (name: string) =>
  screen.getByRole('button', { name: en.changes.closeTab.replace('{{name}}', name) })
/** The tab row's tabs by their labels. */
const tabLabels = () => screen.getAllByRole('tab').map((t) => t.textContent)

/** A menu-tab row by its label (the row's name also holds its info and shortcut). */
const row = (label: string) =>
  within(screen.getByRole('navigation', { name: en.changes.items })).getByRole('button', {
    name: new RegExp(`^${label}`)
  })
/** The activity bar's button for a tool. */
const tool = (label: string) =>
  within(screen.getByRole('toolbar', { name: en.changes.tools })).getByRole('button', {
    name: label
  })

/** Presses a shortcut the way this (non-Mac) test browser sends it: Ctrl, maybe Shift. */
const press = (key: string, shift = false) =>
  act(() => {
    fireEvent.keyDown(document, {
      key: shift ? key.toUpperCase() : key,
      ctrlKey: true,
      shiftKey: shift
    })
  })

beforeEach(() => {
  localStorage.clear()
  usePanel.setState({ width: 300, resizing: false })
  useApp.setState({ ...initialState, activeProject: 'p1', rightPanel: true, panelTabs: tabs() })
})

test("the menu lists Changes with the target's +/− counts, Files, Terminal and Agent", () => {
  useApp.setState({ counts: { p1: { added: 12, removed: 3, untracked: 0 } } })
  render(<RightPanel />)
  expect(row(en.changes.changes)).toHaveTextContent('+12')
  expect(row(en.changes.changes)).toHaveTextContent('−3')
  expect(row(en.changes.changes)).toHaveTextContent('Ctrl+Shift+D')
  expect(row(en.changes.files)).toHaveTextContent('Ctrl+Shift+F')
  expect(row(en.changes.terminal)).toHaveTextContent('Ctrl+J')
  expect(row(en.changes.agent)).toBeInTheDocument()
  // Picking an item fills the new tab.
  fireEvent.click(row(en.changes.agent))
  expect(screen.getByTestId('agent')).toBeInTheDocument()
  expect(screen.queryByRole('tablist')).toBeNull()
})

/** Opens More in the bar and picks a tool there. */
const pickMore = async (label: string) => {
  await userEvent.click(tool(en.changes.moreTools))
  await userEvent.click(screen.getByRole('menuitem', { name: label }))
}

test('the bar names Changes, Files and Browser, marks the one shown, and has the rest under More', async () => {
  useApp.setState({ panelTabs: tabs('files') })
  render(<RightPanel />)
  const bar = screen.getByRole('toolbar', { name: en.changes.tools })
  expect(
    within(bar)
      .getAllByRole('button')
      .map((b) => b.textContent)
  ).toEqual([en.changes.changes, en.changes.files, en.changes.browser, en.chatMenu.more])
  expect(tool(en.changes.files)).toHaveAttribute('aria-current', 'page')
  expect(tool(en.changes.changes)).not.toHaveAttribute('aria-current')
  await userEvent.click(tool(en.changes.moreTools))
  // The tools that have keys say them.
  expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual([
    `${en.changes.terminal}Ctrl+J`,
    en.changes.agent,
    `${en.changes.sidechat}Ctrl+;`,
    en.changes.tasks
  ])
})

test('a tool click shows its open tab, else opens one; the bar alone switches tools', () => {
  useApp.setState({ panelTabs: tabs('changes', 'files') })
  render(<RightPanel />)
  expect(screen.getByTestId('changes')).toBeInTheDocument()
  fireEvent.click(tool(en.changes.files))
  expect(screen.getByTestId('files')).toBeInTheDocument()
  // One row of tabs: the bar's, while no tool is open twice.
  expect(screen.queryByRole('tablist')).toBeNull()
  // Browser opens a main-area tab; the panel keeps its tools.
  fireEvent.click(tool(en.changes.browser))
  expect(screen.getByTestId('files')).toBeInTheDocument()
  expect(focusedContent(useApp.getState())?.kind).toBe('browser')
  fireEvent.click(tool(en.changes.changes))
  expect(screen.getByTestId('changes')).toBeInTheDocument()
})

test('where the window buttons sit over the panel, the tabs have a row of their own below them', () => {
  render(<RightPanel />)
  // Tests run as Windows or Linux do: not on a Mac.
  const bar = screen.getByRole('toolbar', { name: en.changes.tools })
  expect(bar.previousElementSibling).toHaveAttribute('data-tauri-drag-region')
  expect(bar.className).not.toContain('--wc')
})

test('a tool from More takes a place in the bar while it shows', async () => {
  render(<RightPanel />)
  await pickMore(en.changes.agent)
  expect(screen.getByTestId('agent')).toBeInTheDocument()
  expect(tool(en.changes.agent)).toHaveAttribute('aria-current', 'page')
})

test('Ctrl-click opens another tab of a tool; the tab row shows while a tool is open twice', () => {
  useApp.setState({ panelTabs: tabs('files') })
  render(<RightPanel />)
  expect(screen.queryByRole('tablist')).toBeNull()
  fireEvent.click(tool(en.changes.files), { ctrlKey: true })
  expect(tabLabels()).toEqual([en.changes.files, en.changes.files])
})

test('× and a middle click close tabs; the last one leaves a menu tab', () => {
  useApp.setState({ panelTabs: tabs('changes', 'files', 'agent', 'agent') })
  render(<RightPanel />)
  fireEvent.click(closeButton(en.changes.changes))
  // The active tab moves to its neighbour.
  expect(screen.getByTestId('files')).toBeInTheDocument()
  fireEvent(
    screen.getAllByRole('tab', { name: en.changes.agent })[0]!,
    new MouseEvent('auxclick', { bubbles: true, button: 1 })
  )
  // No tool open twice: the row hides, and closing what is left leaves the menu tab.
  expect(screen.queryByRole('tablist')).toBeNull()
  expect(tool(en.changes.files)).toHaveAttribute('aria-current', 'page')
  act(() => useApp.getState().closePanelTab(activeTab(useApp.getState()).id))
  act(() => useApp.getState().closePanelTab(activeTab(useApp.getState()).id))
  expect(row(en.changes.changes)).toBeInTheDocument()
})

test.each([
  ['d', true, 'changes', 'changes'],
  ['f', true, 'files', 'files']
] as const)(
  'the %s shortcut opens its item, and closes the panel there',
  (key, shift, tab, body) => {
    useApp.setState({ rightPanel: false, panelTabs: tabs('agent') })
    const { container } = render(<RightPanel />)
    press(key, shift)
    expect(activeTab(useApp.getState()).kind).toBe(tab)
    expect(screen.getByTestId(body)).toBeInTheDocument()
    press(key, shift)
    expect(container.querySelector('aside')).toHaveAttribute('inert')
    expect(useApp.getState().rightPanel).toBe(false)
  }
)

test('Browser sits after Files with Ctrl+Shift+B', () => {
  render(<RightPanel />)
  const labels = screen.getAllByRole('button').map((b) => b.textContent ?? '')
  const at = (label: string) => labels.findIndex((l) => l.startsWith(label))
  expect(at(en.changes.files)).toBe(at(en.changes.changes) + 1)
  expect(at(en.changes.browser)).toBe(at(en.changes.files) + 1)
  expect(row(en.changes.browser)).toHaveTextContent('Ctrl+Shift+B')
  fireEvent.click(row(en.changes.browser))
  expect(focusedContent(useApp.getState())?.kind).toBe('browser')
})

test('Ctrl+Shift+B shows the open browser tab in the main area, else opens one', () => {
  render(<RightPanel />)
  press('b', true)
  const first = focusedContent(useApp.getState())
  expect(first?.kind).toBe('browser')
  press('b', true)
  expect(focusedContent(useApp.getState())).toEqual(first)
})

test('showChanges switches to Changes even when the panel is open on another tab', () => {
  useApp.setState({ panelTabs: tabs('files', 'changes') })
  render(<RightPanel />)
  act(() => useApp.getState().showChanges())
  expect(screen.getByTestId('changes')).toBeInTheDocument()
})

test('a preview opens as a main-area tab; the panel stays on its tool', () => {
  useApp.setState({ panelTabs: tabs('files') })
  render(<RightPanel />)
  act(() => useApp.getState().openPreview({ projectId: 'p1' }, 'src/a.ts'))
  expect(screen.getByTestId('files')).toBeInTheDocument()
  expect(focusedContent(useApp.getState())).toMatchObject({ kind: 'preview', path: 'src/a.ts' })
  // Opening it again shows the same tab.
  const id = (focusedContent(useApp.getState()) as { id: string }).id
  act(() => useApp.getState().openPreview({ projectId: 'p1' }, 'src/a.ts'))
  expect(focusedContent(useApp.getState())).toMatchObject({ id })
  expect(useApp.getState().screen).toBe('work')
})

test('the panel toggle uses the foreground color when open, never the accent', async () => {
  const { PanelToggle } = await import('./RightPanel')
  render(
    <TooltipProvider>
      <PanelToggle />
    </TooltipProvider>
  )
  const button = screen.getByRole('button', { name: en.changes.togglePanel })
  expect(button).toHaveAttribute('aria-pressed', 'true')
  expect(button.className).toContain('text-foreground')
  expect(button.className).not.toMatch(/text-(primary|attention)/)
})

test('closing shuts the panel at once and drops its content shortly after', () => {
  vi.useFakeTimers()
  useApp.setState({ panelTabs: tabs('changes') })
  const { container } = render(<RightPanel />)
  const aside = container.querySelector('aside')!
  expect(aside).not.toHaveClass('transition-[width]') // shuts at once, no slide
  expect(aside).toHaveStyle({ width: '300px' })
  act(() => useApp.setState({ rightPanel: false }))
  // Still drawn while it narrows, but out of reach.
  expect(aside).toHaveStyle({ width: '0px' })
  expect(aside).toHaveAttribute('inert')
  expect(screen.getByTestId('changes')).toBeInTheDocument()
  act(() => vi.advanceTimersByTime(300))
  expect(screen.queryByTestId('changes')).toBeNull()
  act(() => useApp.setState({ rightPanel: true }))
  expect(aside).toHaveStyle({ width: '300px' })
  expect(screen.getByTestId('changes')).toBeInTheDocument()
  vi.useRealTimers()
})

test("the panel button mirrors the sidebar's: same box and the panel-right icon", async () => {
  const { PanelToggle } = await import('./RightPanel')
  render(
    <TooltipProvider>
      <PanelToggle />
    </TooltipProvider>
  )
  const b = screen.getByRole('button', { name: en.changes.togglePanel })
  expect(b).toHaveClass('h-7', 'w-7', 'hover:bg-default')
  expect(b.querySelector('svg')).toHaveClass('lucide-panel-right')
})

/** The panel's drag handle on its left edge. */
const handle = () => screen.getByRole('separator', { name: en.changes.resizePanel })

test('dragging the left edge sets the width, within 260px and half the window', () => {
  // the test window is 1024px wide, so at most 512px.
  const { container } = render(<RightPanel />)
  const aside = container.querySelector('aside')!
  fireEvent.mouseDown(handle(), { clientX: 700, button: 0 })
  expect(usePanel.getState().resizing).toBe(true)
  // No slide while dragging: the edge follows the pointer.
  expect(aside.className).toContain('transition-none')
  fireEvent.mouseMove(window, { clientX: 600 })
  expect(usePanel.getState().width).toBe(400)
  expect(aside).toHaveStyle({ width: '400px' })
  fireEvent.mouseMove(window, { clientX: 0 })
  expect(usePanel.getState().width).toBe(512)
  fireEvent.mouseMove(window, { clientX: 1000 })
  expect(usePanel.getState().width).toBe(260)
  fireEvent.mouseUp(window)
  expect(usePanel.getState().resizing).toBe(false)
  expect(localStorage.getItem('nexum.rightPanelWidth')).toBe('260')
})

test('a double-click on the edge resets 300px, and arrow keys step 16px', () => {
  usePanel.setState({ width: 450 })
  render(<RightPanel />)
  expect(handle()).toHaveAttribute('aria-valuenow', '450')
  expect(handle()).toHaveAttribute('aria-valuemin', '260')
  expect(handle()).toHaveAttribute('aria-valuemax', '512')
  fireEvent.doubleClick(handle())
  expect(usePanel.getState().width).toBe(300)
  fireEvent.keyDown(handle(), { key: 'ArrowLeft' })
  expect(usePanel.getState().width).toBe(316)
  fireEvent.keyDown(handle(), { key: 'ArrowRight' })
  fireEvent.keyDown(handle(), { key: 'ArrowRight' })
  expect(usePanel.getState().width).toBe(284)
})

test('the slide opens to the stored width and closes to nothing', () => {
  usePanel.setState({ width: 380 })
  const { container } = render(<RightPanel />)
  const aside = container.querySelector('aside')!
  expect(aside).toHaveStyle({ width: '380px' })
  // The content keeps its width while the aside slides, so nothing reflows.
  expect(aside.querySelector('[data-panel-content]')).toHaveStyle({ width: '380px' })
  act(() => useApp.setState({ rightPanel: false }))
  expect(aside).toHaveStyle({ width: '0px' })
})

test('the menu tab lists Side chat, then Background tasks, last', () => {
  render(<RightPanel />)
  expect(row(en.changes.sidechat)).toHaveTextContent('Ctrl+;')
  // Background tasks has no shortcut.
  expect(row(en.changes.tasks)).not.toHaveTextContent('Ctrl')
  const rows = within(screen.getByRole('navigation', { name: en.changes.items })).getAllByRole(
    'button'
  )
  expect(rows.slice(-2)).toEqual([row(en.changes.sidechat), row(en.changes.tasks)])
})
