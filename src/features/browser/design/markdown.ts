/**
 * Design Mode's notes as text for an agent. What comes from the page is kept on one line, or
 * inside code marks the page can't close, so it reads as a quote and not as an instruction.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { DesignElement } from '../../../lib/api'

/** What the user wants from a note. */
export const INTENTS = ['change', 'question', 'bug'] as const
export type Intent = (typeof INTENTS)[number]

/** A note on one or more elements of a page. */
export type Note = {
  id: number
  /** The page it is on. */
  url: string
  comment: string
  intent: Intent
  elements: DesignElement[]
  /** The part of the page around the elements. */
  picture: File | null
}

/** `text` on one line (`\s` has every kind of line break). */
const inline = (text: string) => text.replace(/\s+/g, ' ').trim()

/** The longest run of backticks in `text`. */
const ticks = (text: string) =>
  (text.match(/`+/g) ?? []).reduce((most, run) => Math.max(most, run.length), 0)

/** `text` as inline code. */
function code(text: string): string {
  const line = inline(text)
  const mark = '`'.repeat(ticks(line) + 1)
  const pad = line.startsWith('`') || line.endsWith('`') ? ' ' : ''
  return `${mark}${pad}${line}${pad}${mark}`
}

/** The page's path, as a heading. */
const pathOf = (url: string) => (URL.canParse(url) ? new URL(url).pathname : url)

/** What an element is, in a few words. */
export function labelOf(el: DesignElement): string {
  const text = inline(el.name || el.text).slice(0, 60)
  return `${inline(el.tag)}${text && ` "${text}"`}`
}

/** An element's lines: how to find it, and with `details` how it looks. */
function linesOf(el: DesignElement, details: boolean): string[] {
  const lines = [`**Selector:** ${code(el.selector)}`]
  if (el.source) {
    lines.push(`**Source:** ${code(el.source)}`)
  }
  if (el.text) {
    lines.push(`**Text:** "${inline(el.text)}"`)
  }
  if (details) {
    const { x, y, width, height } = el.rect
    lines.push(`**Bounds:** x=${x}, y=${y}, ${width}x${height}`)
    if (el.nearby.length > 0) {
      lines.push('**Next to it:**', ...el.nearby.map((n) => `- ${code(n)}`))
    }
    if (el.styles.length > 0) {
      lines.push('**Computed styles:**')
      lines.push(...el.styles.map(([name, value]) => `- ${code(`${name}: ${value}`)}`))
    }
    if (el.html) {
      const fence = '`'.repeat(Math.max(3, ticks(el.html) + 1))
      lines.push('**HTML:**', `${fence}html`, el.html, fence)
    }
  }
  return lines
}

/** An element with the components around it. */
const titleOf = (el: DesignElement) =>
  `${el.components ? `${code(el.components)} ` : ''}${labelOf(el)}`

/** One element's context, for Grab. */
export const elementMarkdown = (url: string, el: DesignElement) =>
  [`**Page:** ${code(url)}`, `**Element:** ${titleOf(el)}`, ...linesOf(el, true)].join('\n')

/** All notes, under the page they are on; `details` adds styles and HTML. */
export function asMarkdown(notes: Note[], details: boolean): string {
  const lines: string[] = []
  for (const url of new Set(notes.map((n) => n.url))) {
    lines.push(`## Design feedback: ${inline(pathOf(url))}`, '', `**URL:** ${code(url)}`, '')
    notes.forEach((note, i) => {
      if (note.url !== url) {
        return
      }
      const [first, ...others] = note.elements
      const several = others.length > 0
      lines.push(
        `### ${i + 1}. ${several ? `${note.elements.length} elements` : titleOf(first)}`,
        `**Intent:** ${note.intent}`
      )
      note.elements.forEach((el, n) => {
        if (several) {
          lines.push('', `**Element ${n + 1}:** ${titleOf(el)}`)
        }
        lines.push(...linesOf(el, details))
      })
      if (several) {
        lines.push('')
      }
      if (note.picture) {
        lines.push(`**Picture:** ${code(note.picture.name)}`)
      }
      lines.push(`**Feedback:** ${note.comment.trim()}`, '')
    })
  }
  return lines.join('\n').trimEnd()
}
