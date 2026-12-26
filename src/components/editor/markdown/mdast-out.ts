/**
 * The formatted editor's document as Markdown (Phase 4 §6.5.6), in the signs its file already uses.
 */
import type { JSONContent } from '@tiptap/core'
import type {
  BlockContent,
  DefinitionContent,
  ListItem,
  Paragraph,
  PhrasingContent,
  RootContent
} from 'mdast'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkStringify, { type Options } from 'remark-stringify'
import { unified } from 'unified'
import type { Mark } from './mdast'

/** The signs a file uses where Markdown has several for one thing. */
export type Signs = Pick<Options, 'bullet' | 'emphasis' | 'strong' | 'rule'> & { padded: boolean }

/** The signs a text uses, so what is written anew looks like the rest of it. */
export function signsOf(text: string): Signs {
  const bullet = /^[ \t]*([-*+])[ \t]+\S/m.exec(text)?.[1] as Signs['bullet']
  return {
    bullet: bullet ?? '-',
    emphasis: /(^|\s)_[^_\s]/m.test(text) ? '_' : '*',
    strong: /(^|\s)__[^_\s]/m.test(text) ? '_' : '*',
    rule: (/^(\*|_)(?:[ \t]*\1){2,}[ \t]*$/m.exec(text)?.[1] as Signs['rule']) ?? '-',
    // A table without room between its columns stays that way.
    padded: /^\|.*\S[ ]{2,}\|/m.test(text)
  }
}

/** Writes nodes as Markdown, without a final newline. */
export function writeTree(children: RootContent[], { padded, ...signs }: Signs): string {
  return unified()
    .use(remarkGfm, { tablePipeAlign: padded })
    .use(remarkMath)
    .use(remarkStringify, { ...signs, fences: true, listItemIndent: 'one' })
    .stringify({ type: 'root', children })
    .replace(/\n+$/, '')
}

/** From the outside in: how marks nest where several cover the same text. */
const NEST = ['bold', 'italic', 'strike', 'link']

/** Marked text as nested inline nodes. */
function inlineOut(nodes: JSONContent[], cell: boolean, done: string[] = []): PhrasingContent[] {
  const out: PhrasingContent[] = []
  for (let i = 0; i < nodes.length;) {
    const n = nodes[i]!
    const same = (m: Mark, other: JSONContent | undefined) =>
      other?.marks?.some(
        (o) =>
          o.type === m.type &&
          o.attrs?.href === m.attrs?.href &&
          (o.attrs?.title ?? null) === (m.attrs?.title ?? null)
      )
    // The mark that goes on the longest is the outer one.
    let best: { mark: Mark; end: number } | null = null
    for (const type of NEST) {
      const mark = done.includes(type) ? undefined : n.marks?.find((m) => m.type === type)
      if (mark) {
        let end = i + 1
        while (end < nodes.length && same(mark, nodes[end])) {
          end++
        }
        if (!best || end > best.end) {
          best = { mark, end }
        }
      }
    }
    if (!best) {
      out.push(...leafOut(n, cell))
      i++
      continue
    }
    const { mark, end } = best
    const children = inlineOut(nodes.slice(i, end), cell, [...done, mark.type])
    i = end
    if (mark.type === 'link') {
      const { href, title } = mark.attrs ?? {}
      out.push({
        type: 'link',
        url: String(href ?? ''),
        title: (title as string | null) ?? null,
        children: children as never
      })
    } else {
      const type = { bold: 'strong', italic: 'emphasis', strike: 'delete' }[mark.type]!
      out.push({ type, children } as PhrasingContent)
    }
  }
  return out
}

/** One inline node without its nesting marks. */
function leafOut(n: JSONContent, cell: boolean): PhrasingContent[] {
  switch (n.type) {
    case 'text':
      return n.marks?.some((m) => m.type === 'code')
        ? [{ type: 'inlineCode', value: n.text ?? '' }]
        : [{ type: 'text', value: n.text ?? '' }]
    case 'image':
      return [
        {
          type: 'image',
          url: String(n.attrs?.src ?? ''),
          alt: (n.attrs?.alt as string) ?? '',
          title: (n.attrs?.title as string | null) ?? null
        }
      ]
    case 'inlineMath':
      return [{ type: 'inlineMath', value: String(n.attrs?.latex ?? '') } as PhrasingContent]
    case 'hardBreak':
      return [cell ? { type: 'html', value: '<br>' } : { type: 'break' }]
    default:
      return []
  }
}

const isEmpty = (n: JSONContent) => n.type === 'paragraph' && !n.content?.length

/** The editor's nodes as blocks. Empty paragraphs are only room to type in: they aren't written. */
export function blocksOut(nodes: JSONContent[]): RootContent[] {
  return nodes.filter((n) => !isEmpty(n)).flatMap(blockOut)
}

/** One of the editor's nodes as blocks (a toggle is several). */
function blockOut(n: JSONContent): RootContent[] {
  const content = n.content ?? []
  const inside = () => blocksOut(content) as (BlockContent | DefinitionContent)[]
  switch (n.type) {
    case 'paragraph':
      return [{ type: 'paragraph', children: inlineOut(content, false) }]
    case 'heading':
      return [{ type: 'heading', depth: n.attrs!.level, children: inlineOut(content, false) }]
    case 'blockquote':
      return [{ type: 'blockquote', children: calloutOut(n.attrs?.callout, inside()) }]
    case 'bulletList':
    case 'orderedList':
    case 'taskList': {
      const ordered = n.type === 'orderedList'
      return [
        {
          type: 'list',
          ordered,
          start: ordered ? ((n.attrs?.start as number) ?? 1) : null,
          spread: !!n.attrs?.spread,
          children: content.map((item): ListItem => ({
            type: 'listItem',
            spread: !!item.attrs?.spread,
            checked: n.type === 'taskList' ? !!item.attrs?.checked : null,
            children: blocksOut(item.content ?? []) as BlockContent[]
          }))
        }
      ]
    }
    case 'table':
      return [
        {
          type: 'table',
          align: (content[0]?.content ?? []).map((c) => c.attrs?.align ?? null),
          children: content.map((row) => ({
            type: 'tableRow',
            children: (row.content ?? []).map((c) => ({
              type: 'tableCell',
              children: inlineOut(c.content?.[0]?.content ?? [], true)
            }))
          }))
        }
      ]
    case 'horizontalRule':
      return [{ type: 'thematicBreak' }]
    case 'codeBlock': {
      const [lang, ...meta] = String(n.attrs?.language ?? '').split(' ')
      const value = content.map((c) => c.text ?? '').join('')
      return [{ type: 'code', lang: lang || null, meta: meta.join(' ') || null, value }]
    }
    case 'blockMath':
      return [{ type: 'math', value: String(n.attrs?.latex ?? '') } as RootContent]
    case 'details': {
      const summary = (content[0]?.content ?? []).map((c) => c.text ?? '').join('')
      const safe = summary.replace(
        /[<>&]/g,
        (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]!
      )
      const open = n.attrs?.opened ? ' open' : ''
      return [
        { type: 'html', value: `<details${open}>\n<summary>${safe}</summary>` },
        ...blocksOut(content[1]?.content ?? []),
        { type: 'html', value: '</details>' }
      ]
    }
    default:
      return []
  }
}

/** A quote's blocks with the callout's word before them; as HTML, so its brackets aren't escaped. */
function calloutOut(kind: unknown, blocks: (BlockContent | DefinitionContent)[]) {
  if (typeof kind !== 'string') {
    return blocks
  }
  const word: PhrasingContent = { type: 'html', value: `[!${kind}]` }
  const [first, ...rest] = blocks
  const joined: Paragraph =
    first?.type === 'paragraph'
      ? { type: 'paragraph', children: [word, { type: 'text', value: '\n' }, ...first.children] }
      : { type: 'paragraph', children: [word] }
  return [joined, ...(first?.type === 'paragraph' ? rest : blocks)]
}
