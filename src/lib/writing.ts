/**
 * "Someone is writing on the other screen", between the computer and a paired phone: when to tell
 * the other side, and how long its word is believed. The text itself is never sent.
 */
import { useCallback, useEffect, useRef, useState } from 'react'

/** Least time between two "writing" messages (each one counts against the relay's quota). */
const EVERY_MS = 3000
/** How long a sign stays without news: the other side may have closed or lost its connection. */
const STAYS_MS = 6000

/**
 * Turns what a message box holds, given at every change, into `send(true)` while it is written in
 * and `send(false)` once it is empty (sent, or cleared). What the box starts with is not writing.
 */
export function writingSender(send: (on: boolean) => void): (text: string) => void {
  let before: string | null = null
  let told = 0
  return (text) => {
    const changed = before !== null && text !== before
    before = text
    if (!changed) {
      return
    }
    if (!text.trim()) {
      if (told) {
        told = 0
        send(false)
      }
    } else if (Date.now() - told >= EVERY_MS) {
      told = Date.now()
      send(true)
    }
  }
}

/** Whether the other side is writing, and the function to call with its word. */
export function useWriting(): [boolean, (on: boolean) => void] {
  const [writing, setWriting] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const say = useCallback((on: boolean) => {
    clearTimeout(timer.current)
    setWriting(on)
    if (on) {
      timer.current = setTimeout(() => setWriting(false), STAYS_MS)
    }
  }, [])
  useEffect(() => () => clearTimeout(timer.current), [])
  return [writing, say]
}
