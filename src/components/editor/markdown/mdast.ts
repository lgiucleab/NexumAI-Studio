/**
 * Markdown to the formatted editor's document (Phase 4 §6.5.6), through the parser the
 * preview uses, so both agree on what a file says. What the editor has no node for (raw HTML,
 * footnotes, link references) is an `Unsupported` with its place, never dropped.
 * `mdast-out.ts` goes the other way.
 */
import type { JSONContent } from '@tiptap/core'
import type { Blockquote, List, Nodes, PhrasingContent, Root, RootContent, Table } from 'mdast'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkParse from 'remark-parse'
import { unified } from 'unified'

/** Something the editor can't hold; `line` is where it is. */
export class Unsupported extends Error {
  constructor(
    readonly why: 'html' | 'references' | 'other',
    readonly line: number
  ) {
    super(why)
  }
}

const reader = unified().use(remarkParse).use(remarkGfm).use(remarkMath)

/** Reads Markdown into its tree. */
export const parseTree = (text: string): Root => reader.parse(text)

const lineOf = (n: Nodes) => n.position?.start.line ?? 1

/** A mark on a piece of text. */
export type Mark = NonNullable<JSONContent['marks']>[number]

/** Inline nodes as marked text. `cell`: in a table, where `<br>` is the only way to break a line. */
function inlineIn(nodes: PhrasingContent[], marks: Mark[], cell: boolean): JSONContent[] {
  const wrap = (children: PhrasingContent[], mark: Mark) =>
    inlineIn(children, [...marks, mark], cell)
  const leaf = (node: JSONContent) => [marks.length > 0 ? { ...node, marks } : node]
  return nodes.flatMap((n): JSONContent[] => {
    switch (n.type) {
      case 'text':
        return n.value ? leaf({ type: 'text', text: n.value }) : []
      case 'inlineCode':
        return [{ type: 'text', text: n.value, marks: [...marks, { type: 'code' }] }]
      case 'strong':
        return wrap(n.children, { type: 'bold' })
      case 'emphasis':
        return wrap(n.children, { type: 'italic' })
      case 'delete':
        return wrap(n.children, { type: 'strike' })
      case 'link':
        return wrap(n.children, {
          type: 'link',
          attrs: { href: n.url, title: n.title ?? null }
        })
      case 'image':
        return leaf({
          type: 'image',
          attrs: { src: n.url, alt: n.alt || null, title: n.title ?? null }
        })
      case 'inlineMath':
        return leaf({ type: 'inlineMath', attrs: { latex: n.value } })
      case 'break':
        return [{ type: 'hardBreak' }]
      case 'html':
        if (cell && /^<br\s*\/?>$/i.test(n.value)) {
          return [{ type: 'hardBreak' }]
        }
        throw new Unsupported('html', lineOf(n))
      default:
        throw new Unsupported('references', lineOf(n))
    }
  })
}

/** GitHub's callouts, by the word in `[!…]`. */
export const CALLOUTS = ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'] as const
const CALLOUT = new RegExp(`^\\[!(${CALLOUTS.join('|')})\\](?:\\n|$)`)

/** A quote; a callout when it starts with `[!NOTE]` or its like. */
function quoteIn(n: Blockquote): JSONContent {
  const [first, ...rest] = n.children
  const text = first?.type === 'paragraph' ? first.children[0] : undefined
  const kind = text?.type === 'text' ? CALLOUT.exec(text.value) : null
  if (!kind || first?.type !== 'paragraph' || text?.type !== 'text') {
    return { type: 'blockquote', content: blocksIn(n.children) }
  }
  const value = text.value.slice(kind[0].length)
  const after = first.children.slice(value === '' && first.children[1]?.type === 'break' ? 2 : 1)
  const inside = [...(value ? [{ ...text, value }] : []), ...after]
  const body = blocksIn([...(inside.length > 0 ? [{ ...first, children: inside }] : []), ...rest])
  return {
    type: 'blockquote',
    attrs: { callout: kind[1] },
    content: body.length > 0 ? body : [{ type: 'paragraph' }]
  }
}

/** A list; one whose items all have a box is a to-do list. */
function listIn(n: List): JSONContent {
  const tasks = n.children.every((i) => typeof i.checked === 'boolean')
  if (!tasks && n.children.some((i) => typeof i.checked === 'boolean')) {
    throw new Unsupported('other', lineOf(n))
  }
  return {
    type: tasks ? 'taskList' : n.ordered ? 'orderedList' : 'bulletList',
    attrs: { spread: !!n.spread, ...(n.ordered && !tasks && { start: n.start ?? 1 }) },
    content: n.children.map((item) => {
      const inside = blocksIn(item.children)
      return {
        type: tasks ? 'taskItem' : 'listItem',
        attrs: { spread: !!item.spread, ...(tasks && { checked: !!item.checked }) },
        // An item starts with a line of text, if an empty one.
        content: inside[0]?.type === 'paragraph' ? inside : [{ type: 'paragraph' }, ...inside]
      }
    })
  }
}

/** A table; its first row is the heading. */
function tableIn(n: Table): JSONContent {
  const wide = n.children.find((row) => row.children.length > n.children[0]!.children.length)
  if (wide) {
    throw new Unsupported('other', lineOf(wide))
  }
  return {
    type: 'table',
    content: n.children.map((row, i) => ({
      type: 'tableRow',
      // A row may be shorter than the heading.
      content: n.children[0]!.children.map((_, col) => ({
        type: i === 0 ? 'tableHeader' : 'tableCell',
        attrs: { align: n.align?.[col] ?? null },
        content: [
          { type: 'paragraph', content: inlineIn(row.children[col]?.children ?? [], [], true) }
        ]
      }))
    }))
  }
}

const OPEN = /^<details( open)?>\s*<summary>([^<]*)<\/summary>\s*$/
const TEXT: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&amp;': '&' }

/** One block. */
function blockIn(n: RootContent): JSONContent {
  switch (n.type) {
    case 'paragraph':
      return { type: 'paragraph', content: inlineIn(n.children, [], false) }
    case 'heading':
      return {
        type: 'heading',
        attrs: { level: n.depth },
        content: inlineIn(n.children, [], false)
      }
    case 'blockquote':
      return quoteIn(n)
    case 'list':
      return listIn(n)
    case 'table':
      return tableIn(n)
    case 'thematicBreak':
      return { type: 'horizontalRule' }
    case 'code':
      return {
        type: 'codeBlock',
        attrs: { language: [n.lang, n.meta].filter(Boolean).join(' ') || null },
        ...(n.value && { content: [{ type: 'text', text: n.value }] })
      }
    case 'math':
      return { type: 'blockMath', attrs: { latex: n.value } }
    case 'html':
      throw new Unsupported('html', lineOf(n))
    default:
      throw new Unsupported('references', lineOf(n))
  }
}

/** Blocks as the editor's nodes, each with how many of the tree's it took: a toggle takes several. */
export function groupsIn(nodes: RootContent[]): { node: JSONContent; from: number; to: number }[] {
  const out: { node: JSONContent; from: number; to: number }[] = []
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!
    const open = n.type === 'html' ? OPEN.exec(n.value) : null
    if (!open) {
      out.push({ node: blockIn(n), from: i, to: i + 1 })
      continue
    }
    let depth = 1
    let end = i + 1
    for (; end < nodes.length; end++) {
      const at = nodes[end]!
      if (at.type === 'html') {
        depth += OPEN.test(at.value) ? 1 : /^<\/details>\s*$/.test(at.value) ? -1 : 0
        if (depth === 0) {
          break
        }
      }
    }
    if (end === nodes.length) {
      throw new Unsupported('html', lineOf(n))
    }
    const inside = blocksIn(nodes.slice(i + 1, end))
    const summary = open[2]!.replace(/&(lt|gt|amp);/g, (e) => TEXT[e]!)
    out.push({
      from: i,
      to: end + 1,
      node: {
        type: 'details',
        attrs: { opened: !!open[1] },
        content: [
          {
            type: 'detailsSummary',
            ...(summary && { content: [{ type: 'text', text: summary }] })
          },
          { type: 'detailsContent', content: inside.length > 0 ? inside : [{ type: 'paragraph' }] }
        ]
      }
    })
    i = end
  }
  return out
}

/** Blocks as the editor's nodes. */
export const blocksIn = (nodes: RootContent[]): JSONContent[] => groupsIn(nodes).map((g) => g.node)
