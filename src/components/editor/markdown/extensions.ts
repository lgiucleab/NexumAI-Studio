/**
 * The Tiptap extensions of the Markdown view (spec step 2.10): Orca's set, on Tiptap's own
 * extensions: StarterKit (headings, lists, quotes, code, links), task lists, GFM tables, KaTeX
 * math, details/summary and images, read from and written back to Markdown with @tiptap/markdown.
 * Images load through `loadImage` (the backend), never from the network.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { AnyExtension } from '@tiptap/core'
import CodeBlock from '@tiptap/extension-code-block'
import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details'
import Image from '@tiptap/extension-image'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { BlockMath, InlineMath } from '@tiptap/extension-mathematics'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import { Markdown } from '@tiptap/markdown'
import StarterKit from '@tiptap/starter-kit'

/** Gives an image's displayable URL (a blob: URL), or null to show its alt text. */
export type ImageLoader = (src: string) => Promise<string | null>

/** KaTeX as Orca sets it: a bad formula shows as its source in red instead of throwing. */
const KATEX = { throwOnError: false, strict: false } as const

/** Orca's extension set for a read-only Markdown document. */
export function markdownExtensions({ loadImage }: { loadImage: ImageLoader }): AnyExtension[] {
  return [
    StarterKit.configure({
      // Links open in the user's browser from the view's click handler, never in this webview.
      link: { openOnClick: false, autolink: false },
      codeBlock: false
    }),
    CodeBlock.extend({
      /** A <pre><code> coloured by Monaco once its tokenizer has loaded; plain text until then. */
      addNodeView() {
        return ({ node }) => {
          const pre = document.createElement('pre')
          const code = document.createElement('code')
          code.textContent = node.textContent
          pre.append(code)
          const lang = String(node.attrs.language ?? '')
          if (lang) {
            pre.dataset.language = lang
            void import('../../../lib/editor/monaco')
              .then(({ colorizeCode }) => colorizeCode(node.textContent, lang))
              .then((html) => {
                // Monaco escapes the text; the HTML is only its spans.
                if (html) {
                  code.innerHTML = html
                }
              })
              .catch(() => {})
          }
          // Read-only: the colouring is the only change, and ProseMirror must leave it alone.
          return { dom: pre, ignoreMutation: () => true }
        }
      }
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Table,
    TableRow,
    TableHeader,
    TableCell,
    InlineMath.configure({ katexOptions: KATEX }),
    BlockMath.configure({ katexOptions: { ...KATEX, displayMode: true } }),
    Details.configure({ persist: true, HTMLAttributes: { class: 'markdown-details' } }),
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
    }),
    Markdown.configure({ markedOptions: { gfm: true } })
  ]
}
