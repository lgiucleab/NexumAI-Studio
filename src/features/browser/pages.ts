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
  browserHide,
  browserOpen,
  browserSleep,
  type ApiError,
  type BrowserRect
} from '../../lib/api'
import * as s from '../../lib/bindings.zod'
import { browserEngine, browserEnginePref } from '../../lib/browserEngine'
import { listenTo } from '../../lib/ipc'
import { toastError } from '../../lib/toast'
import { useApp } from '../../stores/app'
import { allTabs, shownTabs, type ProjectLayout } from '../../stores/layout'
import { browsable } from './urls'

/** How long a page may stay out of view before it is freed. */
export const IDLE_MS = 4 * 60 * 60_000
/** How many pages stay loaded out of view. */
export const MAX_HIDDEN = 8
/** When a page that could not be freed (it holds typed text) is asked again. */
const RETRY_MS = 30 * 60_000

/** A loaded page. Times are `performance.now()`, which stands still while the computer sleeps. */
type Loaded = {
  projectId: string
  /** The address the view has (loaded by us, or reported by the page). */
  url: string
  /** The engine setting it was opened under. */
  engine: string
  /** Since when no pane shows it; null while one does. */
  hiddenAt: number | null
  /** When it last refused to be freed. */
  refusedAt: number | null
}

/** What the tab strip shows of pages: freed ones, and ones playing sound. */
export const usePages = create<{
  asleep: Record<string, boolean>
  audible: Record<string, boolean>
}>()(() => ({ asleep: {}, audible: {} }))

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

/** Sets or clears a tab's mark in `list`. */
function mark(list: 'asleep' | 'audible', tab: string, on: boolean) {
  if (!!usePages.getState()[list][tab] === on) {
    return
  }
  usePages.setState((p) => {
    const { [tab]: _, ...rest } = p[list]
    return { [list]: on ? { ...rest, [tab]: true } : rest }
  })
}

/** Shows `tab`'s page over `rect`, loading `url` unless the page is already there. */
export function showPage(tab: string, projectId: string, url: string, rect: BrowserRect) {
  const page = loaded.get(tab)
  const engine = browserEnginePref()
  if (page?.url === url && page.engine === engine) {
    page.hiddenAt = page.refusedAt = null
  } else {
    loaded.set(tab, { projectId, url, engine, hiddenAt: null, refusedAt: null })
    mark('asleep', tab, false)
    void enqueue(tab, async () => {
      try {
        await browserOpen(url, rect, projectId, tab, await browserEngine())
      } catch (e) {
        // Nothing was opened: showing the tab again tries again.
        loaded.delete(tab)
        throw e
      }
    })
  }
  placePage(tab, rect)
}

/** Moves `tab`'s page over `rect` and shows it. */
export function placePage(tab: string, rect: BrowserRect) {
  void enqueue(tab, () => browserBounds(tab, rect))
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
  const { asleep } = usePages.getState()
  const tabs = browserTabs(layouts)
  for (const tab of new Set([...loaded.keys(), ...Object.keys(asleep)])) {
    if (tabs.has(tab)) {
      continue
    }
    if (loaded.delete(tab)) {
      void enqueue(tab, () => browserClose(tab))
    }
    mark('asleep', tab, false)
    mark('audible', tab, false)
  }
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
      const app = useApp.getState()
      const layout = app.layouts[r.project]
      const url = browsable(r.url)
      // Only a page the user is looking at may open a tab.
      const shown =
        app.activeProject === r.project &&
        layout &&
        shownTabs(layout).some((t) => t.kind === 'browser' && t.id === r.tab)
      if (shown && url) {
        app.openBrowser(url, r.tab)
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
