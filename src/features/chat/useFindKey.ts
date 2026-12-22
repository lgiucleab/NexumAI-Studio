/** The key that opens Find in chat (Phase 4 §6.2.7). */
import { useCallback, useEffect, useMemo, useState, type RefObject } from 'react'
import { useApp } from '../../stores/app'
import { useSettings } from '../../stores/settings'

/**
 * ⌘F / Ctrl+F for the chat inside `root`: while the focus is in there, or, with `alone`, nowhere.
 * Returns how often it was asked for (0 = closed) and what closes it.
 */
export function useFindKey(root: RefObject<HTMLElement | null>, alone: boolean) {
  const [asked, setAsked] = useState(0)
  useEffect(() => {
    /** Opens the bar, or puts the focus back in it. */
    const onKey = (e: KeyboardEvent) => {
      if (
        !(e.metaKey || e.ctrlKey) ||
        e.altKey ||
        e.shiftKey ||
        e.key.toLowerCase() !== 'f' ||
        e.defaultPrevented ||
        // Another screen hides the chat, which stays mounted.
        useApp.getState().screen !== 'work' ||
        useSettings.getState().open
      ) {
        return
      }
      const inside = e.target instanceof Node && root.current?.contains(e.target)
      if (inside || (alone && e.target === document.body)) {
        e.preventDefault()
        setAsked((n) => n + 1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [root, alone])
  const close = useCallback(() => setAsked(0), [])
  return useMemo(() => ({ asked, close }), [asked, close])
}

/** What `useFindKey` returns. */
export type Find = ReturnType<typeof useFindKey>
