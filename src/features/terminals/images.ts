/**
 * A terminal's recent images: ones dropped on it or pasted into it, shown as
 * chips in its footer (Orca's recent images), newest first, at most five.
 * Each keeps a Blob URL of its bytes for the hover preview.
 */

/** One recent image. `path` is what was typed at the prompt. */
export type TermImage = { name: string; path: string; size: number; url: string; pasted: boolean }

const MAX = 5
const EMPTY: TermImage[] = []
const lists = new Map<string, TermImage[]>()
const listeners = new Set<() => void>()

/** Tells the chips something changed. */
function changed() {
  for (const fn of listeners) {
    fn()
  }
}

export const termImages = {
  /** Adds `image` first; the same path again moves to the front; one pushed out frees its URL. */
  add(key: string, image: TermImage): void {
    const kept = (lists.get(key) ?? EMPTY).filter((i) => i.path !== image.path)
    const next = [image, ...kept]
    for (const gone of next.slice(MAX)) {
      URL.revokeObjectURL(gone.url)
    }
    lists.set(key, next.slice(0, MAX))
    changed()
  },

  /** The images of `key`, newest first; the same array until it changes. */
  list(key: string): TermImage[] {
    return lists.get(key) ?? EMPTY
  },

  /** Forgets `key`'s images (its terminal was closed). */
  clear(key: string): void {
    const gone = lists.get(key)
    if (!gone) {
      return
    }
    for (const i of gone) {
      URL.revokeObjectURL(i.url)
    }
    lists.delete(key)
    changed()
  },

  /** Called on every change. Returns the unsubscribe. */
  subscribe(fn: () => void): () => void {
    listeners.add(fn)
    return () => listeners.delete(fn)
  }
}
