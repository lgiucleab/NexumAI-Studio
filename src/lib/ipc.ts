/**
 * Checks what the backend sends against the zod schemas generated from its Rust types
 * (`bindings.zod.ts`, spec step 2.17), so a reply of the wrong shape fails here, with a typed
 * `ApiError`, instead of somewhere deep in the UI.
 */
import { listen } from '@tauri-apps/api/event'
import { toast } from 'sonner'
import { z } from 'zod'
import i18n from '../i18n'
import type { ApiError } from './api'
import { windowLabel } from './windowLabel'

/** A command that returns nothing: Tauri sends `null` for Rust's `()`. */
export const none = z
  .null()
  .optional()
  .transform(() => undefined)

/** Raw bytes (`tauri::ipc::Response`), which arrive as an `ArrayBuffer`. */
export const rawBytes = z.instanceof(ArrayBuffer)

/** Commands and events already toasted about this session. */
const warned = new Set<string>()

/**
 * Returns `value` as `schema` reads it. Otherwise it throws `ApiError` `ipc.invalid` and, the
 * first time for `source` (a command or event name), toasts, so a broken poll can't flood the screen.
 */
export function parsed<T>(source: string, schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value)
  if (result.success) {
    return result.data
  }
  // Paths and messages only: the payload itself may hold the user's data.
  console.error(
    `ipc.invalid ${source}`,
    result.error.issues.map((i) => [i.path, i.message])
  )
  if (!warned.has(source)) {
    warned.add(source)
    toast.error(i18n.t('toast.ipcInvalid', { command: source }), { id: `ipc.invalid:${source}` })
  }
  throw { code: 'ipc.invalid', message: source } satisfies ApiError
}

/**
 * Listens to a backend event, handing on only payloads that match `schema`. What is sent to one
 * window reaches that one alone; a plain `listen` would hear every window's.
 */
export function listenTo<T>(event: string, schema: z.ZodType<T>, handler: (payload: T) => void) {
  const heard = (e: { payload: unknown }) => {
    let payload: T
    try {
      payload = parsed(event, schema, e.payload)
    } catch {
      // Already reported by `parsed`; a bad event is dropped, not thrown into Tauri's loop.
      return
    }
    handler(payload)
  }
  return listen<unknown>(event, heard, { target: windowLabel })
}
