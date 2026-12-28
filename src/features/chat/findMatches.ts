/**
 * Find in chat (Phase 4 §6.2.7): searches the messages themselves, since a long chat has only the
 * rows near the viewport in the page, and marks the hits in the rows that are.
 */
import { quoteOf } from './reply'
import { RESTART_PROMPT } from './restartPrompt'
import type { Item } from './transcript'

/** One hit: the item it is in, and which hit of that item it is (from 0). */
export type Match = { key: string; nth: number }

/** Lower case, letter by letter, keeping every position (İ becomes two letters otherwise). */
export const fold = (text: string) =>
  text.toLowerCase().length === text.length
    ? text.toLowerCase()
    : Array.from(text, (c) => (c.toLowerCase().length === c.length ? c.toLowerCase() : c)).join('')

/** Where `query` (folded) is in `text`. */
export function positions(text: string, query: string): number[] {
  const found: number[] = []
  const folded = fold(text)
  for (let at = folded.indexOf(query); at !== -1; at = folded.indexOf(query, at + query.length)) {
    found.push(at)
  }
  return found
}

/** Every hit in the messages and answers, oldest first.
 * shortcut: an answer is searched as Markdown source, so a hit inside a link's address counts
 * without being marked; search its rendered text if that ever confuses. */
export function findMatches(items: readonly Item[], query: string): Match[] {
  if (!query.trim()) {
    return []
  }
  return items.flatMap((item) => {
    if ((item.kind !== 'user' && item.kind !== 'text') || item.text === RESTART_PROMPT) {
      return []
    }
    const quote = item.kind === 'user' ? quoteOf(item.text) : null
    const text = quote ? `${quote.excerpt}\n${quote.rest}` : item.text
    return positions(text, fold(query)).map((_, nth) => ({ key: item.key, nth }))
  })
}

/** The hits drawn in one row, in order. Buttons are not part of the message. */
export function rangesIn(row: Element, query: string): Range[] {
  // A hit can span formatting (`lim**iter**`) but not two paragraphs.
  const blocks = new Map<Element, Text[]>()
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    const parent = node.parentElement
    if (!parent || parent.closest('button, [aria-hidden="true"], style, script')) {
      continue
    }
    const block =
      parent.closest('p, li, pre, td, th, h1, h2, h3, h4, h5, h6, blockquote, div') ?? row
    blocks.set(block, [...(blocks.get(block) ?? []), node])
  }
  return [...blocks.values()].flatMap((nodes) => {
    const text = nodes.map((n) => n.data).join('')
    /** The node and offset of position `at`; `end`: a position between two nodes is the first's. */
    const place = (at: number, end: boolean): [Text, number] => {
      let left = at
      for (const node of nodes) {
        if (left < node.length || (end && left === node.length)) {
          return [node, left]
        }
        left -= node.length
      }
      const tail = nodes.at(-1) as Text
      return [tail, tail.length]
    }
    return positions(text, fold(query)).map((at) => {
      const range = document.createRange()
      range.setStart(...place(at, false))
      range.setEnd(...place(at + query.length, true))
      return range
    })
  })
}
