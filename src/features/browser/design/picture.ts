/**
 * Pictures of a page: the part around an element, and what the user draws over the whole of it.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { DesignRect } from '../../../lib/api'

/** Room kept around the elements, in the page's points. */
const MARGIN = 24
/** The longest side of a cropped picture. */
const LONGEST = 1600
/** The largest file made; the CLIs take 5 MB. */
const MAX_BYTES = 4 * 1024 * 1024

/** A point, in fractions of the picture's size. */
export type Point = { x: number; y: number }
/** The drawing tools. */
export const TOOLS = ['pen', 'arrow', 'box', 'text'] as const
export type Tool = (typeof TOOLS)[number]
/** One thing drawn: a pen's points, an arrow's or box's two ends, or a text at its first point. */
export type Shape = { tool: Tool; points: Point[]; text?: string }

/** The part of a picture of a `view` that shows `rects`, in the picture's pixels; none when out of view. */
export function cropOf(
  rects: DesignRect[],
  view: { width: number; height: number },
  picture: { width: number; height: number }
) {
  const left = Math.max(0, Math.min(...rects.map((r) => r.x)) - MARGIN)
  const top = Math.max(0, Math.min(...rects.map((r) => r.y)) - MARGIN)
  const right = Math.min(view.width, Math.max(...rects.map((r) => r.x + r.width)) + MARGIN)
  const bottom = Math.min(view.height, Math.max(...rects.map((r) => r.y + r.height)) + MARGIN)
  if (!(right - left > MARGIN && bottom - top > MARGIN)) {
    return null
  }
  const by = picture.width / view.width
  return {
    x: Math.round(left * by),
    y: Math.round(top * by),
    width: Math.round((right - left) * by),
    height: Math.round((bottom - top) * by)
  }
}

/** A canvas of a size, and what draws on it. */
function canvasOf(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  const c = canvas.getContext('2d')
  if (!c) {
    throw new Error('No canvas')
  }
  return { canvas, c }
}

/** The canvas as a file: a PNG, or a JPEG when that would be too large. */
async function fileOf(canvas: HTMLCanvasElement, name: string): Promise<File> {
  const blob = (type: string) => new Promise<Blob | null>((ok) => canvas.toBlob(ok, type, 0.9))
  const png = await blob('image/png')
  const small = png && png.size <= MAX_BYTES
  const made = small ? png : await blob('image/jpeg')
  if (!made) {
    throw new Error('The picture could not be written')
  }
  return new File([made], `${name}.${small ? 'png' : 'jpg'}`, { type: made.type })
}

/** The part of `png`, a picture of `view`, around `rects`; none when they are out of view. */
export async function cropped(
  png: ArrayBuffer,
  rects: DesignRect[],
  view: { width: number; height: number },
  name: string
): Promise<File | null> {
  const image = await createImageBitmap(new Blob([png], { type: 'image/png' }))
  const part = cropOf(rects, view, image)
  if (!part) {
    return null
  }
  const by = Math.min(1, LONGEST / Math.max(part.width, part.height))
  const { canvas, c } = canvasOf(part.width * by, part.height * by)
  c.drawImage(image, part.x, part.y, part.width, part.height, 0, 0, canvas.width, canvas.height)
  return fileOf(canvas, name)
}

/** Draws `shapes` over a picture of the size of `c`'s canvas. */
export function paint(c: CanvasRenderingContext2D, shapes: Shape[]) {
  const { width, height } = c.canvas
  // Readable once a CLI scales a large picture down.
  const line = Math.max(3, Math.min(width, height) * 0.005)
  c.lineCap = c.lineJoin = 'round'
  c.font = `600 ${line * 6}px system-ui, sans-serif`
  c.textBaseline = 'top'
  for (const { tool, points, text } of shapes) {
    const at = points.map((p) => [p.x * width, p.y * height] as const)
    const [x0, y0] = at[0]
    const [x1, y1] = at.at(-1)!
    c.beginPath()
    if (tool === 'pen') {
      at.forEach(([x, y]) => c.lineTo(x, y))
    } else if (tool === 'box') {
      c.rect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0))
    } else if (tool === 'arrow') {
      const angle = Math.atan2(y1 - y0, x1 - x0)
      const head = (side: number) =>
        [x1 - line * 6 * Math.cos(angle + side), y1 - line * 6 * Math.sin(angle + side)] as const
      c.moveTo(x0, y0)
      c.lineTo(x1, y1)
      c.moveTo(...head(0.5))
      c.lineTo(x1, y1)
      c.lineTo(...head(-0.5))
    }
    // A white edge keeps the red visible on any page.
    for (const [colour, wide] of [
      ['#fff', 2],
      ['#e5322d', 1]
    ] as const) {
      c.strokeStyle = colour
      c.lineWidth = line * wide
      if (tool === 'text') {
        if (wide === 2) {
          c.strokeText(text ?? '', x0, y0)
        } else {
          c.fillStyle = colour
          c.fillText(text ?? '', x0, y0)
        }
      } else {
        c.stroke()
      }
    }
  }
}

/** The picture `png` with `shapes` drawn over it. */
export async function drawn(png: Blob, shapes: Shape[], name: string): Promise<File> {
  const image = await createImageBitmap(png)
  const { canvas, c } = canvasOf(image.width, image.height)
  c.drawImage(image, 0, 0)
  paint(c, shapes)
  return fileOf(canvas, name)
}
