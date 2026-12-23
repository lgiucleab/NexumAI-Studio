/** Tests for the browser pages kept loaded: one per tab, freed when out of view too long or too many. */
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

/** Backend calls, in order: [name, tab, url]. */
const calls: string[][] = []
/** What `browserSleep` answers per tab; null keeps the page (it holds typed text). */
const answers = new Map<string, string | null>()
type Handler = (e: { payload: unknown }) => void
const listeners = new Map<string, Handler>()
vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false }
}))
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, fn: Handler) => {
    listeners.set(name, fn)
    return () => {}
  }
}))
vi.mock('../../lib/api', async (real) => ({
  ...(await real<object>()),
  browserEngines: async () => ['system'],
  browserOpen: async (o: { url: string; tab: string; profile: string }) =>
    void calls.push(['open', o.tab, o.url, o.profile]),
  browserBounds: async (tab: string) => void calls.push(['bounds', tab]),
  browserHide: async (tab: string) => void calls.push(['hide', tab]),
  browserClose: async (tab: string) => void calls.push(['close', tab]),
  browserSleep: async (tab: string) => {
    calls.push(['sleep', tab])
    return answers.has(tab) ? answers.get(tab)! : `https://${tab}.com/`
  }
}))
const { useApp, initialState } = await import('../../stores/app')
const { allTabs, layoutOf } = await import('../../stores/layout')
const { usePages } = await import('./pageState')
const { setBrowserPrefs } = await import('../../lib/browserPrefs')
const { MAX_HIDDEN, coverPage, forgetProfile, leavePage, showPage, watchPages } =
  await import('./pages')

const HOUR = 60 * 60_000
const IDLE_MS = 4 * HOUR

const PLACE = { rect: { x: 0, y: 0, width: 10, height: 10 }, fit: 1 }
const tab = (id: string) => ({ kind: 'browser' as const, id, url: `https://${id}.com/` })
const ids = Array.from({ length: MAX_HIDDEN + 3 }, (_, i) => `b${i}`)
/** The tabs `name` was called for. */
const of = (name: string) => calls.filter(([n]) => n === name).map(([, t]) => t)
/** Loads a page and takes it out of view, a second after the last one. */
async function visit(id: string) {
  showPage(id, 'p1', `https://${id}.com/`, PLACE, 'default')
  leavePage(id)
  await vi.advanceTimersByTimeAsync(1000)
}
let stop = () => {}

beforeEach(() => {
  vi.useFakeTimers()
  calls.length = 0
  answers.clear()
  setBrowserPrefs({ freeAfter: 4 })
  useApp.setState({
    ...initialState,
    activeProject: 'p1',
    layouts: { p1: layoutOf(...ids.map(tab)) }
  })
  stop = watchPages()
})
afterEach(async () => {
  // Every tab closes, so the next test starts with nothing loaded.
  useApp.setState({ layouts: {} })
  await vi.advanceTimersByTimeAsync(10)
  stop()
  vi.useRealTimers()
})

test('a page seen before is shown again without loading, and keeps its place meanwhile', async () => {
  await visit('b0')
  showPage('b0', 'p1', 'https://b0.com/', PLACE, 'default')
  await vi.advanceTimersByTimeAsync(10)
  expect(of('open')).toEqual(['b0'])
  expect(calls.at(-1)).toEqual(['bounds', 'b0'])
})

test('at most eight pages stay loaded out of view: the one unseen the longest is freed', async () => {
  expect(MAX_HIDDEN).toBe(8)
  for (const id of ids.slice(0, MAX_HIDDEN)) {
    await visit(id)
  }
  expect(of('sleep')).toEqual([])
  await visit('b8')
  expect(of('sleep')).toEqual(['b0'])
  expect(usePages.getState().asleep).toEqual({ b0: true })
})

test('a page with typed text is kept, and the next oldest goes instead', async () => {
  answers.set('b0', null)
  for (const id of ids.slice(0, MAX_HIDDEN + 1)) {
    await visit(id)
  }
  expect(of('sleep')).toEqual(['b0', 'b1'])
  expect(usePages.getState().asleep).toEqual({ b1: true })
  // It is not asked again at every tab change.
  await visit('b9')
  expect(of('sleep')).toEqual(['b0', 'b1', 'b2'])
})

test('a page out of view for four hours is freed and loads again when it returns', async () => {
  await visit('b0')
  showPage('b1', 'p1', 'https://b1.com/', PLACE, 'default')
  await vi.advanceTimersByTimeAsync(IDLE_MS - 5000)
  expect(of('sleep')).toEqual([])
  await vi.advanceTimersByTimeAsync(10_000)
  // The page on screen is never freed.
  expect(of('sleep')).toEqual(['b0'])
  showPage('b0', 'p1', 'https://b0.com/', PLACE, 'default')
  await vi.advanceTimersByTimeAsync(10)
  expect(of('open')).toEqual(['b0', 'b1', 'b0'])
  expect(usePages.getState().asleep).toEqual({})
})

test('a page only covered by a dialog does not count as out of view', async () => {
  showPage('b0', 'p1', 'https://b0.com/', PLACE, 'default')
  coverPage('b0')
  await vi.advanceTimersByTimeAsync(IDLE_MS * 2)
  expect(of('hide')).toEqual(['b0'])
  expect(of('sleep')).toEqual([])
})

test('a freed page returns to the address it was on', async () => {
  answers.set('b0', 'https://b0.com/deep')
  await visit('b0')
  await vi.advanceTimersByTimeAsync(IDLE_MS)
  const t = allTabs(useApp.getState().layouts.p1!)[0]
  expect(t).toMatchObject({ url: 'https://b0.com/deep' })
})

test('closing a tab closes its page; moving it does not', async () => {
  await visit('b0')
  await visit('b1')
  const l = useApp.getState().layouts.p1!
  useApp.getState().moveTab(tab('b0'), Object.keys(l.groups)[0], 3)
  await vi.advanceTimersByTimeAsync(10)
  expect(of('close')).toEqual([])
  useApp.getState().closeTab('browser:b0')
  await vi.advanceTimersByTimeAsync(10)
  expect(of('close')).toEqual(['b0'])
})

test('a page out of view still reports its address, title and sound to its own tab', async () => {
  await visit('b0')
  const say = (event: string, payload: object) =>
    listeners.get(event)?.({ payload: { project: 'p1', tab: 'b0', ...payload } })
  say('browser://url', { url: 'https://b0.com/next' })
  say('browser://title', { title: 'Next' })
  // An address changed by the page's own script keeps the title.
  say('browser://status', { url: 'https://b0.com/next#a', audible: true })
  const t = allTabs(useApp.getState().layouts.p1!)[0]
  expect(t).toMatchObject({ url: 'https://b0.com/next#a', title: 'Next' })
  expect(usePages.getState().audible).toEqual({ b0: true })
  showPage('b0', 'p1', 'https://b0.com/next#a', PLACE, 'default')
  await vi.advanceTimersByTimeAsync(10)
  expect(of('open')).toEqual(['b0'])
})

test('a link that wants a new window opens a tab beside its page, only from a page on screen', async () => {
  const urls = () => allTabs(useApp.getState().layouts.p1!).map((t) => 'url' in t && t.url)
  const popup = (id: string) =>
    listeners.get('browser://popup')?.({
      payload: { project: 'p1', tab: id, url: 'https://new.com/' }
    })
  popup('b3')
  expect(urls()).not.toContain('https://new.com/')
  popup('b0')
  expect(urls()[1]).toBe('https://new.com/')
})

test('Settings says after how long a page is freed; never still keeps at most eight', async () => {
  await visit('b0')
  setBrowserPrefs({ freeAfter: 1 })
  await vi.advanceTimersByTimeAsync(HOUR + 1000)
  expect(of('sleep')).toEqual(['b0'])
  setBrowserPrefs({ freeAfter: 0 })
  await visit('b1')
  await vi.advanceTimersByTimeAsync(200 * HOUR)
  expect(of('sleep')).toEqual(['b0'])
  for (const id of ids.slice(2, 2 + MAX_HIDDEN)) {
    await visit(id)
  }
  expect(of('sleep')).toEqual(['b0', 'b1'])
})

test('a tab moved to another profile loads its page again there', async () => {
  showPage('b0', 'p1', 'https://b0.com/', PLACE, 'default')
  showPage('b0', 'p1', 'https://b0.com/', PLACE, 'work')
  await vi.advanceTimersByTimeAsync(10)
  expect(calls.filter(([n]) => n === 'open').map((c) => c[3])).toEqual(['default', 'work'])
})

test("a removed profile's pages count as freed; the others stay", async () => {
  showPage('b0', 'p1', 'https://b0.com/', PLACE, 'work')
  showPage('b1', 'p1', 'https://b1.com/', PLACE, 'default')
  forgetProfile('work')
  expect(usePages.getState().asleep).toEqual({ b0: true })
})
