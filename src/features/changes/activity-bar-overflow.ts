// Which right-panel tools the bar shows by name, and which go under More.
// After Orca's activity bar (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

/** The tools with a place of their own; another one takes a place only while it shows. */
const NAMED = 3

/** The More button's width, px. */
export const MORE_WIDTH = 60

/** The tools to draw in the bar, and the rest for the More menu, both in their given order. */
export type ToolFit<T> = { visible: T[]; overflow: T[] }

/**
 * Splits `items` by `available` (the strip's width, px, or null before it is measured): the shown
 * tool (`active`) first, then the named ones in order while they fit beside More. Something
 * always shows.
 */
export function fitTools<T extends string>(
  items: readonly T[],
  available: number | null,
  active: string,
  width: (item: T) => number
): ToolFit<T> {
  const room = (available || Infinity) - MORE_WIDTH
  // The menu tab shows no tool, so on a strip too narrow for any the first one still draws.
  const shown = new Set<T>([items.find((i) => i === active) ?? items[0]])
  let used = [...shown].reduce((sum, i) => sum + width(i), 0)
  for (const item of items.slice(0, NAMED)) {
    if (shown.has(item)) {
      continue
    }
    used += width(item)
    if (used > room) {
      break
    }
    shown.add(item)
  }
  return {
    visible: items.filter((i) => shown.has(i)),
    overflow: items.filter((i) => !shown.has(i))
  }
}
