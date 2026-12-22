/** Tests for a Browser tab: the native webview's placement, the address field, chips and Run. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'

/** Browser API calls the tab made, in order: [name, first argument]. */
const calls: [string, unknown][] = []
/** The engines the mocked build has. */
let engines = ['system']
/** A page report as the backend tags it. */
type Report = { project: string; tab: string; url?: string; title?: string }
/** The page listeners the tab registered, by event name. */
const listeners = new Map<string, (e: { payload: Report }) => void>()
/** Sends a page-address report. */
const reported = (e: { payload: Report }) => listeners.get('browser://url')?.(e)
vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false }
}))
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, fn: (e: { payload: Report }) => void) => {
    listeners.set(name, fn)
    return () => {}
  }
}))
vi.mock('../../lib/api', async (real) => ({
  ...(await real<object>()),
  openLink: async (url: string) => void calls.push(['openLink', url]),
  browserOpen: async (url: string, _rect: unknown, project: string, tab: string, engine: string) =>
    void calls.push(['open', `${project}/${tab} ${url}`], ['engine', engine]),
  browserEngines: async () => engines,
  browserBounds: async (rect: unknown) => void calls.push(['bounds', rect]),
  browserHide: async () => void calls.push(['hide', null]),
  browserGo: async (action: string) => void calls.push(['go', action])
}))
const { useApp, initialState, focusedContent } = await import('../../stores/app')
const { allTabs, columns, layoutOf } = await import('../../stores/layout')
const { BrowserTab: Tab } = await import('./BrowserTab')
const { TooltipProvider } = await import('../../components/ui/tooltip')
const { usePanel } = await import('../../stores/panel')
const { useQuickDialog } = await import('../quick/dialog')

/** The active project's shown Browser tab, with the tooltip context the app gives it. */
const BrowserTab = () => {
  const tab = useApp(focusedContent)
  return (
    <TooltipProvider>
      <Tab tab={tab as Extract<typeof tab, { kind: 'browser' }>} />
    </TooltipProvider>
  )
}

/** Browser tabs for a project in one group, the first shown: [tab id, its address]. */
const pages = (...list: [string, string | null][]) =>
  layoutOf(...list.map(([id, url]) => ({ id, kind: 'browser' as const, url })))
/** A tab's stored address. */
const urlOf = (project: string, id: string) =>
  (
    allTabs(useApp.getState().layouts[project]!).find((t) => 'id' in t && t.id === id) as {
      url: string | null
    }
  ).url

const dev = {
  id: 'c1',
  projectId: 'p1',
  label: '',
  agent: null,
  appendEnter: true,
  command: 'bun run dev',
  createdAt: 1
}
const book = {
  id: 'c2',
  projectId: 'p1',
  label: '',
  agent: null,
  appendEnter: true,
  command: 'bun run storybook',
  createdAt: 2
}
const runCommand = vi.fn(async () => {})

beforeEach(() => {
  calls.length = 0
  engines = ['system']
  localStorage.removeItem('nexum.browserEngine')
  runCommand.mockClear()
  useApp.setState({
    ...initialState,
    activeProject: 'p1',
    rightPanel: true,
    runCommand,
    layouts: { p1: pages(['b1', null]) }
  })
})

/** The addresses loaded, without the project and tab each load was tagged with. */
const opened = () =>
  calls.filter(([n]) => n === 'open').map(([, u]) => (u as string).replace(/^\S+ /, ''))
const last = () => calls.at(-1)?.[0]
const address = () => screen.getByRole('textbox', { name: en.browser.address })
/** Types `text` in the address field and presses Enter. */
const go = (text: string) => {
  fireEvent.change(address(), { target: { value: text } })
  fireEvent.submit(address())
}

test('loads the newest address, and a chip click loads another', async () => {
  useApp.setState({
    addresses: {
      p1: [
        { url: 'http://localhost:6006/', source: 'bun run storybook' },
        { url: 'http://localhost:5173/', source: 'bun run dev' }
      ]
    }
  })
  render(<BrowserTab />)
  await waitFor(() => expect(opened()).toEqual(['http://localhost:6006/']))
  fireEvent.click(screen.getByRole('button', { name: /localhost:5173/ }))
  await waitFor(() =>
    expect(opened()).toEqual(['http://localhost:6006/', 'http://localhost:5173/'])
  )
  expect(screen.getByRole('button', { name: /localhost:5173/ })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
})

test('pages open in the chosen engine, and in System when this build has no Chromium', async () => {
  useApp.setState({ addresses: { p1: [{ url: 'http://localhost:6006/', source: 'dev' }] } })
  localStorage.setItem('nexum.browserEngine', 'chromium')
  const first = render(<BrowserTab />)
  await waitFor(() => expect(opened()).toEqual(['http://localhost:6006/']))
  expect(calls.filter(([n]) => n === 'engine').map(([, e]) => e)).toEqual(['system'])
  first.unmount()
  calls.length = 0
  engines = ['system', 'chromium']
  render(<BrowserTab />)
  await waitFor(() => expect(opened()).toEqual(['http://localhost:6006/']))
  expect(calls.filter(([n]) => n === 'engine').map(([, e]) => e)).toEqual(['chromium'])
})

test("a typed address gets its scheme; other schemes and the app's own address are refused", async () => {
  render(<BrowserTab />)
  go('example.com')
  await waitFor(() => expect(opened()).toEqual(['https://example.com/']))
  go('localhost:3001')
  await waitFor(() => expect(opened()).toContain('http://localhost:3001/'))
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', `${window.location.origin}/`]) {
    go(bad)
    expect(screen.getByText(en.browser.refused)).toBeInTheDocument()
  }
  expect(opened()).toEqual(['https://example.com/', 'http://localhost:3001/'])
  expect(calls.some(([n]) => n === 'openLink')).toBe(false)
})

test("the field shows the page's real address, without loading it again", async () => {
  useApp.setState({ layouts: { p1: pages(['b1', 'http://localhost:5173/']) } })
  render(<BrowserTab />)
  await waitFor(() => expect(opened()).toHaveLength(1))
  act(() =>
    reported({ payload: { url: 'http://localhost:5173/pricing', project: 'p1', tab: 'b1' } })
  )
  expect(address()).toHaveValue('http://localhost:5173/pricing')
  expect(urlOf('p1', 'b1')).toBe('http://localhost:5173/pricing')
  await new Promise((r) => setTimeout(r, 50))
  expect(opened()).toHaveLength(1)
})

test('a page report that was loaded for another project is dropped', async () => {
  useApp.setState({
    layouts: {
      p1: pages(['b1', 'http://localhost:5173/']),
      p2: pages(['b2', 'http://localhost:4000/'])
    }
  })
  render(<BrowserTab />)
  await waitFor(() => expect(opened()).toHaveLength(1))
  // The focused project changes while p1's page is still reporting.
  act(() => useApp.setState({ activeProject: 'p2' }))
  act(() => reported({ payload: { url: 'http://localhost:5173/late', project: 'p1', tab: 'b1' } }))
  expect(urlOf('p2', 'b2')).toBe('http://localhost:4000/')
  expect(urlOf('p1', 'b1')).toBe('http://localhost:5173/')
  await waitFor(() => expect(calls).toContainEqual(['open', 'p2/b2 http://localhost:4000/']))
  act(() => reported({ payload: { url: 'http://localhost:4000/next', project: 'p2', tab: 'b2' } }))
  expect(urlOf('p2', 'b2')).toBe('http://localhost:4000/next')
})

test("switching between two browser tabs loads each one's address; a late report for the other is dropped", async () => {
  useApp.setState({
    layouts: { p1: pages(['b1', 'http://localhost:5173/'], ['b2', 'https://example.com/']) }
  })
  render(<BrowserTab />)
  await waitFor(() => expect(calls).toContainEqual(['open', 'p1/b1 http://localhost:5173/']))
  act(() => useApp.getState().activateTab('browser:b2'))
  await waitFor(() => expect(calls).toContainEqual(['open', 'p1/b2 https://example.com/']))
  expect(address()).toHaveValue('https://example.com/')
  // b1's page was still loading when b2 took the webview.
  act(() => reported({ payload: { url: 'http://localhost:5173/late', project: 'p1', tab: 'b1' } }))
  expect(urlOf('p1', 'b1')).toBe('http://localhost:5173/')
  expect(urlOf('p1', 'b2')).toBe('https://example.com/')
  act(() => useApp.getState().activateTab('browser:b1'))
  await waitFor(() =>
    expect(opened()).toEqual([
      'http://localhost:5173/',
      'https://example.com/',
      'http://localhost:5173/'
    ])
  )
})

test("the page's title names its tab; one from another tab is dropped", async () => {
  useApp.setState({ layouts: { p1: pages(['b1', 'https://example.com/'], ['b2', null]) } })
  render(<BrowserTab />)
  const title = (payload: Report) => act(() => listeners.get('browser://title')?.({ payload }))
  title({ title: 'Example', project: 'p1', tab: 'b1' })
  title({ title: 'Other', project: 'p1', tab: 'b2' })
  const tabs = allTabs(useApp.getState().layouts.p1) as { title?: string | null }[]
  expect(tabs.map((t) => t.title)).toEqual(['Example', undefined])
})

test("while the panel's edge is dragged, the webview follows on every frame", async () => {
  useApp.setState({ layouts: { p1: pages(['b1', 'https://example.com/']) } })
  const { container, unmount } = render(<BrowserTab />)
  await waitFor(() => expect(opened()).toHaveLength(1))
  const area = container.querySelector<HTMLElement>('[data-webview-area]')!
  let left = 700
  area.getBoundingClientRect = () => ({ left, top: 80, width: 1024 - left, height: 600 }) as DOMRect
  act(() => usePanel.setState({ resizing: true }))
  const bounds = () => calls.filter(([n]) => n === 'bounds').map(([, r]) => (r as { x: number }).x)
  await waitFor(() => expect(bounds()).toContain(700))
  left = 600
  // No resize event or observer callback: only the per-frame check sees the move.
  await waitFor(() => expect(bounds()).toContain(600))
  const count = bounds().length
  await new Promise((r) => setTimeout(r, 60))
  // An unchanged rectangle is not sent again.
  expect(bounds().length).toBe(count)
  act(() => usePanel.setState({ resizing: false }))
  unmount()
})

test('the webview hides while a dialog is open and when the tab goes away', async () => {
  useApp.setState({ layouts: { p1: pages(['b1', 'https://example.com/']) } })
  const { unmount } = render(<BrowserTab />)
  await waitFor(() => expect(opened()).toHaveLength(1))
  const dialog = document.createElement('div')
  dialog.setAttribute('role', 'dialog')
  document.body.appendChild(dialog)
  await waitFor(() => expect(last()).toBe('hide'))
  dialog.remove()
  await waitFor(() => expect(last()).toBe('bounds'))
  unmount()
  expect(last()).toBe('hide')
})

test("with two browser tabs on screen, the focused group's has the webview; the other asks for a click", async () => {
  const b1 = { kind: 'browser' as const, id: 'b1', url: 'https://example.com/' }
  const b2 = { kind: 'browser' as const, id: 'b2', url: 'http://localhost:5173/' }
  const l = columns(b1, b2)
  useApp.setState({ layouts: { p1: { ...l, focus: Object.keys(l.groups)[1] } } })
  render(
    <TooltipProvider>
      <Tab tab={b1} />
    </TooltipProvider>
  )
  expect(screen.getByText(en.browser.elsewhere)).toBeInTheDocument()
  await new Promise((r) => setTimeout(r, 20))
  expect(opened()).toEqual([])
  act(() => useApp.getState().focusGroup(Object.keys(l.groups)[0]))
  await waitFor(() => expect(opened()).toEqual(['https://example.com/']))
})

test('back, forward, reload and ↗ act on the page', async () => {
  useApp.setState({ layouts: { p1: pages(['b1', 'https://example.com/']) } })
  render(<BrowserTab />)
  fireEvent.click(screen.getByRole('button', { name: en.browser.back }))
  fireEvent.click(screen.getByRole('button', { name: en.browser.forward }))
  fireEvent.click(screen.getByRole('button', { name: en.browser.reload }))
  fireEvent.click(screen.getByRole('button', { name: en.browser.openExternal }))
  expect(calls.filter(([n]) => n === 'go' || n === 'openLink')).toEqual([
    ['go', 'back'],
    ['go', 'forward'],
    ['go', 'reload'],
    ['openLink', 'https://example.com/']
  ])
})

test('with no address, Run starts the only saved command', () => {
  useApp.setState({ commands: { p1: [dev] } })
  render(<BrowserTab />)
  fireEvent.click(screen.getByRole('button', { name: en.browser.run }))
  expect(runCommand).toHaveBeenCalledWith('c1')
})

test('with several saved commands, Run offers a menu of them', async () => {
  useApp.setState({ commands: { p1: [dev, book] } })
  render(<BrowserTab />)
  const run = screen.getByRole('button', { name: en.browser.run })
  // Radix opens its menu on pointer down (and on Enter from the keyboard).
  await act(async () => {
    fireEvent.keyDown(run, { key: 'Enter' })
  })
  fireEvent.click(await screen.findByRole('menuitem', { name: 'bun run storybook' }))
  expect(runCommand).toHaveBeenCalledWith('c2')
})

test("with no saved command, Add a command opens the project's command dialog", () => {
  render(<BrowserTab />)
  expect(screen.queryByRole('button', { name: en.browser.run })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.browser.addCommand }))
  expect(useQuickDialog.getState()).toEqual({ open: true, command: null })
})
