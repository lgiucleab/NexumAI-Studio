/**
 * Opening a search result: scroll its row into view and tint it, fading over
 * 3 s (Orca's settings target highlight; the fade is CSS, off with reduced motion).
 */
import { useEffect, useState } from 'react'

/** Orca's class; `index.css` draws the tint. */
export const HIGHLIGHT_CLASS = 'settings-target-highlight'
const HIGHLIGHT_MS = 3000
/** Lazy sections may take a few frames to show their rows. */
const MAX_FRAMES = 60

/** Opens every fold around `row`, and the one it is. */
function openFolds(row: Element) {
  for (let fold = row.closest('details'); fold;) {
    fold.open = true
    fold = fold.parentElement?.closest('details') ?? null
  }
}

/** Returns `highlight(id)`: tints row `id` of the shown section, once it renders. */
export function useTargetHighlight(): (id: string | null) => void {
  const [target, setTarget] = useState<{ id: string; n: number } | null>(null)
  useEffect(() => {
    if (!target) {
      return
    }
    let frame = 0
    let row: Element | null = null
    let raf = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const find = () => {
      row = document.querySelector(`[data-setting="${CSS.escape(target.id)}"]`)
      if (!row) {
        // A closed fold makes its rows when it opens; the next frame finds them.
        document
          .querySelector<HTMLDetailsElement>(`details[data-holds~="${CSS.escape(target.id)}"]`)
          ?.setAttribute('open', '')
        if (++frame < MAX_FRAMES) {
          raf = requestAnimationFrame(find)
        }
        return
      }
      openFolds(row)
      row.scrollIntoView?.({ block: 'center' })
      row.classList.add(HIGHLIGHT_CLASS)
      timer = setTimeout(() => row?.classList.remove(HIGHLIGHT_CLASS), HIGHLIGHT_MS)
    }
    find()
    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(timer)
      row?.classList.remove(HIGHLIGHT_CLASS)
    }
  }, [target])
  // A new object each time, so opening the same row again tints it again.
  return (id) => setTarget(id ? { id, n: Date.now() } : null)
}
