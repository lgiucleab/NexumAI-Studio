/**
 * Whether a message from an MCP App is small enough to be turned into JSON. It arrives as a
 * structured clone, which keeps shared references; JSON writes each one out again, so a few
 * kilobytes could become gigabytes.
 * Ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */

/** Keys JSON leaves out still cost a step each. */
const MAX_OMITTED = 1_000_000

/** False once `value`'s JSON is sure to pass `maxChars`; the work is bounded, cycles included. */
export function jsonFits(value: unknown, maxChars: number): boolean {
  let chars = 0
  let omitted = 0
  const pending: unknown[] = [value]
  while (pending.length > 0) {
    const next = pending.pop()
    if (typeof next === 'string') {
      chars += next.length + 2
    } else if (ArrayBuffer.isView(next)) {
      chars += next.byteLength
    } else if (Array.isArray(next)) {
      chars += next.length + 1
      for (let i = next.length - 1; i >= 0 && chars <= maxChars; i--) {
        pending.push(next[i])
      }
    } else if (typeof next === 'object' && next !== null) {
      chars += 2
      for (const [key, child] of Object.entries(next)) {
        if (chars > maxChars || omitted > MAX_OMITTED) {
          return false
        }
        if (child === undefined) {
          omitted++
        } else {
          chars += key.length + 4
          pending.push(child)
        }
      }
    } else {
      chars++
    }
    if (chars > maxChars) {
      return false
    }
  }
  return true
}
