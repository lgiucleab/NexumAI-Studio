/**
 * Moving through the window by keyboard: F6 goes to its next part (sidebar, chat, message box,
 * right panel) and Shift+F6 back; Up and Down go through the sidebar's rows. A part is whatever
 * has `data-part`; one that holds other parts (the main area) counts only when it has none.
 */
import { useEffect, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { pressed } from '../../lib/keyboard/shortcuts'

/** The parts that can be reached now, in the order they are on screen. */
const parts = () =>
  [...document.querySelectorAll<HTMLElement>('[data-part]')].filter(
    (p) =>
      !p.closest('[inert]') && !p.querySelector('[data-part]') && (p.checkVisibility?.() ?? true)
  )

/** Moves the focus on F6 and Shift+F6; dialogs and terminal programs keep the keys. */
export function usePartKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const step = pressed('nextPart', e) ? 1 : pressed('previousPart', e) ? -1 : 0
      if (!step || (e.target as Element | null)?.closest?.('.xterm, [role$="dialog"]')) {
        return
      }
      e.preventDefault()
      const all = parts()
      const now = all.findIndex((p) => p.contains(document.activeElement))
      // From nowhere, forward is the first and back is the last.
      const to = all.at(now === -1 ? Math.min(step, 0) : (now + step) % all.length)
      const row =
        to?.querySelector<HTMLElement>('[data-chat-row][aria-current]') ??
        to?.querySelector<HTMLElement>('[data-chat-row]')
      ;(row ?? to)?.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
}

/** Up and Down on a row of the sidebar go to the one beside it. */
export function onRowKey(e: ReactKeyboardEvent<HTMLElement>) {
  const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
  const row = (e.target as Element).closest('[data-chat-row]')
  if (!step || !row || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) {
    return
  }
  e.preventDefault()
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-chat-row]')]
  rows[rows.indexOf(row as HTMLElement) + step]?.focus()
}
