/** Tests for a Browser tab: the native webview's placement, the address field, chips and Run. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'

/** Browser API calls the tab made, in order: [name, what for]. */
const calls: [string, unknown][] = []
/** The engines the mocked build has. */
let engines = ['system']
/** A page report as the backend tags it. */
type Report = { project: string; tab: string; url?: string; title?: string; key?: string }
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
  browserOpen: async (o: {
    url: string
    project: string
    tab: string
    engine: string
    profile: string
    device: unknown
  }) =>
    void calls.push(
      ['open', `${o.project}/${o.tab} ${o.url}`],
      ['engine', o.engine],
      ['profile', o.profile],
      ['device', o.device]
    ),
  browserDevice: async (tab: string, device: string | null) =>
    void calls.push(['device', `${tab} ${device}`]),
  browserEngines: async () => engines,
  browserProfiles: async () => [
    { id: 'default', name: '' },
    { id: 'w1', name: 'Work' }
  ],
  browserLogins: async () => [],
  browserBounds: async (_tab: string, rect: unknown) => void calls.push(['bounds', rect]),
  browserHide: async (tab: string) => void calls.push(['hide', tab]),
  browserClose: async (tab: string) => void calls.push(['close', tab]),
  browserGo: async (tab: string, action: string) => void calls.push(['go', `${tab} ${action}`]),
  browserZoom: async (tab: string, percent: number) =>
    void calls.push(['zoom', `${tab} ${percent}`]),
  browserFind: async (tab: string, query: string, at: number | null) => {
    calls.push(['find', `${tab} ${query} ${at}`])
    return query ? { at: at ?? 1, total: 5 } : { at: 0, total: 0 }
  }
}))
const { useApp, initialState, focusedContent } = await import('../../stores/app')
const { allTabs, columns, layoutOf } = await import('../../stores/layout')
const { BrowserTab: Tab } = await import('./BrowserTab')
const { watchPages } = await import('./pages')
const { TooltipProvider } = await import('../../components/ui/tooltip')
const { useSettings } = await import('../../stores/settings')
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

let stop = () => {}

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
  stop = watchPages()
})
afterEach(() => {
  cleanup()
  // Every tab closes, so the next test starts with nothing loaded.
  useApp.setState({ layouts: {} })
  stop()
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
  useApp.setState({ layouts: {} })
  useApp.setState({ layouts: { p1: pages(['b1', null]) } })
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

test('a page of another project keeps reporting to its own tab', async () => {
  useApp.setState({
    layouts: {
      p1: pages(['b1', 'http://localhost:5173/']),
      p2: pages(['b2', 'http://localhost:4000/'])
    }
  })
  render(<BrowserTab />)
  await waitFor(() => expect(opened()).toHaveLength(1))
  act(() => useApp.setState({ activeProject: 'p2' }))
  act(() => reported({ payload: { url: 'http://localhost:5173/late', project: 'p1', tab: 'b1' } }))
  expect(urlOf('p2', 'b2')).toBe('http://localhost:4000/')
  expect(urlOf('p1', 'b1')).toBe('http://localhost:5173/late')
})

test('switching between two browser tabs keeps both pages: going back loads nothing', async () => {
  useApp.setState({
    layouts: { p1: pages(['b1', 'http://localhost:5173/'], ['b2', 'https://example.com/']) }
  })
  render(<BrowserTab />)
  await waitFor(() => expect(calls).toContainEqual(['open', 'p1/b1 http://localhost:5173/']))
  act(() => useApp.getState().activateTab('browser:b2'))
  await waitFor(() => expect(calls).toContainEqual(['open', 'p1/b2 https://example.com/']))
  expect(calls).toContainEqual(['hide', 'b1'])
  expect(address()).toHaveValue('https://example.com/')
  act(() => useApp.getState().activateTab('browser:b1'))
  await waitFor(() => expect(calls).toContainEqual(['hide', 'b2']))
  await waitFor(() => expect(last()).toBe('bounds'))
  expect(opened()).toHaveLength(2)
})

test("the page's title names its own tab; one from a tab without a page is dropped", async () => {
  useApp.setState({ layouts: { p1: pages(['b1', 'https://example.com/'], ['b2', null]) } })
  render(<BrowserTab />)
  await waitFor(() => expect(opened()).toHaveLength(1))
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
  await waitFor(() => expect(last()).toBe('hide'))
})

test('two browser tabs side by side both show their page', async () => {
  const b1 = { kind: 'browser' as const, id: 'b1', url: 'https://example.com/' }
  const b2 = { kind: 'browser' as const, id: 'b2', url: 'http://localhost:5173/' }
  useApp.setState({ layouts: { p1: columns(b1, b2) } })
  render(
    <TooltipProvider>
      <Tab tab={b1} />
      <Tab tab={b2} />
    </TooltipProvider>
  )
  await waitFor(() => expect(opened()).toEqual(['https://example.com/', 'http://localhost:5173/']))
  expect(calls.some(([n]) => n === 'hide')).toBe(false)
})

test("a worktree's browser tab opens on the address its own terminals printed", async () => {
  useApp.setState({
    addresses: {
      p1: [
        { url: 'http://localhost:9000/', source: null },
        { url: 'http://localhost:7000/', source: null, session: 's1' }
      ]
    }
  })
  const tab = { kind: 'browser' as const, id: 'b1', url: null, target: { sessionId: 's1' } }
  useApp.setState({ layouts: { p1: layoutOf(tab) } })
  render(<BrowserTab />)
  await waitFor(() => expect(opened()).toEqual(['http://localhost:7000/']))
})

/** Shows one browser tab on a page and waits for it to load. */
async function onPage() {
  useApp.setState({ layouts: { p1: pages(['b1', 'http://localhost:5173/']) } })
  const view = render(<BrowserTab />)
  await waitFor(() => expect(last()).toBe('bounds'))
  calls.length = 0
  return view
}
/** Reports `key` pressed inside tab b1's page. */
const pressed = (key: string) =>
  act(() => listeners.get('browser://key')?.({ payload: { project: 'p1', tab: 'b1', key } }))
/** Opens the page menu. */
const menu = () =>
  fireEvent.keyDown(screen.getByRole('button', { name: en.browser.menu }), { key: 'Enter' })
/** The calls named `name`, by what for. */
const of = (name: string) => calls.filter(([n]) => n === name).map(([, v]) => v)

test('the page menu finds, zooms, reloads past the cache, and opens the developer tools', async () => {
  await onPage()
  menu()
  fireEvent.click(await screen.findByRole('menuitem', { name: new RegExp(en.browser.hardReload) }))
  menu()
  fireEvent.click(await screen.findByRole('menuitem', { name: new RegExp(en.browser.devtools) }))
  await waitFor(() => expect(of('go')).toEqual(['b1 hard_reload', 'b1 devtools']))
  menu()
  // Zooming keeps the menu open, for the next step.
  fireEvent.click(await screen.findByRole('menuitem', { name: en.settings.uiZoom.zoomOut }))
  fireEvent.click(screen.getByRole('menuitem', { name: en.settings.uiZoom.zoomOut }))
  await waitFor(() => expect(of('zoom').at(-1)).toBe('b1 80'))
  fireEvent.click(screen.getByRole('menuitem', { name: new RegExp(en.browser.find) }))
  expect(await screen.findByRole('search')).toBeInTheDocument()
})

test('a zoomed page says so in the bar, and a click there goes back to 100%', async () => {
  await onPage()
  pressed('zoom_in')
  const chip = await screen.findByRole('button', { name: en.browser.zoomReset })
  expect(chip).toHaveTextContent('110%')
  fireEvent.click(chip)
  await waitFor(() => expect(of('zoom')).toEqual(['b1 110', 'b1 100']))
  expect(screen.queryByRole('button', { name: en.browser.zoomReset })).toBeNull()
})

test('a page freed while zoomed comes back zoomed', async () => {
  await onPage()
  pressed('zoom_out')
  useApp.setState({ layouts: { p1: pages(['b1', 'https://example.com/']) } })
  await waitFor(() => expect(opened()).toEqual(['https://example.com/']))
  await waitFor(() => expect(of('zoom')).toEqual(['b1 90', 'b1 90']))
})

/** Gives every element the same place, for tests about where the page goes. */
const areaIs = (x: number, y: number, width: number, height: number) =>
  vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(x, y, width, height))
/** Picks a screen size in the page menu. */
async function pickSize(name: string | RegExp) {
  menu()
  fireEvent.keyDown(await screen.findByRole('menuitem', { name: en.browser.size.title }), {
    key: 'ArrowRight'
  })
  fireEvent.click(await screen.findByRole('menuitemradio', { name }))
}

test('a phone size makes the page small, shrinks it to fit, and says it is a phone', async () => {
  const rect = areaIs(0, 0, 780, 422)
  await onPage()
  await pickSize(/iPhone/)
  await waitFor(() => expect(of('device')).toEqual(['b1 iphone']))
  // Half its height fits, so the page is drawn at half size and still measures 390 × 844.
  await waitFor(() =>
    expect(of('bounds').at(-1)).toEqual({ x: 292.5, y: 0, width: 195, height: 422 })
  )
  expect(of('zoom').at(-1)).toBe('b1 50')
  pressed('zoom_in')
  await waitFor(() => expect(of('zoom').at(-1)).toBe('b1 55'))
  // The bar says which screen, and a click there goes back to filling the area.
  fireEvent.click(screen.getByRole('button', { name: en.browser.size.clear }))
  await waitFor(() => expect(of('device')).toEqual(['b1 iphone', 'b1 null']))
  await waitFor(() => expect(of('zoom').at(-1)).toBe('b1 110'))
  expect(of('bounds').at(-1)).toEqual({ x: 0, y: 0, width: 780, height: 422 })
  rect.mockRestore()
})

test('a laptop size changes only the size, and a page loaded anew keeps its screen', async () => {
  const rect = areaIs(0, 0, 2000, 2000)
  await onPage()
  await pickSize(new RegExp(en.browser.size.laptop))
  await waitFor(() => expect(of('bounds').at(-1)).toMatchObject({ width: 1440, height: 900 }))
  expect(of('device')).toEqual([])
  await pickSize(/Pixel/)
  useApp.setState({ layouts: { p1: pages(['b1', 'https://example.com/']) } })
  await waitFor(() => expect(of('device')).toEqual(['b1 pixel', 'pixel']))
  rect.mockRestore()
})

test('a custom size is typed in a row under the bar', async () => {
  const rect = areaIs(0, 0, 2000, 2000)
  await onPage()
  menu()
  fireEvent.keyDown(await screen.findByRole('menuitem', { name: en.browser.size.title }), {
    key: 'ArrowRight'
  })
  fireEvent.click(await screen.findByRole('menuitem', { name: en.browser.size.custom }))
  const width = await screen.findByRole('spinbutton', { name: en.browser.size.width })
  await waitFor(() => expect(width).toHaveFocus())
  fireEvent.change(width, { target: { value: '800' } })
  fireEvent.change(screen.getByRole('spinbutton', { name: en.browser.size.height }), {
    target: { value: '600' }
  })
  fireEvent.click(screen.getByRole('button', { name: en.browser.size.apply }))
  await waitFor(() => expect(of('bounds').at(-1)).toMatchObject({ width: 800, height: 600 }))
  expect(screen.queryByRole('spinbutton')).toBeNull()
  rect.mockRestore()
})

test('keys pressed in the page or beside it work alike', async () => {
  await onPage()
  pressed('find')
  expect(await screen.findByRole('search')).toBeInTheDocument()
  pressed('hard_reload')
  pressed('devtools')
  pressed('reload')
  fireEvent.keyDown(address(), { key: 'R', ctrlKey: true, shiftKey: true })
  fireEvent.keyDown(address(), { key: '-', ctrlKey: true })
  await waitFor(() =>
    expect(of('go')).toEqual(['b1 hard_reload', 'b1 devtools', 'b1 reload', 'b1 hard_reload'])
  )
  expect(of('zoom')).toEqual(['b1 90'])
})

test('find steps through the hits and wraps; closing it clears the marks', async () => {
  await onPage()
  pressed('find')
  const bar = await screen.findByRole('search')
  const field = within(bar).getByRole('textbox', { name: en.browser.find })
  expect(field).toHaveFocus()
  fireEvent.change(field, { target: { value: 'trial' } })
  expect(await within(bar).findByText('2 of 5')).toBeInTheDocument()
  fireEvent.keyDown(field, { key: 'Enter', shiftKey: true })
  expect(await within(bar).findByText('1 of 5')).toBeInTheDocument()
  fireEvent.click(within(bar).getByRole('button', { name: en.pdf.previous }))
  expect(await within(bar).findByText('5 of 5')).toBeInTheDocument()
  fireEvent.click(within(bar).getByRole('button', { name: en.pdf.next }))
  expect(await within(bar).findByText('1 of 5')).toBeInTheDocument()
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(screen.queryByRole('search')).toBeNull()
  await waitFor(() =>
    expect(of('find')).toEqual([
      'b1 trial null',
      'b1 trial 0',
      'b1 trial 4',
      'b1 trial 0',
      'b1  null'
    ])
  )
})

test('the address of the link under the pointer shows below the page', async () => {
  await onPage()
  const over = (url: string) =>
    act(() => listeners.get('browser://link')?.({ payload: { project: 'p1', tab: 'b1', url } }))
  over('http://localhost:5173/signup')
  expect(screen.getByText('http://localhost:5173/signup')).toBeInTheDocument()
  over('')
  expect(screen.queryByText('http://localhost:5173/signup')).toBeNull()
})

test('a click in a page makes its group the focused one', async () => {
  const b1 = { kind: 'browser' as const, id: 'b1', url: 'https://example.com/' }
  const b2 = { kind: 'browser' as const, id: 'b2', url: 'http://localhost:5173/' }
  useApp.setState({ layouts: { p1: columns(b1, b2) } })
  for (const id of ['b1', 'b2', 'b1']) {
    listeners.get('browser://focus')?.({ payload: { project: 'p1', tab: id } })
    expect(focusedContent(useApp.getState())).toMatchObject({ id })
  }
})

test('the page follows the interface zoom: its place is in window points, not CSS pixels', async () => {
  localStorage.setItem('nexum.uiZoom', '1')
  const rect = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(10, 20, 100, 50))
  await onPage()
  act(() => void window.dispatchEvent(new Event('resize')))
  await waitFor(() => expect(of('bounds').at(-1)).toEqual({ x: 12, y: 24, width: 120, height: 60 }))
  rect.mockRestore()
  localStorage.removeItem('nexum.uiZoom')
})

test('back, forward, reload and Open in your browser act on the page', async () => {
  await onPage()
  fireEvent.click(screen.getByRole('button', { name: en.browser.back }))
  fireEvent.click(screen.getByRole('button', { name: en.browser.forward }))
  fireEvent.click(screen.getByRole('button', { name: en.browser.reload }))
  menu()
  fireEvent.click(await screen.findByRole('menuitem', { name: en.browser.openExternal }))
  expect(calls.filter(([n]) => n === 'go' || n === 'openLink')).toEqual([
    ['go', 'b1 back'],
    ['go', 'b1 forward'],
    ['go', 'b1 reload'],
    ['openLink', 'http://localhost:5173/']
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
  expect(useQuickDialog.getState()).toEqual({ open: true, command: null, projectId: null })
})

test('the page menu moves a tab to another profile, which loads its page again, and opens Settings', async () => {
  await onPage()
  menu()
  const sub = await screen.findByRole('menuitem', { name: new RegExp(en.browser.profile.title) })
  await waitFor(() => expect(sub).toHaveTextContent(en.browser.profile.default))
  fireEvent.keyDown(sub, { key: 'ArrowRight' })
  fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Work' }))
  await waitFor(() => expect(of('profile')).toEqual(['w1']))
  expect(allTabs(useApp.getState().layouts.p1!)[0]).toMatchObject({ profile: 'w1' })
  menu()
  fireEvent.click(await screen.findByRole('menuitem', { name: en.browser.settings }))
  expect(useSettings.getState()).toMatchObject({ open: true, section: 'browser' })
  useSettings.getState().close()
})
