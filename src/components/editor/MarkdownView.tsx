/**
 * A Markdown file shown formatted and read-only (spec step 2.10), in Tiptap with Orca's extension
 * set and typography. Images load from the project through the backend; links open in the user's
 * browser. This module carries Tiptap and KaTeX, so callers load it lazily.
 */
import { EditorContent, useEditor } from '@tiptap/react'
import 'katex/dist/katex.min.css'
import { useMemo } from 'react'
import type { GitTarget } from '../../lib/api'
import { markdownExtensions } from './markdown/extensions'
import { loadProjectImage } from './markdown/images'
import { onLinkClick } from './markdown/links'
import './markdown/markdown.css'

/** Props: the project, the file's path in it, and its text. */
type Props = { target: GitTarget; path: string; value: string }

/** The Markdown file, formatted. */
export default function MarkdownView({ target, path, value }: Props) {
  const extensions = useMemo(
    () => markdownExtensions({ loadImage: (src) => loadProjectImage(target, path, src) }),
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

  return (
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- the links inside are the focusable elements; this only routes their clicks
    <div className="markdown-view" onClick={onLinkClick}>
      <EditorContent editor={editor} />
    </div>
  )
}
