/**
 * A Markdown file edited as it looks (Phase 4 §6.5.6), in Tiptap with Orca's extension set and
 * typography. What isn't edited is saved byte for byte as it was (`markdown/keep.ts`); a file the
 * editor can't keep that way is refused, and stays in Source. Images load from the project through
 * the backend. This module carries Tiptap and KaTeX, so callers load it lazily.
 */
import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import type { Slice } from '@tiptap/pm/model'
import 'katex/dist/katex.min.css'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GitTarget } from '../../lib/api'
import type * as api from '../../lib/api'
import { modHeld } from '../../lib/platform'
import { toastError } from '../../lib/toast'
import { markdownExtensions } from './markdown/extensions'
import { loadProjectImage } from './markdown/images'
import { addPictures, pastedMarkdown } from './markdown/insert'
import { Keeper, readKept, roomy, type Refusal } from './markdown/keep'
import { onLinkClick } from './markdown/links'
import { RichMenu } from './markdown/RichMenu'
import { RichToolbar } from './markdown/RichToolbar'
import './markdown/markdown.css'

/** The pictures in a paste or a drop. */
const pictures = (data: DataTransfer | null) =>
  Array.from(data?.files ?? []).filter((f) => f.type.startsWith('image/'))

/** Props: the project, the file's path in it, its text, and what happens to it. */
type Props = {
  target: GitTarget
  path: string
  value: string
  onChange: (text: string) => void
  onSave: () => void
  /** The file can't be edited here. */
  onRefuse: (why: Refusal) => void
}

/** The Markdown file, formatted. */
export default function MarkdownView(props: Props) {
  const { target, path, value } = props
  const { t } = useTranslation()
  const extensions = useMemo(
    () => markdownExtensions({ loadImage: (src) => loadProjectImage(target, path, src) }),
    // `target` is the same project as long as the path's tab is open.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [path]
  )
  const chooser = useRef<HTMLInputElement>(null)
  // The editor the file is in, and the text it stands for: what it was given, or last gave.
  // An editor made anew (React may do that) is empty, and must not write before it has the file.
  const loaded = useRef<{ editor: Editor; keeper: Keeper; text: string } | null>(null)
  const [front, setFront] = useState('')
  const latest = useRef(props)
  useEffect(() => {
    latest.current = props
  })

  // What the editor starts with: it can only be filled later once it is on the page.
  const first = useMemo(
    () => ({ value, kept: readKept(value) }),
    // Later texts are put in below.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [extensions]
  )

  /** Copies pictures in and shows them at the caret. */
  const addFiles = (files: File[]) => {
    if (loaded.current) {
      void addPictures(loaded.current.editor, target, path, files).catch((e) =>
        toastError(e as api.ApiError)
      )
    }
  }
  /** Takes the pictures of a paste or a drop; false when there are none. */
  const takePictures = (e: Event, data: DataTransfer | null) => {
    const files = pictures(data)
    if (files.length > 0) {
      e.preventDefault()
      addFiles(files)
    }
    return files.length > 0
  }

  const editor = useEditor(
    {
      extensions,
      content: { type: 'doc', content: roomy('why' in first.kept ? [] : first.kept.content) },
      editorProps: {
        attributes: {
          class: 'rich-markdown-editor',
          role: 'textbox',
          'aria-multiline': 'true',
          'aria-label': path
        },
        // Text copied with a picture of itself (a spreadsheet's cells) is pasted as text.
        handlePaste: (_view, e) =>
          !e.clipboardData?.types.includes('text/plain') && takePictures(e, e.clipboardData),
        handleDrop: (view, e) => {
          const at = view.posAtCoords({ left: e.clientX, top: e.clientY })
          if (at && pictures(e.dataTransfer).length > 0) {
            loaded.current?.editor.commands.setTextSelection(at.pos)
          }
          return takePictures(e, e.dataTransfer)
        },
        // Pasted as plain text (⇧⌘V) it stays plain; a null leaves the text to ProseMirror.
        clipboardTextParser: (pasted, _context, plain, view) =>
          (plain ? null : pastedMarkdown(view.state.schema, pasted)) as Slice
      },
      onUpdate: ({ editor: e }) => {
        const now = loaded.current
        if (now?.editor !== e) {
          return
        }
        const next = now.keeper.write(e.state.doc)
        if (next !== now.text) {
          now.text = next
          latest.current.onChange(next)
        }
      }
    },
    [extensions]
  )

  // The file's text, at first and whenever something else than this editor changed it.
  useEffect(() => {
    // Tiptap throws the first editor away as it mounts; the one it makes instead comes right after.
    const gone = (editor.schema as unknown) === null
    if (gone || (loaded.current?.editor === editor && loaded.current.text === value)) {
      return
    }
    const kept = value === first.value ? first.kept : readKept(value)
    if ('why' in kept) {
      latest.current.onRefuse(kept)
      return
    }
    try {
      const doc = editor.schema.nodeFromJSON({ type: 'doc', content: roomy(kept.content) })
      doc.check()
      if (!doc.eq(editor.state.doc)) {
        editor
          .chain()
          // Undo must not go back to before the file was here.
          .setMeta('addToHistory', false)
          .setContent(doc, { emitUpdate: false })
          .setTextSelection(editor.state.selection.from)
          .run()
      }
      const keeper = new Keeper(kept, editor.state.doc)
      // What the editor doesn't hold in full must not be written back.
      if (!doc.eq(editor.state.doc) || keeper.write(editor.state.doc) !== value) {
        throw new Error('not kept')
      }
      loaded.current = { editor, keeper, text: value }
      setFront(kept.front.trimEnd())
    } catch {
      latest.current.onRefuse({ why: 'other', line: 1 })
    }
  }, [editor, value, first])

  return (
    <div className="flex h-full flex-col">
      <RichToolbar editor={editor} />
      {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- the text inside takes the focus; this only sees its keys and clicks pass */}
      <div
        className="markdown-view min-h-0 flex-1"
        // A click puts the caret in a link; with ⌘ (Ctrl) held it follows it.
        onClick={(e) => modHeld(e) && onLinkClick(e)}
        onKeyDown={(e) => {
          if (modHeld(e) && !e.shiftKey && e.key.toLowerCase() === 's') {
            e.preventDefault()
            props.onSave()
          }
        }}
      >
        {front && (
          <pre aria-label={t('rich.front')} title={t('rich.frontHint')} className="markdown-front">
            {front}
          </pre>
        )}
        <EditorContent editor={editor} />
      </div>
      <RichMenu
        editor={editor}
        target={target}
        path={path}
        onPicture={() => chooser.current?.click()}
      />
      <input
        ref={chooser}
        type="file"
        accept="image/*"
        multiple
        hidden
        aria-label={t('rich.picture')}
        onChange={(e) => {
          addFiles(Array.from(e.target.files ?? []))
          e.target.value = ''
        }}
      />
    </div>
  )
}
