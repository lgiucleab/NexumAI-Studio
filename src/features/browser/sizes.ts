/** The screens a page can be tried on: how large each is, and where the page then goes. */
import type { BrowserDevice, BrowserRect } from '../../lib/api'

/** A screen size in CSS pixels; `device` also makes the page introduce itself as that device. */
export type ScreenSize = {
  id: 'iphone' | 'pixel' | 'ipad' | 'laptop' | 'custom'
  width: number
  height: number
  device?: BrowserDevice
}

/** The sizes the page menu offers. */
export const SIZES: readonly ScreenSize[] = [
  { id: 'iphone', width: 390, height: 844, device: 'iphone' },
  { id: 'pixel', width: 412, height: 915, device: 'pixel' },
  { id: 'ipad', width: 820, height: 1180, device: 'ipad' },
  { id: 'laptop', width: 1440, height: 900 }
]

/** The devices' names, the same in every language. */
export const DEVICE_NAMES: Record<BrowserDevice, string> = {
  iphone: 'iPhone',
  pixel: 'Pixel',
  ipad: 'iPad'
}

/** A typed size, or null when a side isn't a whole number from 100 to 4000. */
export function screenSize(width: string, height: string): ScreenSize | null {
  const [w, h] = [Number(width), Number(height)]
  const fine = [w, h].every((n) => Number.isInteger(n) && n >= 100 && n <= 4000)
  return fine ? { id: 'custom', width: w, height: h } : null
}

/**
 * Where a page of `size` goes inside `area`: at the top, in the middle, and drawn `fit` times its
 * size when the area is smaller, so it still measures what was asked for.
 */
export function placed(
  area: BrowserRect,
  size: ScreenSize | undefined
): { rect: BrowserRect; fit: number } {
  // An area with no size yet (still being laid out) would shrink the page to nothing.
  if (!size || area.width <= 0 || area.height <= 0) {
    return { rect: area, fit: 1 }
  }
  const fit = Math.min(1, area.width / size.width, area.height / size.height)
  const [width, height] = [size.width * fit, size.height * fit]
  return { rect: { x: area.x + (area.width - width) / 2, y: area.y, width, height }, fit }
}
