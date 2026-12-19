/** Tests that every backend reply and event payload is checked against its generated schema. */
import { beforeEach, expect, test, vi } from 'vitest'

/** What the mocked `invoke` resolves with. */
let reply: unknown = null
const invoke = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({
  invoke: async (...args: unknown[]) => {
    invoke(...args)
    return reply
  },
  Channel: class {}
}))
/** The handler the code under test registered, by event name. */
const handlers = new Map<string, (e: { payload: unknown }) => void>()
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (event: string, handler: (e: { payload: unknown }) => void) => {
    handlers.set(event, handler)
    return () => {}
  }
}))
const toastError = vi.fn()
vi.mock('sonner', () => ({ toast: { error: (...a: unknown[]) => toastError(...a) } }))

const api = await import('./api')
const ipc = await import('./ipc')
const { z } = await import('zod')

beforeEach(() => {
  invoke.mockReset()
  toastError.mockReset()
  reply = null
})

/** Every command wrapper `api.ts` exports. */
const wrappers = Object.entries(api as Record<string, unknown>).filter(
  (entry): entry is [string, (...a: unknown[]) => Promise<unknown>] =>
    typeof entry[1] === 'function'
)

test.each(wrappers)('%s turns a malformed reply into an ApiError', async (_name, wrapper) => {
  // Nothing any command returns is a symbol, so this fails every schema.
  reply = Symbol('malformed')
  const err = await Promise.resolve()
    .then(() => wrapper(undefined, undefined, undefined, undefined))
    .catch((e: unknown) => e)
  expect(invoke).toHaveBeenCalled()
  expect(err).toMatchObject({ code: 'ipc.invalid', message: invoke.mock.calls[0][0] })
})

test('a malformed reply toasts once per command', async () => {
  // A fresh module, so the commands the loop above already toasted about count again.
  vi.resetModules()
  const fresh = await import('./api')
  reply = 42
  await fresh.accountsList().catch(() => {})
  await fresh.accountsList().catch(() => {})
  await fresh.projectsList().catch(() => {})
  expect(toastError).toHaveBeenCalledTimes(2)
})

test('a well-formed reply passes through unchanged', async () => {
  reply = [{ id: 'p', name: 'P', path: null, createdAt: 1 }]
  expect(await api.projectsList()).toEqual(reply)
})

test('a reply missing a field is refused', async () => {
  reply = [{ id: 'p', name: 'P', createdAt: 1 }]
  expect(await api.projectsList().catch((e: unknown) => e)).toMatchObject({ code: 'ipc.invalid' })
})

test('listenTo drops a malformed payload and passes a good one', async () => {
  const seen: number[] = []
  await ipc.listenTo('test://n', z.number(), (n) => seen.push(n))
  handlers.get('test://n')?.({ payload: 'nope' })
  handlers.get('test://n')?.({ payload: 7 })
  expect(seen).toEqual([7])
  expect(toastError).toHaveBeenCalledTimes(1)
})
