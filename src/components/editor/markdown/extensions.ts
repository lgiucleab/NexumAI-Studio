/**
 * The Tiptap extensions of the Markdown view (spec step 2.10): Orca's set, on Tiptap's own
 * extensions: StarterKit (headings, lists, quotes, code, links), task lists, GFM tables, KaTeX
 * math, details/summary and images. `mdast.ts` reads Markdown into them and writes it back.
 * Images load through `loadImage` (the backend), never from the network.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { Extension, type AnyExtension, type Editor } from '@tiptap/core'
import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details'
import Code from '@tiptap/extension-code'
import Image from '@tiptap/extension-image'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { BlockMath, InlineMath } from '@tiptap/extension-mathematics'
import Paragraph from '@tiptap/extension-paragraph'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import { isInTable, selectedRect } from '@tiptap/pm/tables'
import StarterKit from '@tiptap/starter-kit'
import i18n from '../../../i18n'
import { RichMarkdownCodeBlockLowlight } from './code-block'

/** Gives an image's displayable URL (a blob: URL), or null to show its alt text. */
export type ImageLoader = (src: string) => Promise<string | null>

/** KaTeX as Orca sets it: a bad formula shows as its source in red instead of throwing. */
const KATEX = { throwOnError: false, strict: false } as const

/** Enter in a table: the cell below, in a new row after the last one. False outside a table. */
function cellBelow(editor: Editor): boolean {
  if (!isInTable(editor.state)) {
    return false
  }
  const { bottom, map } = selectedRect(editor.state)
  if (bottom === map.height) {
    editor.commands.addRowAfter()
  }
  const rect = selectedRect(editor.state)
  const cell = rect.map.map[bottom * rect.map.width + rect.left]!
  return editor.commands.setTextSelection(rect.tableStart + cell + 2)
}

/** What Markdown says that Tiptap's nodes have no place for: a list's blank lines, a callout's kind. */
const Kept = Extension.create({
  name: 'kept',
  addGlobalAttributes() {
    return [
      {
        types: ['bulletList', 'orderedList', 'taskList', 'listItem', 'taskItem'],
        attributes: { spread: { default: false, rendered: false } }
      },
      { types: ['details'], attributes: { opened: { default: false, rendered: false } } },
      {
        types: ['blockquote'],
        attributes: {
          callout: {
            default: null,
            parseHTML: (el) => el.getAttribute('data-callout'),
            renderHTML: ({ callout }) => (callout ? { 'data-callout': callout as string } : {})
          }
        }
      }
    ]
  }
})

/** Orca's extension set for a Markdown document. */
export function markdownExtensions({ loadImage }: { loadImage: ImageLoader }): AnyExtension[] {
  return [
    StarterKit.configure({
      // Links open in the user's browser from the view's click handler, never in this webview.
      link: { openOnClick: false, autolink: false },
      codeBlock: false,
      code: false,
      paragraph: false,
      // Markdown has no underline.
      underline: false
    }),
    // Markdown has bold code and linked code; Tiptap's own takes no other mark.
    Code.extend({ excludes: '' }),
    // A paragraph's own line ends stay line ends when something in it is typed.
    Paragraph.extend({ whitespace: 'pre' }),
    Kept,
    RichMarkdownCodeBlockLowlight,
    TaskList,
    TaskItem.configure({ nested: true }),
    Table.extend({
      addKeyboardShortcuts() {
        return { ...this.parent?.(), Enter: () => cellBelow(this.editor) }
      }
    }),
    TableRow,
    // A cell of a Markdown table holds one line of text.
    TableHeader.extend({ content: 'paragraph' }),
    TableCell.extend({ content: 'paragraph' }),
    InlineMath.configure({ katexOptions: KATEX }),
    BlockMath.configure({ katexOptions: { ...KATEX, displayMode: true } }),
    // Opening one to read it isn't an edit: `opened` keeps what the file says.
    Details.configure({
      persist: false,
      HTMLAttributes: { class: 'markdown-details' },
      renderToggleButton: ({ element, isOpen }) => {
        element.setAttribute('aria-label', i18n.t(isOpen ? 'rich.collapse' : 'rich.expand'))
      }
    }),
    DetailsSummary,
    DetailsContent,
    Image.extend({
      /**
       * Without `src`: Tiptap draws the first frame from here before the node view below takes
       * over, and a `src` there would make the webview fetch the image itself (remote ones too).
       */
      renderHTML({ HTMLAttributes }) {
        const { src: _src, ...rest } = HTMLAttributes
        return ['img', rest]
      },
      /** The alt text until `loadImage` gives the bytes; then the image. Remote images stay text. */
      addNodeView() {
        return ({ node }) => {
          const dom = document.createElement('span')
          dom.className = 'markdown-image'
          const alt = String(node.attrs.alt ?? '')
          dom.textContent = alt
          let url: string | null = null
          let live = true
          void loadImage(String(node.attrs.src ?? '')).then((loaded) => {
            url = loaded
            if (!live || !loaded) {
              return
            }
            const img = document.createElement('img')
            img.alt = alt
            if (node.attrs.title) {
              img.title = String(node.attrs.title)
            }
            img.src = loaded
            dom.replaceChildren(img)
          })
          return {
            dom,
            ignoreMutation: () => true,
            destroy: () => {
              live = false
              if (url?.startsWith('blob:')) {
                URL.revokeObjectURL(url)
              }
            }
          }
        }
      }
    }).configure({
      // Markdown puts images inside paragraphs (Orca's setting).
      inline: true,
      allowBase64: true
    })
  ]
}
