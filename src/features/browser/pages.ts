/**
 * The browser pages kept loaded, one native web view per browser tab: which are on
 * screen, and which are freed (Orca's Memory Saver): out of view for four hours, or the
 * longest unseen when more than eight are out of view. A freed page's tab is "asleep"
 * and loads again when shown. Also hands each page's reports to its tab, seen or not.
 */
import { create } from 'zustand'
import {
  browserBounds,
  browserClose,
  browserDevice,
  browserGo,
  browserHide,
  browserOpen,
  browserSleep,
  browserZoom,
  type ApiError,
  type BrowserKey
} from '../../lib/api'
import * as s from '../../lib/bindings.zod'
import { browserEngine, browserEnginePref } from '../../lib/browserEngine'
import { listenTo } from '../../lib/ipc'
import { toastError } from '../../lib/toast'
import { useApp } from '../../stores/app'
import { allTabs, groupOf, shownTabs, type ProjectLayout } from '../../stores/layout'
import type { placed, ScreenSize } from './sizes'
import { forgetDesign } from './design/store'
import { forgetDownloads } from './downloads'
import { browsable } from './urls'

/** How long a page may stay out of view before it is freed. */
export const IDLE_MS = 4 * 60 * 60_000
/** How many pages stay loaded out of view. */
export const MAX_HIDDEN = 8
/** Chrome's page zoom steps, in percent. */
const ZOOMS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500]
/** When a page that could not be freed (it holds typed text) is asked again. */
const RETRY_MS = 30 * 60_000

/** A loaded page. Times are `performance.now()`, which stands still while the computer sleeps. */
type Loaded = {
  projectId: string
  /** The address the view has (loaded by us, or reported by the page). */
  url: string
  /** How much smaller than its size it is drawn, to fit the tab. */
  fit: number
  /** The engine setting it was opened under. */
  engine: string
  /** Since when no pane shows it; null while one does. */
  hiddenAt: number | null
  /** When it last refused to be freed. */
  refusedAt: number | null
}

/**
 * What the interface shows of pages: freed ones, ones playing sound, their zoom in percent (kept
 * while freed, as is the screen size), the link under the pointer, and how often find was asked for (none: closed).
 */
export const usePages = create<{
  asleep: Record<string, boolean>
  audible: Record<string, boolean>
  zoom: Record<string, number>
  size: Record<string, ScreenSize>
  link: Record<string, string>
  finding: Record<string, number>
}>()(() => ({ asleep: {}, audible: {}, zoom: {}, size: {}, link: {}, finding: {} }))

const loaded = new Map<string, Loaded>()
/** Each tab's calls run one after the other, so a hide can't overtake the open before it. */
const queues = new Map<string, Promise<unknown>>()
let timer: ReturnType<typeof setTimeout> | undefined
let freeing = false

/** Runs `call` after the tab's earlier ones; a failure reaches the error bar. */
function enqueue<T>(tab: string, call: () => Promise<T>): Promise<T | undefined> {
  const next = (queues.get(tab) ?? Promise.resolve())
    .then(call)
    .catch((e: ApiError) => void toastError(e))
  queues.set(tab, next)
  void next.then(() => queues.get(tab) === next && queues.delete(tab))
  return next
}

/** Sets a tab's `value` in `list`; a falsy one removes it. */
function mark(
  list: keyof ReturnType<typeof usePages.getState>,
  tab: string,
  value: boolean | number | string | ScreenSize
) {
  if ((usePages.getState()[list][tab] ?? false) === (value || false)) {
    return
  }
  usePages.setState((p) => {
    const { [tab]: _, ...rest } = p[list]
    return { [list]: value ? { ...rest, [tab]: value } : rest }
  })
}

/** Zooms `tab`'s page to `percent`. */
export function zoomPage(tab: string, percent: number) {
  mark('zoom', tab, percent === 100 ? 0 : percent)
  void enqueue(tab, () => drawZoom(tab))
}

/** Tells `tab`'s page how large to draw: its zoom, times what makes its screen fit the tab. */
function drawZoom(tab: string) {
  const percent = (usePages.getState().zoom[tab] ?? 100) * (loaded.get(tab)?.fit ?? 1)
  return browserZoom(tab, Math.round(percent * 100) / 100)
}

/** Gives `tab`'s page the screen `size` (null: all of the tab). Another device loads it again. */
export function resizePage(tab: string, size: ScreenSize | null) {
  const before = usePages.getState().size[tab]?.device
  mark('size', tab, size ?? false)
  if (before !== size?.device && loaded.has(tab)) {
    void enqueue(tab, () => browserDevice(tab, size?.device ?? null))
  }
}

/** Closes `tab`'s find row. */
export const closeFind = (tab: string) => mark('finding', tab, 0)

/** Back or forward in `tab`'s page. */
export const movePage = (tab: string, way: 'back' | 'forward') =>
  void enqueue(tab, () => browserGo(tab, way))

/** Does what one of the Browser's shortcuts asks of `tab`'s page. */
export function runPageKey(tab: string, key: BrowserKey) {
  const { zoom, finding } = usePages.getState()
  const at = ZOOMS.indexOf(zoom[tab] ?? 100)
  switch (key) {
    case 'find':
      return mark('finding', tab, (finding[tab] ?? 0) + 1)
    case 'zoom_in':
      return zoomPage(tab, ZOOMS[Math.min(at + 1, ZOOMS.length - 1)])
    case 'zoom_out':
      return zoomPage(tab, ZOOMS[Math.max(at - 1, 0)])
    case 'zoom_reset':
      return zoomPage(tab, 100)
    default:
      return void enqueue(tab, () => browserGo(tab, key))
  }
}

/** Where a page goes, and how much smaller than its size it is drawn there. */
type Place = ReturnType<typeof placed>

/** Shows `tab`'s page at `place`, loading `url` unless the page is already there. */
export function showPage(tab: string, projectId: string, url: string, place: Place) {
  const page = loaded.get(tab)
  const engine = browserEnginePref()
  if (page?.url === url && page.engine === engine) {
    page.hiddenAt = page.refusedAt = null
  } else {
    const { rect, fit } = place
    loaded.set(tab, { projectId, url, fit, engine, hiddenAt: null, refusedAt: null })
    mark('asleep', tab, false)
    void enqueue(tab, async () => {
      try {
        const device = usePages.getState().size[tab]?.device ?? null
        const engine = await browserEngine()
        await browserOpen({ url, rect, project: projectId, tab, engine, device })
      } catch (e) {
        // Nothing was opened: showing the tab again tries again.
        loaded.delete(tab)
        throw e
      }
      if (usePages.getState().zoom[tab] || fit !== 1) {
        await drawZoom(tab)
      }
    })
  }
  placePage(tab, place)
}

/** Moves `tab`'s page to `place` and shows it. */
export function placePage(tab: string, { rect, fit }: Place) {
  const page = loaded.get(tab)
  void enqueue(tab, () => browserBounds(tab, rect))
  if (page && page.fit !== fit) {
    page.fit = fit
    void enqueue(tab, () => drawZoom(tab))
  }
}

/** Hides `tab`'s page while something of Nexum's is drawn over its place. */
export function coverPage(tab: string) {
  if (loaded.has(tab)) {
    void enqueue(tab, () => browserHide(tab))
  }
}

/** Hides `tab`'s page: no pane shows it any more. */
export function leavePage(tab: string) {
  const page = loaded.get(tab)
  if (page) {
    page.hiddenAt = performance.now()
    coverPage(tab)
    void free()
  }
}

/** Frees `tab`'s page unless it says no; its tab keeps the address it was on. */
async function sleep(tab: string, page: Loaded) {
  const url = await enqueue(tab, () => browserSleep(tab))
  if (loaded.get(tab) !== page) {
    return
  }
  if (typeof url !== 'string') {
    page.refusedAt = performance.now()
    return
  }
  loaded.delete(tab)
  mark('audible', tab, false)
  mark('link', tab, '')
  if (browsable(url)) {
    useApp.getState().setBrowserPage(page.projectId, tab, { url })
  }
  // A tab shown again meanwhile sees this and loads its page anew.
  mark('asleep', tab, true)
}

/** Frees what is due, the longest unseen first, and sets the timer for the next. */
async function free() {
  if (freeing) {
    return
  }
  freeing = true
  const seen = new Set<string>()
  for (;;) {
    const now = performance.now()
    const hidden = [...loaded]
      .flatMap(([tab, page]) => (page.hiddenAt === null ? [] : [{ tab, page, at: page.hiddenAt }]))
      .toSorted((a, b) => a.at - b.at)
    const next = hidden.find(
      ({ tab, page, at }) =>
        !seen.has(tab) &&
        (page.refusedAt === null || now - page.refusedAt >= RETRY_MS) &&
        (hidden.length > MAX_HIDDEN || now - at >= IDLE_MS)
    )
    if (!next) {
      const wakes = hidden.map(({ page, at }) =>
        page.refusedAt === null ? at + IDLE_MS : page.refusedAt + RETRY_MS
      )
      clearTimeout(timer)
      if (wakes.length > 0) {
        timer = setTimeout(() => void free(), Math.max(1000, Math.min(...wakes) - now))
      }
      break
    }
    seen.add(next.tab)
    await sleep(next.tab, next.page)
  }
  freeing = false
}

/** The browser tabs of every project. */
function browserTabs(layouts: Record<string, ProjectLayout>): Set<string> {
  return new Set(
    Object.values(layouts)
      .flatMap(allTabs)
      .flatMap((t) => (t.kind === 'browser' ? [t.id] : []))
  )
}

/** Closes the pages whose tabs are gone. */
function closeGone(layouts: Record<string, ProjectLayout>) {
  const pages = usePages.getState()
  const tabs = browserTabs(layouts)
  forgetDownloads(tabs)
  forgetDesign(tabs)
  const lists = Object.keys(pages) as (keyof typeof pages)[]
  for (const tab of new Set([...loaded.keys(), ...lists.flatMap((l) => Object.keys(pages[l]))])) {
    if (tabs.has(tab)) {
      continue
    }
    if (loaded.delete(tab)) {
      void enqueue(tab, () => browserClose(tab))
    }
    lists.forEach((l) => mark(l, tab, false))
  }
}

/** The layout showing `tab` of `project` right now, if one does. */
function shownIn(project: string, tab: string): ProjectLayout | undefined {
  const { activeProject, layouts } = useApp.getState()
  const layout = activeProject === project ? layouts[project] : undefined
  return layout && shownTabs(layout).some((t) => t.kind === 'browser' && t.id === tab)
    ? layout
    : undefined
}

/** Follows every page's reports and every tab's closing. Started once, from `App`; returns the stop. */
export function watchPages(): () => void {
  const page = useApp.getState().setBrowserPage
  const offs = [
    // A load: the old title goes with the old page.
    listenTo('browser://url', s.browserReportSchema, (r) => {
      const known = loaded.get(r.tab)
      if (known) {
        known.url = r.url
        page(r.project, r.tab, { url: r.url, title: null })
      }
    }),
    listenTo('browser://title', s.browserTitleSchema, (r) => {
      if (loaded.has(r.tab)) {
        page(r.project, r.tab, { title: r.title || null })
      }
    }),
    listenTo('browser://status', s.browserStatusSchema, (r) => {
      const known = loaded.get(r.tab)
      if (!known) {
        return
      }
      mark('audible', r.tab, r.audible)
      if (known.url !== r.url) {
        known.url = r.url
        page(r.project, r.tab, { url: r.url })
      }
    }),
    listenTo('browser://popup', s.browserReportSchema, (r) => {
      const url = browsable(r.url)
      // Only a page the user is looking at may open a tab.
      if (url && shownIn(r.project, r.tab)) {
        useApp.getState().openBrowser(url, r.tab)
      }
    }),
    listenTo('browser://link', s.browserReportSchema, (r) => {
      if (loaded.has(r.tab)) {
        mark('link', r.tab, r.url)
      }
    }),
    listenTo('browser://key', s.browserKeyReportSchema, (r) => {
      if (loaded.has(r.tab)) {
        runPageKey(r.tab, r.key)
      }
    }),
    // A native view swallows the click that would focus its group.
    listenTo('browser://focus', s.browserTagSchema, (r) => {
      const layout = shownIn(r.project, r.tab)
      const group = layout && groupOf(layout, `browser:${r.tab}`)
      if (group && group.id !== layout.focus) {
        useApp.getState().focusGroup(group.id)
      }
    })
  ]
  const off = useApp.subscribe((now, before) => {
    if (now.layouts !== before.layouts) {
      closeGone(now.layouts)
    }
  })
  return () => {
    off()
    offs.forEach((o) => void o.then((f) => f()))
  }
}
