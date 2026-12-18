/**
 * A Markdown file shown formatted and read-only (spec step 2.10), in Tiptap with Orca's extension
 * set and typography. Images load from the project through the backend; links open in the user's
 * browser. This module carries Tiptap and KaTeX, so callers load it lazily.
 */
import { EditorContent, useEditor } from '@tiptap/react'
import 'katex/dist/katex.min.css'
import type { MouseEvent } from 'react'
import { useMemo } from 'react'
import { filesReadImage, openLink, type GitTarget } from '../../lib/api'
import { markdownExtensions } from './markdown/extensions'
import { imagePath, imageType } from './markdown/images'
import './markdown/markdown.css'

/** Props: the project, the file's path in it, and its text. */
type Props = { target: GitTarget; path: string; value: string }

/** The Markdown file, formatted. */
export default function MarkdownView({ target, path, value }: Props) {
  const extensions = useMemo(
    () =>
      markdownExtensions({
        loadImage: async (src) => {
          if (src.startsWith('data:image/')) {
            return src
          }
          const rel = imagePath(path, src)
          if (!rel) {
            return null
          }
          try {
            const bytes = await filesReadImage(target, rel)
            return URL.createObjectURL(new Blob([bytes], { type: imageType(rel) }))
          } catch {
            return null
          }
        }
      }),
    // `target` is the same project as long as the path's tab is open.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [path]
  )
  const editor = useEditor(
    {
      editable: false,
      extensions,
      content: value,
      contentType: 'markdown',
      editorProps: { attributes: { class: 'rich-markdown-editor' } }
    },
    [extensions, value]
  )

  /** Web and mail links open outside the app; nothing else in the document navigates. */
  function onClick(event: MouseEvent) {
    const link = (event.target as HTMLElement).closest('a')
    if (!link) {
      return
    }
    event.preventDefault()
    const href = link.getAttribute('href') ?? ''
    if (/^(https?|mailto):/i.test(href)) {
      void openLink(href)
    }
  }

  return (
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- the links inside are the focusable elements; this only routes their clicks
    <div className="markdown-view" onClick={onClick}>
      <EditorContent editor={editor} />
    </div>
  )
}
