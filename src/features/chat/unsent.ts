/**
 * Keeps what is typed in a message box and not sent yet, so quitting never loses it. The backend
 * has it in its encrypted database; `load` in the store puts it back at the start.
 */
import * as api from '../../lib/api'
import { findSession, useApp, type State } from '../../stores/app'

/** How long typing may wait to be saved. */
const WAIT_MS = 500
/** What a box holds, as compared and saved. */
type Held = { text: string; files: string[] }
const NOTHING: Held = { text: '', files: [] }

/** What waits to be saved, by box: a chat's id, or the project's of a new chat. */
const waiting = new Map<string, Held>()
/** What this window saved last, by box. */
const saved = new Map<string, string>()
let timer: ReturnType<typeof setTimeout> | undefined

/** Saves now what waits. */
export async function saveUnsent(): Promise<void> {
  clearTimeout(timer)
  timer = undefined
  const all = [...waiting]
  waiting.clear()
  await Promise.all(
    all.map(async ([id, held]) => {
      const now = JSON.stringify(held)
      if (now === (saved.get(id) ?? JSON.stringify(NOTHING))) {
        return
      }
      const s = useApp.getState()
      // shortcut: a side chat's box is not kept; add it when someone misses it.
      const target = findSession(s, id)
        ? { sessionId: id }
        : s.projects.some((p) => p.id === id)
          ? { projectId: id }
          : null
      if (!target) {
        return
      }
      saved.set(id, now)
      try {
        await api.draftsSave(target, held.text, held.files)
      } catch (e) {
        // Typing goes on; the next change tries again.
        saved.delete(id)
        console.warn('[unsent] not kept:', e)
      }
    })
  )
}

/** The box `id` holds this now. */
export function keepUnsent(id: string, text: string, attachments: api.AttachmentSource[]): void {
  waiting.set(id, { text, files: attachments.flatMap((a) => ('path' in a ? [a.path] : [])) })
  // Not put off by more typing.
  timer ??= setTimeout(() => void saveUnsent(), WAIT_MS)
}

/** Saves at once what boxes off screen were given or lost: another window may take it next. */
export function keepPrefills(s: State, before: State): void {
  if (s.prefill === before.prefill && s.prefillFiles === before.prefillFiles) {
    return
  }
  const ids = [s.prefill, before.prefill, s.prefillFiles, before.prefillFiles].flatMap(Object.keys)
  for (const id of new Set(ids)) {
    if (s.prefill[id] !== before.prefill[id] || s.prefillFiles[id] !== before.prefillFiles[id]) {
      waiting.set(id, { text: s.prefill[id] ?? '', files: s.prefillFiles[id] ?? [] })
    }
  }
  // After the whole change: `keepTyped` clears first.
  queueMicrotask(() => void saveUnsent())
}
