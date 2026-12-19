/**
 * Fitting a converted image within what the agents take: a long edge of 2000 px and 5 MiB of
 * base64, shrinking rather than refusing when an encoding comes out too big.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */

/** Agents downscale to about this edge anyway. */
export const MAX_LONG_EDGE = 2000
/** Anthropic refuses images over 5 MiB of base64. */
export const MAX_BYTES = Math.floor(((5 * 1024 * 1024) / 4) * 3)
/** The largest canvas an encoding starts from. */
const MAX_PIXELS = 32 * 1024 * 1024
const FIT_ATTEMPTS = 6
const FIT_MARGIN = 0.9

/** An image's size in pixels. */
export type Size = { width: number; height: number }

/** `size` scaled by `factor`, at least 1 px each way. */
const scaled = ({ width, height }: Size, factor: number): Size => ({
  width: Math.max(1, Math.floor(width * factor)),
  height: Math.max(1, Math.floor(height * factor))
})

/** `size` with its long edge at most `maxEdge`; a smaller image keeps its size. */
export function sizeWithinEdge({ width, height }: Size, maxEdge: number): Size {
  const longest = Math.max(width, height)
  if (longest <= maxEdge) {
    return { width, height }
  }
  const factor = maxEdge / longest
  return {
    width: Math.max(1, Math.round(width * factor)),
    height: Math.max(1, Math.round(height * factor))
  }
}

/** Encodes at `source`'s size, then smaller, until the result is at most `maxBytes`. */
export async function encodeWithinLimit<T>(
  source: Size,
  encode: (size: Size) => T | Promise<T>,
  byteLength: (encoded: T) => number,
  maxBytes: number
): Promise<T> {
  const { width, height } = source
  if (!Number.isFinite(width * height) || width <= 0 || height <= 0) {
    throw new Error('Image is empty or too large')
  }
  let size =
    width * height > MAX_PIXELS ? scaled(source, Math.sqrt(MAX_PIXELS / (width * height))) : source
  for (let attempt = 0; attempt < FIT_ATTEMPTS; attempt += 1) {
    const encoded = await encode(size)
    const bytes = byteLength(encoded)
    if (bytes <= maxBytes) {
      return encoded
    }
    const next = scaled(size, FIT_MARGIN * Math.min(1, Math.sqrt(maxBytes / bytes)))
    if (next.width === size.width && next.height === size.height) {
      break
    }
    size = next
  }
  throw new Error('Image is too large')
}
