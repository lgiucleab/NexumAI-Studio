/**
 * A Monaco editor for one file (spec step 2.9, editing from Phase 4 §6.5.1), with Orca's
 * file-editor options. Tabs on the same file share one model, so its undo history lives as long
 * as the file is open. This module carries Monaco, so callers load it lazily.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { Editor } from '@monaco-editor/react'
import * as monaco from 'monaco-editor'
import { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { MONACO_THEME } from '../../lib/editor/monaco'
import { readToken } from '../../lib/editor/theme'
import { modelUri, plain, setText, textOf } from './model'
import { DelayedLoadingStatus } from '../ui/DelayedLoadingStatus'

/** Lines longer than this aren't coloured: Monaco's tokenizer can stall on minified files. */
const MAX_TOKENIZATION_LINE_LENGTH = 20_000

/** Orca's options for a file editor. */
const OPTIONS: monaco.editor.IStandaloneEditorConstructionOptions = {
  dropIntoEditor: { enabled: false },
  maxTokenizationLineLength: MAX_TOKENIZATION_LINE_LENGTH,
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  lineNumbers: 'on',
  renderLineHighlight: 'line',
  automaticLayout: true,
  tabSize: 2,
  smoothScrolling: true,
  cursorSmoothCaretAnimation: 'off',
  padding: { top: 6 },
  // Orca's code size: 12 px on a 1.5 line height.
  fontSize: 12,
  lineHeight: 18,
  fontLigatures: true
}

/** Props: the open file (`id`), its path (which picks the language) and its text. */
type Props = {
  id: string
  path: string
  value: string
  /** The user changed the text. */
  onChange: (text: string) => void
  /** ⌘S / Ctrl+S. */
  onSave: () => void
  /** Takes a selection (its text and lines) from the right-click menu's "Add to chat". */
  onAddToChat?: (text: string, from: number, to: number) => void
}

/** The file in Monaco. */
export default function CodeEditor({ id, path, value, onChange, onSave, onAddToChat }: Props) {
  const { t } = useTranslation()
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  const latest = useRef({ value, onChange, onSave, onAddToChat })
  latest.current = { value, onChange, onSave, onAddToChat }
  /** Set while the text comes from outside, so it isn't taken for the user's typing. */
  const applying = useRef(false)
  // Kept stable: the wrapper calls updateOptions whenever this object changes.
  const options = useMemo(() => ({ ...OPTIONS, fontFamily: readToken('--font-mono') }), [])

  /** Puts the buffer's text in the model, if it holds another one. */
  const sync = () => {
    const model = editor.current?.getModel()
    if (model && plain(textOf(model)) !== plain(latest.current.value)) {
      applying.current = true
      setText(model, latest.current.value)
      applying.current = false
    }
  }
  useEffect(sync, [value])

  return (
    <Editor
      key={id}
      // Monaco picks the language from the model's file name.
      path={modelUri(id, path)}
      defaultValue={value}
      theme={MONACO_THEME}
      loading={<DelayedLoadingStatus label={t('chat.mention.loading')} />}
      // With the app's mono stack, read when the editor mounts.
      options={options}
      // `model.ts` disposes the model once no tab shows the file.
      keepCurrentModel
      onMount={(e) => {
        editor.current = e
        sync()
        e.onDidChangeModelContent(() => {
          const model = e.getModel()
          if (model && !applying.current) {
            latest.current.onChange(textOf(model))
          }
        })
        e.addAction({
          id: 'nexum.save',
          label: t('common.save'),
          keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
          run: () => latest.current.onSave()
        })
        if (!latest.current.onAddToChat) {
          return
        }
        e.addAction({
          id: 'nexum.addToChat',
          label: t('chat.quote.add'),
          contextMenuGroupId: '9_cutcopypaste',
          precondition: 'editorHasSelection',
          run: () => {
            const sel = e.getSelection()
            const text = sel && e.getModel()?.getValueInRange(sel)
            if (sel && text) {
              // A selection that stops at a line's start does not reach that line.
              const last = sel.endColumn === 1 ? sel.endLineNumber - 1 : sel.endLineNumber
              latest.current.onAddToChat?.(
                text,
                sel.startLineNumber,
                Math.max(sel.startLineNumber, last)
              )
            }
          }
        })
      }}
    />
  )
}
