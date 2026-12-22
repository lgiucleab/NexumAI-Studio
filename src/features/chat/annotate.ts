/**
 * Numbered notes on a picture (Phase 4 §6.2.9): draws the pins and boxes into the picture's pixels,
 * and writes the notes as text for the agent.
 */

/** One mark, in fractions of the picture's size. A pin has no size. */
export type Mark = { id: number; x: number; y: number; w: number; h: number; note: string }

/** The largest picture the CLIs take (as in Attachments.tsx). */
const MAX_BYTES = 5 * 1024 * 1024

/** The message text for the marks: what they are on, then one numbered line each. */
export function notesText(on: string, marks: Mark[]): string {
  const lines = marks.map((m, i) => `${i + 1}. ${m.note.trim() || `See mark ${i + 1}`}`)
  return [`Notes on ${on}:`, ...lines].join('\n')
}

/** A box between two corners, whichever way it was dragged, kept inside the picture. */
export function boxOf(ax: number, ay: number, bx: number, by: number) {
  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  const [x0, x1] = [clamp(ax), clamp(bx)].sort((a, b) => a - b)
  const [y0, y1] = [clamp(ay), clamp(by)].sort((a, b) => a - b)
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** The file name of a marked picture: `login.png` → `login-notes.png`. */
export const notesName = (name: string, ext: string) =>
  `${name.replace(/\.[^.]*$/, '') || 'image'}-notes.${ext}`

/** Draws one picture's pixels, then the marks over them. */
function draw(source: CanvasImageSource, width: number, height: number, marks: Mark[]) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const c = canvas.getContext('2d')
  if (!c) {
    throw new Error('No canvas')
  }
  c.drawImage(source, 0, 0, width, height)
  const css = getComputedStyle(document.documentElement)
  const colour = css.getPropertyValue('--accent').trim() || '#2dd8d3'
  const ink = css.getPropertyValue('--accent-foreground').trim() || '#0a0a0a'
  // Readable once the CLI scales a large picture down.
  const r = Math.max(11, Math.min(width, height) * 0.02)
  marks.forEach((m, i) => {
    const x = m.x * width
    const y = m.y * height
    // A dark edge keeps the marks visible on any picture.
    c.lineJoin = 'round'
    if (m.w > 0) {
      for (const [style, line] of [
        ['#000', r * 0.42],
        [colour, r * 0.22]
      ] as const) {
        c.strokeStyle = style
        c.lineWidth = line
        c.strokeRect(x, y, m.w * width, m.h * height)
      }
    }
    c.beginPath()
    c.arc(x, y, r, 0, Math.PI * 2)
    c.fillStyle = colour
    c.fill()
    c.strokeStyle = '#000'
    c.lineWidth = r * 0.12
    c.stroke()
    c.fillStyle = ink
    c.font = `700 ${r * 1.15}px sans-serif`
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText(String(i + 1), x, y)
  })
  return canvas
}

/** A canvas as a file of `type`, or null when the browser can't write it. */
const blobOf = (canvas: HTMLCanvasElement, type: string) =>
  new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.9))

/** The picture at `url` with its marks, as a PNG, or a JPEG when the PNG would be too big. */
export async function markedPicture(url: string, name: string, marks: Mark[]): Promise<File> {
  const img = new Image()
  img.src = url
  await img.decode()
  const canvas = draw(img, img.naturalWidth, img.naturalHeight, marks)
  const png = await blobOf(canvas, 'image/png')
  const small = png && png.size <= MAX_BYTES
  const blob = small ? png : await blobOf(canvas, 'image/jpeg')
  if (!blob) {
    throw new Error('The picture could not be written')
  }
  return new File([blob], notesName(name, small ? 'png' : 'jpg'), { type: blob.type })
}

/** The frame a video shows now, as an object URL. */
export async function frameOf(video: HTMLVideoElement): Promise<string> {
  const blob = await blobOf(draw(video, video.videoWidth, video.videoHeight, []), 'image/png')
  if (!blob) {
    throw new Error('The frame could not be read')
  }
  return URL.createObjectURL(blob)
}
