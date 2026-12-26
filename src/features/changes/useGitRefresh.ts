/**
 * Keeps git state fresh without a file watcher: on mount, when the window
 * gets focus, and every 10 seconds while the window is visible, it refreshes
 * the right panel's target (closed too: the chat header counts its files, and a
 * new one opens the panel) and every project's diff counts; another chat's at once. Mounted once, in the shell.
 */
import { useEffect, useRef } from 'react'
import { panelTarget, targetKey, useApp } from '../../stores/app'

/** How often git state is re-read while the window is visible. */
const INTERVAL_MS = 10_000

/** Refreshes git status and counts on focus and on a timer. */
export function useGitRefresh(): void {
  const shown = useApp((s) => {
    const target = panelTarget(s)
    return target && targetKey(target)
  })
  const first = useRef(true)
  useEffect(() => {
    // The effect below reads the first one.
    if (first.current) {
      first.current = false
      return
    }
    const s = useApp.getState()
    const target = panelTarget(s)
    if (target) {
      void s.refreshGit(target)
    }
  }, [shown])
  useEffect(() => {
    const refresh = () => {
      const s = useApp.getState()
      const target = panelTarget(s)
      if (target) {
        void s.refreshGit(target)
      }
      void s.refreshCounts()
    }
    refresh()
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        refresh()
      }
    }, INTERVAL_MS)
    window.addEventListener('focus', refresh)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [])
}
