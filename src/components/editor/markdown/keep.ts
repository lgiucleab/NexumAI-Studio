/**
 * Editing Markdown without touching what wasn't edited (Phase 4 §6.5.6). The file is cut into its
 * top-level blocks; one nobody edited is written back exactly as it was, and an edited one is
 * written anew. A file with something that would not mean the same once written anew is refused.
 */
import type { JSONContent } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Unsupported, blocksIn, groupsIn, parseTree } from './mdast'
import { blocksOut, signsOf, writeTree, type Signs } from './mdast-out'

/** Why a file can't be edited formatted, and the line it is at (1-based). */
export type Refusal = { why: 'html' | 'references' | 'endings' | 'other' | 'big'; line: number }

/** A file cut up for the editor. */
export type Kept = {
  /** The settings (YAML) a file may start with: kept as they are, shown apart. */
  front: string
  crlf: boolean
  /** Blank lines before the first block. */
  lead: string
  /** Each block's text, with the blank lines after it; one per node of `content`. */
  raws: string[]
  content: JSONContent[]
  signs: Signs
}

/** The most text the formatted editor takes, in characters (Orca's 600 KB). */
export const MAX_RICH = 600 * 1024

const FRONT = /^---\n(?:[\s\S]*?\n)?---[ \t]*(?:\n|$)\n*/

/** What a node says, to compare two: marks have no order, and blank lines in a list say nothing. */
const meaning = (node: JSONContent) =>
  JSON.stringify(node, (key, value: unknown) =>
    key === 'spread'
      ? undefined
      : key === 'marks'
        ? (value as JSONContent[]).map((m) => JSON.stringify(m)).sort()
        : value
  )

/** Cuts a file up for the editor, or says why it can't be edited there. */
export function readKept(text: string): Kept | Refusal {
  if (text.length > MAX_RICH) {
    return { why: 'big', line: 1 }
  }
  const crlf = text.includes('\r\n')
  const plain = crlf ? text.replaceAll('\r\n', '\n') : text
  if (plain.includes('\r') || (crlf && plain.replaceAll('\n', '\r\n') !== text)) {
    return { why: 'endings', line: 1 }
  }
  const front = FRONT.exec(plain)?.[0] ?? ''
  const body = plain.slice(front.length)
  const before = front.split('\n').length - 1
  const nodes = parseTree(body).children
  const at = (i: number) => nodes[i]?.position?.start.offset ?? body.length
  try {
    const groups = groupsIn(nodes)
    const signs = signsOf(body)
    const content = groups.map((g) => g.node)
    const again = blocksIn(parseTree(writeTree(blocksOut(content), signs)).children)
    const wrong = groups.find((g, i) => !again[i] || meaning(g.node) !== meaning(again[i]))
    if (wrong) {
      return { why: 'other', line: before + (nodes[wrong.from]?.position?.start.line ?? 1) }
    }
    const raws = groups.map((g) => body.slice(at(g.from), at(g.to)))
    return { front, crlf, lead: body.slice(0, at(0)), raws, content, signs }
  } catch (e) {
    if (e instanceof Unsupported) {
      return { why: e.why, line: before + e.line }
    }
    throw e
  }
}

/** A document's nodes, with a line to type in when there are none. */
export const roomy = (content: JSONContent[]): JSONContent[] =>
  content.length > 0 ? content : [{ type: 'paragraph' }]

/** Blocks that are written together: lists in a row, which would else become one list. */
function runs(doc: ProseMirrorNode): ProseMirrorNode[][] {
  const out: ProseMirrorNode[][] = []
  const isList = (n?: ProseMirrorNode) => !!n?.type.name.endsWith('List')
  doc.forEach((node) => {
    const last = out.at(-1)
    if (last && isList(node) && isList(last.at(-1))) {
      last.push(node)
    } else {
      out.push([node])
    }
  })
  return out
}

/** Writes the edited document back into its file. */
export class Keeper {
  /** The nodes the file's blocks became, with which block each is. */
  private readonly blocks = new Map<ProseMirrorNode, number>()
  private readonly end: string

  /** `doc` is the editor's document right after `kept.content` was put in it. */
  constructor(
    private readonly kept: Kept,
    doc: ProseMirrorNode
  ) {
    kept.raws.forEach((_, i) => this.blocks.set(doc.child(i), i))
    const last = kept.raws.at(-1)
    // How the file ends stays, whatever its last block becomes.
    this.end = last === undefined ? '\n' : (/\s*$/.exec(last)?.[0] ?? '')
  }

  /** The file's text for a document. */
  write(doc: ProseMirrorNode): string {
    const { front, crlf, lead, raws, signs } = this.kept
    const parts: { text: string; first?: number; last?: number }[] = []
    for (const run of runs(doc)) {
      const blocks = run.map((node) => this.blocks.get(node) ?? this.undone(node))
      if (blocks.every((b, i) => b !== undefined && b === blocks[0]! + i)) {
        const text = blocks.map((b) => raws[b!]).join('')
        parts.push({ text, first: blocks[0], last: blocks.at(-1) })
      } else {
        const text = writeTree(blocksOut(run.map((n) => n.toJSON() as JSONContent)), signs)
        if (text) {
          parts.push({ text })
        }
      }
    }
    let out = front + lead
    parts.forEach(({ text, last }, i) => {
      const next = parts[i + 1]
      if (!next) {
        out += text.trimEnd() + this.end
      } else if (last !== undefined && (next.first === last + 1 || /\n[ \t]*\n\s*$/.test(text))) {
        // Still beside each other, or already apart by a blank line: what was there stays.
        out += text
      } else {
        out += `${text.trimEnd()}\n\n`
      }
    })
    return crlf ? out.replaceAll('\n', '\r\n') : out
  }

  /** The block of a node that was changed and changed back: a new node, equal to the first one. */
  private undone(node: ProseMirrorNode): number | undefined {
    for (const [was, block] of this.blocks) {
      if (was.eq(node)) {
        return block
      }
    }
    return undefined
  }
}
