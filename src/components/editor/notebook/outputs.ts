/**
 * A running cell's outputs, built from what the kernel says, and how one is shown.
 * Follows Jupyter's rules as Orca does (https://github.com/stablyai/orca), MIT, Copyright (c)
 * 2026 Lovecast Inc.
 */
import { isRecord, textOf, type Output } from './notebook'

/** The outputs of a cell while it runs. */
export type Live = {
  outputs: Output[]
  /** `clear_output(wait=True)`: they go when the next one comes, so an animation doesn't blink. */
  clearNext: boolean
}

/** Applies lone `\r`s as a terminal would (progress bars); one at the end waits for what follows. */
export const collapse = (text: string) =>
  text.replace(/\r+\n/g, '\n').replace(/^[^\n]*\r(?=[^\n])/gm, '')

/** The id a display can be updated by. */
const displayId = (v: Output) => (isRecord(v.transient) ? v.transient.display_id : undefined)

/** The outputs after one more message of the kernel. */
export function applyOutput(live: Live, kind: string, content: Output): Live {
  if (kind === 'clear_output') {
    return content.wait ? { ...live, clearNext: true } : { outputs: [], clearNext: false }
  }
  const bundle = { data: content.data ?? {}, metadata: content.metadata ?? {} }
  if (kind === 'update_display_data') {
    const id = displayId(content)
    const outputs = live.outputs.map((o) =>
      id !== undefined && displayId(o) === id ? { ...o, ...bundle } : o
    )
    return { ...live, outputs }
  }
  const outputs = live.clearNext ? [] : live.outputs
  const last = outputs.at(-1)
  if (kind === 'stream' && last?.output_type === 'stream' && last.name === content.name) {
    const text = collapse(textOf(last.text) + textOf(content.text))
    return { outputs: [...outputs.slice(0, -1), { ...last, text }], clearNext: false }
  }
  const next: Output =
    kind === 'stream'
      ? { output_type: kind, name: content.name ?? 'stdout', text: collapse(textOf(content.text)) }
      : kind === 'error'
        ? {
            output_type: kind,
            ename: content.ename ?? '',
            evalue: content.evalue ?? '',
            traceback: content.traceback ?? []
          }
        : kind === 'execute_result'
          ? { output_type: kind, execution_count: content.execution_count ?? null, ...bundle }
          : // `transient` is only for updates while it runs; `stored` takes it out.
            { output_type: 'display_data', ...bundle, transient: content.transient }
  return { outputs: [...outputs, next], clearNext: false }
}

/** The outputs as the file keeps them. */
export const stored = (outputs: Output[]) =>
  outputs.map(({ transient: _live, ...output }) =>
    output.output_type === 'stream'
      ? { ...output, text: textOf(output.text).match(/[^\n]*\n|[^\n]+$/g) ?? [] }
      : output
  )

/** The best way to show an output. */
export type Shown =
  | { as: 'text'; text: string; error: boolean }
  | { as: 'image'; src: string }
  | { as: 'html' | 'markdown'; text: string }

/** The types a display is shown by, the richest first. */
const TYPES = [
  'text/html',
  'image/svg+xml',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'text/markdown',
  'application/json',
  'text/plain'
]

/** Every way an output can be shown, the best one first. */
export function waysToShow(output: Output): Shown[] {
  if (output.output_type === 'stream') {
    return [{ as: 'text', text: textOf(output.text), error: output.name === 'stderr' }]
  }
  if (output.output_type === 'error') {
    const lines = Array.isArray(output.traceback) ? output.traceback.map(String).join('\n') : ''
    const text = lines || `${String(output.ename)}: ${String(output.evalue)}`
    return [{ as: 'text', text, error: true }]
  }
  const data = isRecord(output.data) ? output.data : {}
  return TYPES.filter((type) => data[type] !== undefined).map((type): Shown => {
    const text = textOf(data[type])
    if (type === 'image/svg+xml') {
      return { as: 'image', src: `data:${type};charset=utf-8,${encodeURIComponent(text)}` }
    }
    if (type.startsWith('image/')) {
      return { as: 'image', src: `data:${type};base64,${text.replace(/\s/g, '')}` }
    }
    if (type === 'text/html' || type === 'text/markdown') {
      return { as: type === 'text/html' ? 'html' : 'markdown', text }
    }
    const plain = type === 'application/json' ? JSON.stringify(data[type], null, 2) : text
    return { as: 'text', text: plain, error: false }
  })
}

/** A piece of text in one style; `color` is one of the terminal's 16, or a CSS color. */
export type Piece = { text: string; color?: number | string; bold: boolean }

/** One of the 256 colors past the first 16. */
function color256(n: number): string {
  if (n >= 232) {
    const grey = 8 + (n - 232) * 10
    return `rgb(${grey} ${grey} ${grey})`
  }
  const level = (v: number) => (v ? 55 + v * 40 : 0)
  const c = n - 16
  return `rgb(${level(Math.floor(c / 36))} ${level(Math.floor(c / 6) % 6)} ${level(c % 6)})`
}

/** Splits text at its terminal color codes (tracebacks have them); other codes are dropped. */
export function pieces(text: string): Piece[] {
  const out: Piece[] = []
  let style: Omit<Piece, 'text'> = { bold: false }
  // oxlint-disable-next-line no-control-regex -- the escape character is what is looked for
  const parts = text.split(/\x1b\[([\d;:]*)([A-Za-z])/)
  for (let i = 0; i < parts.length; i += 3) {
    if (parts[i]) {
      out.push({ ...style, text: parts[i] })
    }
    if (parts[i + 2] !== 'm') {
      continue
    }
    const codes = parts[i + 1].split(/[;:]/).map(Number)
    for (let k = 0; k < codes.length; k++) {
      const c = codes[k]
      if (c === 0) {
        style = { bold: false }
      } else if (c === 1 || c === 22) {
        style = { ...style, bold: c === 1 }
      } else if (c === 39) {
        style = { ...style, color: undefined }
      } else if ((c >= 30 && c < 38) || (c >= 90 && c < 98)) {
        style = { ...style, color: c < 38 ? c - 30 : c - 82 }
      } else if (c === 38 || c === 48) {
        // 5;n is one of 256, 2;r;g;b any color; a background is read past, not shown.
        const rgb = codes[k + 1] === 2
        const n = codes[k + 2]
        const color = rgb ? `rgb(${codes.slice(k + 2, k + 5).join(' ')})` : n < 16 ? n : color256(n)
        style = c === 38 ? { ...style, color } : style
        k += rgb ? 4 : 2
      }
    }
  }
  return out
}
