/**
 * A notebook cell's source: coloured text until it is clicked, then a Monaco editor as tall as its
 * text. Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026
 * Lovecast Inc.
 */
import * as monaco from 'monaco-editor'
import i18n from '../../../i18n'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { whenDropped } from '../../../features/files/buffers'
import { MONACO_THEME } from '../../../lib/editor/monaco'
import { readToken } from '../../../lib/editor/theme'
import { plain, setText } from '../model'

/** Monaco's names for languages that kernels call something else. */
const LANGUAGES: Record<string, string> = {
  'c++': 'cpp',
  'c#': 'csharp',
  'f#': 'fsharp',
  bash: 'shell',
  sh: 'shell',
  zsh: 'shell'
}
const languageId = (name: string) => LANGUAGES[name] ?? name

/** Where the mouse was pressed, to put the cursor there. */
export type Press = { x: number; y: number } | null

/** The models of cells with an id, kept while the notebook is open: they hold the undo history. */
const models = new Map<string, Map<string, monaco.editor.ITextModel>>()
whenDropped((file) => {
  models.get(file)?.forEach((m) => m.dispose())
  models.delete(file)
})

/** A cell's model: the one kept from before, or a new one. */
function modelFor(file: string, cell: string | null, source: string, language: string) {
  const make = () => monaco.editor.createModel(source, languageId(language))
  if (cell === null) {
    return make()
  }
  const all = models.get(file) ?? new Map<string, monaco.editor.ITextModel>()
  models.set(file, all)
  const model = all.get(cell) ?? make()
  all.set(cell, model)
  return model
}

/** The code, coloured, as the editor will show it. */
export function CodeText({ source, language }: { source: string; language: string }) {
  const [html, setHtml] = useState<{ of: string; text: string } | null>(null)
  useEffect(() => {
    let gone = false
    void monaco.editor
      .colorize(source, languageId(language), { tabSize: 4 })
      .then((text) => gone || setHtml({ of: source, text }))
    return () => void (gone = true)
  }, [source, language])
  const className = 'overflow-x-auto px-2 py-1 font-mono text-[12px] leading-[18px] whitespace-pre'
  // Monaco's own output: the code is escaped in it.
  return html?.of === source && source ? (
    <div className={className} dangerouslySetInnerHTML={{ __html: html.text }} />
  ) : (
    <div className={className}>{source || ' '}</div>
  )
}

/** Props: the open file, the cell's id (null when it has none), its text, and what the keys do. */
type Props = {
  file: string
  cell: string | null
  label: string
  source: string
  language: string
  press: Press
  onChange: (source: string) => void
  /** The focus left it, or Escape was pressed (`back`: the cell takes the focus). */
  onLeave: (back: boolean) => void
  /** ⇧↵ (`next`) or ⌃↵. */
  onRun: (next: boolean) => void
  onSave: () => void
}

/** The editor of the active cell. */
export function CellEditor(props: Props) {
  const box = useRef<HTMLDivElement>(null)
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  const latest = useRef(props)
  latest.current = props
  /** Set while the text comes from outside, so it isn't taken for the user's typing. */
  const applying = useRef(false)

  // Made before the first paint, so the text doesn't jump when the editor takes its place.
  useLayoutEffect(() => {
    const el = box.current!
    const { file, cell, source, language, press, label } = latest.current
    const model = modelFor(file, cell, source, language)
    const e = monaco.editor.create(el, {
      model,
      theme: MONACO_THEME,
      ariaLabel: label,
      automaticLayout: true,
      dropIntoEditor: { enabled: false },
      fontFamily: readToken('--font-mono'),
      fontSize: 12,
      lineHeight: 18,
      fontLigatures: true,
      tabSize: 4,
      padding: { top: 4, bottom: 4 },
      lineNumbers: 'off',
      glyphMargin: false,
      folding: false,
      lineDecorationsWidth: 8,
      lineNumbersMinChars: 0,
      minimap: { enabled: false },
      overviewRulerLanes: 0,
      hideCursorInOverviewRuler: true,
      renderLineHighlight: 'none',
      occurrencesHighlight: 'off',
      scrollBeyondLastLine: false,
      // Suggestions may stand out of a short cell.
      fixedOverflowWidgets: true,
      // The cell is as tall as its text: the wheel scrolls the notebook.
      scrollbar: { alwaysConsumeMouseWheel: false, vertical: 'hidden' },
      wordWrap: language === 'markdown' ? 'on' : 'off'
    })
    editor.current = e
    const fit = () => {
      el.style.height = `${e.getContentHeight()}px`
      e.layout()
    }
    fit()
    e.onDidContentSizeChange(fit)
    const at = press && e.getTargetAtClientPoint(press.x, press.y)?.position
    if (at) {
      e.setPosition(at)
    }
    e.focus()
    const heard = model.onDidChangeContent(() => {
      if (!applying.current) {
        latest.current.onChange(model.getValue(monaco.editor.EndOfLinePreference.LF))
      }
    })
    e.onDidBlurEditorWidget(() => {
      // Another window in front leaves the cursor where it is.
      if (document.hasFocus()) {
        latest.current.onLeave(false)
      }
    })
    const { KeyMod, KeyCode } = monaco
    const keys: [text: string, keybindings: number[], run: () => void][] = [
      ['notebook.runNext', [KeyMod.Shift | KeyCode.Enter], () => latest.current.onRun(true)],
      [
        'notebook.runStay',
        [KeyMod.CtrlCmd | KeyCode.Enter, KeyMod.WinCtrl | KeyCode.Enter],
        () => latest.current.onRun(false)
      ],
      ['common.save', [KeyMod.CtrlCmd | KeyCode.KeyS], () => latest.current.onSave()]
    ]
    for (const [text, keybindings, run] of keys) {
      e.addAction({ id: `nexum.cell.${text}`, label: i18n.t(text), keybindings, run })
    }
    // Escape closes what is open in the editor first.
    const free = '!suggestWidgetVisible && !findWidgetVisible && !editorHasSelection'
    e.addCommand(KeyCode.Escape, () => latest.current.onLeave(true), free)
    return () => {
      heard.dispose()
      e.dispose()
      if (cell === null) {
        model.dispose()
      }
    }
  }, [])

  // The file changed under it: an agent, another view, or an undo of a removed cell.
  useLayoutEffect(() => {
    const model = editor.current?.getModel()
    if (model && model.getValue(monaco.editor.EndOfLinePreference.LF) !== plain(props.source)) {
      applying.current = true
      setText(model, props.source)
      applying.current = false
    }
  }, [props.source])

  return <div ref={box} />
}
