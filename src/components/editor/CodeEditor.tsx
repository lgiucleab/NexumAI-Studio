/**
 * A Monaco editor for one file (spec step 2.9, editing from Phase 4 §6.5.1), with Orca's
 * file-editor options. Tabs on the same file share one model, so its undo history lives as long
 * as the file is open. This module carries Monaco, so callers load it lazily.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { Editor } from '@monaco-editor/react'
import * as monaco from 'monaco-editor'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MONACO_THEME } from '../../lib/editor/monaco'
import { readToken } from '../../lib/editor/theme'
import type { GitTarget } from '../../lib/api'
import { goHistory, useReveal } from '../../features/files/open'
import { setEditorPrefs, useEditorPrefs } from '../../lib/editor-prefs'
import { EditorStatus } from './EditorStatus'
import { registerModel } from './navigation'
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

/** Back and Forward's keys: VS Code's on each system. */
const MAC = /mac/i.test(navigator.userAgent)
const BACK = MAC
  ? monaco.KeyMod.WinCtrl | monaco.KeyCode.Minus
  : monaco.KeyMod.Alt | monaco.KeyCode.LeftArrow
const FORWARD = MAC
  ? monaco.KeyMod.WinCtrl | monaco.KeyMod.Shift | monaco.KeyCode.Minus
  : monaco.KeyMod.Alt | monaco.KeyCode.RightArrow

/** Props: the open file (`id`), its folder, its path (which picks the language) and its text. */
type Props = {
  id: string
  target: GitTarget
  path: string
  value: string
  /** Whether the text is the file's, so its lines are the ones git knows. */
  saved: boolean
  /** The user changed the text. */
  onChange: (text: string) => void
  /** ⌘S / Ctrl+S. */
  onSave: () => void
  /** Takes a selection (its text and lines) from the right-click menu's "Add to chat". */
  onAddToChat?: (text: string, from: number, to: number) => void
}

/** The file in Monaco. */
export default function CodeEditor(props: Props) {
  const { id, target, path, value, saved, onChange, onSave, onAddToChat } = props
  const { t } = useTranslation()
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  const latest = useRef({ value, onChange, onSave, onAddToChat })
  latest.current = { value, onChange, onSave, onAddToChat }
  /** Set while the text comes from outside, so it isn't taken for the user's typing. */
  const applying = useRef(false)
  // Kept stable: the wrapper calls updateOptions whenever this object changes.
  const wordWrap = useEditorPrefs((s) => s.wordWrap)
  const options = useMemo(
    () => ({
      ...OPTIONS,
      fontFamily: readToken('--font-mono'),
      wordWrap: wordWrap ? ('on' as const) : ('off' as const)
    }),
    [wordWrap]
  )
  const [shown, setShown] = useState<monaco.editor.IStandaloneCodeEditor | null>(null)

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

  /** Goes to the place a jump or a search asked for in this file. */
  const reveal = () => {
    const { at } = useReveal.getState()
    if (editor.current && at?.key === id) {
      useReveal.setState({ at: null })
      const place = { lineNumber: at.line, column: at.column }
      editor.current.setPosition(place)
      editor.current.revealPositionInCenter(place)
      editor.current.focus()
    }
  }
  useEffect(() => useReveal.subscribe(reveal))

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1">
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
            setShown(e)
            registerModel(e.getModel()!, target, path)
            sync()
            reveal()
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
            e.addAction({
              id: 'nexum.wordWrap',
              label: t('settings.editor.wordWrap'),
              keybindings: [monaco.KeyMod.Alt | monaco.KeyCode.KeyZ],
              run: () => setEditorPrefs({ wordWrap: !useEditorPrefs.getState().wordWrap })
            })
            e.addAction({
              id: 'nexum.back',
              label: t('editor.back'),
              keybindings: [BACK],
              contextMenuGroupId: 'navigation',
              contextMenuOrder: 8,
              run: () => goHistory(-1)
            })
            e.addAction({
              id: 'nexum.forward',
              label: t('editor.forward'),
              keybindings: [FORWARD],
              contextMenuGroupId: 'navigation',
              contextMenuOrder: 9,
              run: () => goHistory(1)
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
      </div>
      {shown && (
        <EditorStatus
          editor={shown}
          target={target}
          path={path}
          text={value}
          saved={saved}
          onSave={() => latest.current.onSave()}
        />
      )}
    </div>
  )
}
