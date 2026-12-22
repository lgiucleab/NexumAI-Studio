/** The formatted editor's menus at the caret: "/" on an empty line, "[[" for a link to a file. */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useEditorState, type Editor } from '@tiptap/react'
import * as api from '../../../lib/api'
import type { GitTarget } from '../../../lib/api'
import { cn } from '../../../lib/cn'
import { rank } from '../../../features/chat/mentions'
import { inserts, relativePath } from './insert'

/** What is typed for a menu, and where it begins. */
type Token = { kind: '/' | '[['; query: string; from: number; to: number }

/** The menu's text right before the caret, if any. */
export function menuToken(editor: Editor): Token | null {
  const { $from, empty } = editor.state.selection
  if (!empty || !$from.parent.isTextblock || $from.parent.type.spec.code) {
    return null
  }
  const text = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc')
  const slash = $from.parent.type.name === 'paragraph' && /^\/([^\n]{0,24})$/.exec(text)
  const link = slash ? null : /\[\[([^[\]\n]*)$/.exec(text)
  const found = slash || link
  return found
    ? {
        kind: slash ? '/' : '[[',
        query: found[1]!,
        from: $from.pos - found[0].length,
        to: $from.pos
      }
    : null
}

/** One choice. */
type Item = { key: string; label: string; hint?: string; run: () => void }

/** The most files offered. */
const MOST = 20

/** The menu, while there is one. */
export function RichMenu({
  editor,
  target,
  path,
  onPicture
}: {
  editor: Editor
  target: GitTarget
  path: string
  onPicture: () => void
}) {
  const { t } = useTranslation()
  const token = useEditorState({ editor, selector: ({ editor: e }) => menuToken(e) })
  const [files, setFiles] = useState<string[] | null>(null)
  // The place where Escape closed the menu; typing on there doesn't open it again.
  const [closed, setClosed] = useState<number | null>(null)
  const [at, setAt] = useState({ query: '', index: 0 })
  const linking = token?.kind === '[['
  useEffect(() => {
    if (linking) {
      api.gitFiles(target).then(
        (list) => setFiles(list ?? []),
        () => setFiles([])
      )
    }
    // `target` is fixed while the file's tab is open.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [linking])

  const query = token?.query.toLowerCase() ?? ''
  const items: Item[] =
    !token || token.from === closed
      ? []
      : token.kind === '/'
        ? inserts(onPicture)
            .map((i) => ({
              key: i.key,
              label: t(`rich.${i.key}`),
              run: () => {
                editor.commands.deleteRange(token)
                i.run(editor)
              }
            }))
            .filter((i) => i.label.toLowerCase().includes(query.trim()))
        : rank(files ?? [], token.query)
            .slice(0, MOST)
            .map((file) => {
              const label = file.slice(file.lastIndexOf('/') + 1)
              return {
                key: file,
                label,
                hint: file,
                run: () => {
                  const href = relativePath(path, file)
                  editor
                    .chain()
                    .focus()
                    .insertContentAt(token, [
                      { type: 'text', text: label, marks: [{ type: 'link', attrs: { href } }] }
                    ])
                    .unsetMark('link')
                    .run()
                }
              }
            })
  const index = at.query === query && at.index < items.length ? at.index : 0

  // The keys go to the menu before the editor: read when pressed, so they see what is shown.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  useEffect(() => {
    keys.current = (e) => {
      if (items.length === 0 || e.isComposing) {
        return
      }
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
      if (step) {
        setAt({ query, index: (index + step + items.length) % items.length })
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        items[index]!.run()
      } else if (e.key === 'Escape') {
        setClosed(token!.from)
      } else {
        return
      }
      e.preventDefault()
      e.stopImmediatePropagation()
    }
  })
  useEffect(() => {
    // On the document: the editor's own element comes and goes as React mounts it.
    const onKey = (e: KeyboardEvent) => editor.isFocused && keys.current(e)
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [editor])
  if (!token && closed !== null) {
    setClosed(null)
  }

  if (!token || items.length === 0) {
    return null
  }
  const caret = editor.view.coordsAtPos(token.from)
  // Above the caret when there is more room there.
  const up = caret.bottom > window.innerHeight * 0.6
  return createPortal(
    <div
      role="listbox"
      aria-label={t(linking ? 'rich.linkFile' : 'rich.insert')}
      style={{
        left: Math.min(caret.left, window.innerWidth - 300),
        ...(up ? { bottom: window.innerHeight - caret.top + 4 } : { top: caret.bottom + 4 })
      }}
      className="fixed z-50 max-h-[260px] w-[280px] overflow-y-auto rounded-[9px] border border-border bg-popover p-1 text-[13px] text-popover-foreground shadow-lg"
    >
      {items.map((item, i) => (
        <div
          key={item.key}
          role="option"
          aria-selected={i === index}
          tabIndex={-1}
          ref={(el) => {
            if (i === index) {
              el?.scrollIntoView?.({ block: 'nearest' })
            }
          }}
          onPointerMove={() => i !== index && setAt({ query, index: i })}
          // Before the click: the caret must not leave the text.
          onMouseDown={(e) => {
            e.preventDefault()
            item.run()
          }}
          className={cn(
            'flex cursor-default items-baseline gap-2 rounded-[6px] px-2 py-1',
            i === index && 'bg-default'
          )}
        >
          <span className="flex-none">{item.label}</span>
          {item.hint && <span className="truncate text-[12px] text-faint">{item.hint}</span>}
        </div>
      ))}
    </div>,
    document.body
  )
}
