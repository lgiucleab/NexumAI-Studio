/**
 * Where the floating terminal sits: its first place, staying inside the window, resizing by an
 * edge, and the place kept as a distance to the nearest corner, so it follows that corner when
 * the window changes size.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */

/** The panel's rectangle, in CSS pixels of the window. */
export type Bounds = { left: number; top: number; width: number; height: number }
/** The window's size. */
export type View = { width: number; height: number }
/** A place as distances to a corner. */
export type Anchored = {
  x: 'left' | 'right'
  y: 'top' | 'bottom'
  dx: number
  dy: number
  width: number
  height: number
}
/** The edge or corner being pulled. */
export type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

const SIZE = { width: 920, height: 560 }
const MIN = { width: 420, height: 280 }
/** The gap to the window's edges; the title bar and its buttons stay free. */
const MARGIN = 8
const TOP = 36

/** `v` within `min` and `max`; `min` wins when the window is too small for both. */
const within = (v: number, min: number, max: number) => Math.max(min, Math.min(v, max))

/** The window as it is now. */
export const viewport = (): View => ({ width: window.innerWidth, height: window.innerHeight })

/** The place of a panel nobody has moved. */
export function defaultBounds(view: View): Bounds {
  const width = within(SIZE.width, MIN.width, view.width - 48)
  const height = within(SIZE.height, MIN.height, view.height - 96)
  return clamp(
    { left: view.width - width - 24, top: view.height - height - 84, width, height },
    view
  )
}

/** The place filling the window between the title bar and the status bar. */
export function maximized(view: View): Bounds {
  return { left: 12, top: TOP, width: view.width - 24, height: view.height - TOP - 36 }
}

/** `b` moved, and shrunk if it must be, to fit the window. */
export function clamp(b: Bounds, view: View): Bounds {
  const width = within(b.width, MIN.width, view.width - MARGIN * 2)
  const height = within(b.height, MIN.height, view.height - TOP - MARGIN)
  return {
    left: within(b.left, MARGIN, view.width - width - MARGIN),
    top: within(b.top, TOP, view.height - height - MARGIN),
    width,
    height
  }
}

/** `b` with one edge or corner pulled by `dx`, `dy`; the opposite one does not move. */
export function resize(b: Bounds, edge: Edge, dx: number, dy: number, view: View): Bounds {
  let { left, top } = b
  let right = b.left + b.width
  let bottom = b.top + b.height
  if (edge.includes('w')) {
    left = Math.min(Math.max(left + dx, MARGIN), right - MIN.width)
  }
  if (edge.includes('e')) {
    right = within(right + dx, left + MIN.width, view.width - MARGIN)
  }
  if (edge.includes('n')) {
    top = Math.min(Math.max(top + dy, TOP), bottom - MIN.height)
  }
  if (edge.includes('s')) {
    bottom = within(bottom + dy, top + MIN.height, view.height - MARGIN)
  }
  return { left, top, width: right - left, height: bottom - top }
}

/** `b` as distances to the corner its middle is nearest to. */
export function anchor(b: Bounds, view: View): Anchored {
  const x = b.left + b.width / 2 <= view.width / 2 ? 'left' : 'right'
  const y = b.top + b.height / 2 <= view.height / 2 ? 'top' : 'bottom'
  return {
    x,
    y,
    dx: x === 'left' ? b.left : view.width - b.left - b.width,
    dy: y === 'top' ? b.top : view.height - b.top - b.height,
    width: b.width,
    height: b.height
  }
}

/** The rectangle of a kept place in this window. */
export function resolve(a: Anchored, view: View): Bounds {
  return clamp(
    {
      left: a.x === 'left' ? a.dx : view.width - a.width - a.dx,
      top: a.y === 'top' ? a.dy : view.height - a.height - a.dy,
      width: a.width,
      height: a.height
    },
    view
  )
}

/** A saved place, or null when there is none or it can't be read. */
export function parse(saved: string | null): Anchored | null {
  try {
    const a = JSON.parse(saved ?? 'null')
    const good =
      ['left', 'right'].includes(a?.x) &&
      ['top', 'bottom'].includes(a.y) &&
      [a.dx, a.dy, a.width, a.height].every(Number.isFinite)
    return good ? a : null
  } catch {
    return null
  }
}
