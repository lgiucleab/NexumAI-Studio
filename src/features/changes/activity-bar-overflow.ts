// Which right-panel tools fit in the activity bar beside the panel toggle, and which go under More.
// Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

/** One tool button's width, px (Orca's TOP_ACTIVITY_BUTTON_WIDTH). */
export const TOOL_WIDTH = 36

/** The More button's width, px. */
export const MORE_WIDTH = 32

/** The tools to draw in the bar, and the rest for the More menu, both in their given order. */
export type ToolFit<T> = { visible: T[]; overflow: T[] }

/**
 * Splits `items` by `available` (the strip's width, px, or null before it is measured) less its
 * horizontal `padding`. All show while they fit; otherwise More is reserved, the shown tool
 * (`active`) is pinned first, and the rest fill in order. Something always shows.
 */
export function fitTools<T extends string>(
  items: readonly T[],
  available: number | null,
  active: string,
  padding = 0
): ToolFit<T> {
  if (!available || padding + items.length * TOOL_WIDTH <= available) {
    return { visible: [...items], overflow: [] }
  }
  const shown = new Set<T>(items.filter((i) => i === active))
  let used = padding + MORE_WIDTH + shown.size * TOOL_WIDTH
  for (const item of items) {
    if (item === active) {
      continue
    }
    used += TOOL_WIDTH
    if (used > available) {
      break
    }
    shown.add(item)
  }
  // The menu tab shows no tool, so on a strip too narrow for any the first one still draws.
  if (shown.size === 0 && items.length > 0) {
    shown.add(items[0])
  }
  return {
    visible: items.filter((i) => shown.has(i)),
    overflow: items.filter((i) => !shown.has(i))
  }
}
