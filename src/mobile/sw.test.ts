/** Tests for the phone's service worker, run in a small stand-in for its global scope. */
import { readFileSync } from 'node:fs'
import { expect, test, vi } from 'vitest'

type Handler = (e: Record<string, unknown>) => void

/** Loads the worker; returns its handlers and the scope it talks to. */
function load(
  windows: object[] = [],
  fetch = vi.fn<(x: unknown) => Promise<Response>>(async () => new Response(''))
) {
  const on: Record<string, Handler> = {}
  const kept = new Map<string, Response>()
  const url = (x: unknown) =>
    new URL(typeof x === 'string' ? x : (x as Request).url, 'https://x').href
  const cache = {
    match: async (x: unknown) => kept.get(url(x))?.clone(),
    put: async (x: unknown, res: Response) => void kept.set(url(x), res),
    addAll: async (all: string[]) => all.forEach((x) => kept.set(url(x), new Response(`old ${x}`)))
  }
  const caches = { open: async () => cache, delete: async () => kept.clear() }
  const scope = {
    addEventListener: (type: string, f: Handler) => (on[type] = f),
    registration: { showNotification: vi.fn(async () => {}), scope: 'https://x/m/' },
    clients: { matchAll: vi.fn(async () => windows), openWindow: vi.fn(async () => {}) },
    skipWaiting: vi.fn()
  }
  // oxlint-disable-next-line no-new-func -- the worker is a plain script, as the browser runs it.
  new Function('self', 'caches', 'fetch', readFileSync('src/mobile/public/sw.js', 'utf8'))(
    scope,
    caches,
    fetch
  )
  /** Sends an event and waits for what it keeps the worker alive for. */
  const fire = async (type: string, e: Record<string, unknown>) => {
    let done: unknown
    on[type]({ waitUntil: (p: unknown) => (done = p), ...e })
    await done
  }
  /** What the page gets for `url`; undefined when the worker leaves it to the browser. */
  const get = async (address: string, mode = 'no-cors') => {
    let answer: Promise<Response> | undefined
    const request = { url: address, mode, method: 'GET' }
    on.fetch({ request, respondWith: (r: Promise<Response>) => (answer = r) })
    return (await answer)?.text()
  }
  return { scope, fire, get, kept }
}

const note = { id: 'c1', title: 'Fix the login bug', body: 'Needs your answer' }

test('an alert has the name of the chat and replaces the last one of that chat', async () => {
  const { scope, fire } = load()
  await fire('push', { data: { json: () => note } })
  expect(scope.registration.showNotification).toHaveBeenCalledWith(
    note.title,
    expect.objectContaining({ body: note.body, tag: 'c1', data: 'c1' })
  )
})

test('a tap opens the chat in the page that is open, or in a new one', async () => {
  const page = { focus: vi.fn(), postMessage: vi.fn() }
  const open = load([page])
  const tap = { notification: { data: 'c1', close: vi.fn() } }
  await open.fire('notificationclick', tap)
  expect(page.postMessage).toHaveBeenCalledWith({ chat: 'c1' })
  expect(page.focus).toHaveBeenCalled()
  const closed = load()
  await closed.fire('notificationclick', tap)
  expect(closed.scope.clients.openWindow).toHaveBeenCalledWith('https://x/m/#chat=c1')
})

const page = (n: number) => `<script src="/m/assets/index-${n}.js"></script>`

test('the page opens without a network, and a new one takes the place of the old', async () => {
  let now = page(1)
  const fetch = vi.fn<(x: unknown) => Promise<Response>>(async () => new Response(now))
  const { fire, get, kept } = load([], fetch)
  await fire('install', {})
  expect([...kept.keys()]).toEqual(['https://x/m/', 'https://x/m/assets/index-1.js'])
  fetch.mockRejectedValue(new TypeError('offline'))
  expect(await get('https://x/m/?a#b', 'navigate')).toBe(page(1))
  expect(await get('https://x/m/assets/index-1.js')).toBe('old /m/assets/index-1.js')
  now = page(2)
  fetch.mockImplementation(async () => new Response(now))
  expect(await get('https://x/m/', 'navigate')).toBe(page(2))
  expect(kept.has('https://x/m/assets/index-1.js')).toBe(false)
  now = 'two'
  expect(await get('https://x/m/assets/index-2.js')).toBe('two')
  expect(kept.has('https://x/m/assets/index-2.js')).toBe(true)
})

test('nothing but the page and its files is kept', async () => {
  const { get } = load()
  expect(await get('https://x/v1/relay/phone?channel=secret')).toBeUndefined()
  expect(await get('https://y/m/assets/a.js')).toBeUndefined()
})
