/** What the formatted editor's "/" menu puts in, and pictures and links to project files. */
import type { Editor, JSONContent } from '@tiptap/core'
import type { Node as ProseMirrorNode, Schema } from '@tiptap/pm/model'
import { Slice } from '@tiptap/pm/model'
import * as api from '../../../lib/api'
import type { GitTarget } from '../../../lib/api'
import { CALLOUTS, blocksIn, parseTree } from './mdast'

/** An entry of the "/" menu: its text's key under `rich.`, and what it does. */
export type Insert = { key: string; run: (editor: Editor) => void }

/** Puts a block where the caret's empty line is, with the caret in it. */
const block = (content: JSONContent) => (e: Editor) => {
  // The line itself is replaced: an empty one would stay above.
  const { $from } = e.state.selection
  const at = $from.before()
  e.chain()
    .focus()
    .insertContentAt({ from: at, to: $from.after() }, content)
    .setTextSelection(at + 1)
    .run()
}

/** An empty line. */
const LINE: JSONContent = { type: 'paragraph' }

/** The menu, in order; `pickPicture` opens the file chooser. */
export const inserts = (pickPicture: () => void): Insert[] => [
  ...([1, 2, 3] as const).map((level) => ({
    key: `heading${level}`,
    run: (e: Editor) => void e.chain().focus().setHeading({ level }).run()
  })),
  { key: 'bullets', run: (e) => e.chain().focus().toggleBulletList().run() },
  { key: 'numbers', run: (e) => e.chain().focus().toggleOrderedList().run() },
  { key: 'todo', run: (e) => e.chain().focus().toggleTaskList().run() },
  { key: 'table', run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3 }).run() },
  { key: 'codeBlock', run: (e) => e.chain().focus().setCodeBlock().run() },
  { key: 'quote', run: (e) => e.chain().focus().setBlockquote().run() },
  ...CALLOUTS.map((callout) => ({
    key: `callout.${callout.toLowerCase()}`,
    run: block({ type: 'blockquote', attrs: { callout }, content: [LINE] })
  })),
  {
    key: 'mermaid',
    run: block({
      type: 'codeBlock',
      attrs: { language: 'mermaid' },
      content: [{ type: 'text', text: 'flowchart LR\n  A --> B' }]
    })
  },
  {
    key: 'toggle',
    run: block({
      type: 'details',
      content: [{ type: 'detailsSummary' }, { type: 'detailsContent', content: [LINE] }]
    })
  },
  { key: 'divider', run: (e) => e.chain().focus().setHorizontalRule().run() },
  { key: 'picture', run: pickPicture }
]

/** The path of project file `to` as the Markdown file at `from` links to it. */
export function relativePath(from: string, to: string): string {
  const here = from.split('/').slice(0, -1)
  const there = to.split('/')
  let same = 0
  while (same < here.length && same < there.length - 1 && here[same] === there[same]) {
    same++
  }
  const path = [...here.slice(same).map(() => '..'), ...there.slice(same)].join('/')
  // What a link would read as its query or its place in the page.
  return encodeURI(path).replaceAll('?', '%3F').replaceAll('#', '%23')
}

/** Copies pictures beside the Markdown file and shows them where the caret is. */
export async function addPictures(editor: Editor, target: GitTarget, path: string, files: File[]) {
  const folder = path.slice(0, Math.max(path.lastIndexOf('/'), 0))
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer())
    // A pasted picture has a name of its own only by luck.
    const made = await api.filesImport(target, folder, file.name || 'image.png', bytes)
    editor
      .chain()
      .focus()
      .insertContent({ type: 'image', attrs: { src: relativePath(path, made) } })
      .run()
  }
}

/** Pasted Markdown as the editor's nodes; null when it says something the editor can't hold. */
export function pastedMarkdown(schema: Schema, text: string): Slice | null {
  try {
    const content = blocksIn(parseTree(text).children)
    const doc: ProseMirrorNode = schema.nodeFromJSON({ type: 'doc', content })
    doc.check()
    return Slice.maxOpen(doc.content)
  } catch {
    return null
  }
}
