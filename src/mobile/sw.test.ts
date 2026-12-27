/** Tests for the phone's service worker, run in a small stand-in for its global scope. */
import { readFileSync } from 'node:fs'
import { expect, test, vi } from 'vitest'

type Handler = (e: Record<string, unknown>) => void

/** Loads the worker; returns its handlers and the scope it talks to. */
function load(windows: object[] = []) {
  const on: Record<string, Handler> = {}
  const scope = {
    addEventListener: (type: string, f: Handler) => (on[type] = f),
    registration: { showNotification: vi.fn(async () => {}), scope: 'https://x/m/' },
    clients: { matchAll: vi.fn(async () => windows), openWindow: vi.fn(async () => {}) },
    skipWaiting: vi.fn()
  }
  // oxlint-disable-next-line no-new-func -- the worker is a plain script, as the browser runs it.
  new Function('self', readFileSync('src/mobile/public/sw.js', 'utf8'))(scope)
  /** Sends an event and waits for what it keeps the worker alive for. */
  const fire = async (type: string, e: Record<string, unknown>) => {
    let done: unknown
    on[type]({ waitUntil: (p: unknown) => (done = p), ...e })
    await done
  }
  return { scope, fire }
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
