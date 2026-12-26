/**
 * The bar under the code editor (Phase 4 §6.5.3): Vim's mode, who last changed the cursor's line
 * (also drawn at the end of that line), where the cursor is, the language and the line endings.
 */
import * as monaco from 'monaco-editor'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import * as api from '../../lib/api'
import type { Blame, GitTarget } from '../../lib/api'
import { useEditorPrefs } from '../../lib/editor-prefs'
import { timeAgo } from '../../lib/format'
import { toastError } from '../../lib/toast'
import { targetKey, useApp } from '../../stores/app'

/** The bar, for the editor that shows `path`. */
export function EditorStatus(p: {
  editor: monaco.editor.IStandaloneCodeEditor
  target: GitTarget
  path: string
  text: string
  saved: boolean
  onSave: () => void
}) {
  const { t } = useTranslation()
  const { editor } = p
  const at = useCursor(editor)
  const blame = useBlame(p)
  const vim = useEditorPrefs((s) => s.vim)
  const model = editor.getModel()
  const language = monaco.languages.getLanguages().find((l) => l.id === model?.getLanguageId())
  const commit = blame?.commits[blame.lines[at.lineNumber - 1] ?? -1]
  const who = !commit
    ? ''
    : commit.hash
      ? `${commit.author}, ${timeAgo(commit.time, undefined, 'long')} · ${commit.summary}`
      : t('editor.notCommitted')

  useLayoutEffect(() => {
    if (!who) {
      return
    }
    // Laid over the editor, not put in its text: with word wrap a long name would push lines down.
    const node = document.createElement('div')
    node.className = 'nexum-blame'
    node.textContent = who
    const widget: monaco.editor.IContentWidget = {
      getId: () => 'nexum.blame',
      getDomNode: () => node,
      getPosition: () => ({
        position: {
          lineNumber: at.lineNumber,
          column: editor.getModel()?.getLineMaxColumn(at.lineNumber) ?? 1
        },
        preference: [monaco.editor.ContentWidgetPositionPreference.EXACT]
      })
    }
    editor.addContentWidget(widget)
    return () => editor.removeContentWidget(widget)
  }, [editor, who, at.lineNumber])

  return (
    <div className="flex h-6 flex-none items-center gap-3.5 border-t border-border px-3 text-[12px] text-faint">
      {vim && <Vim editor={editor} onSave={p.onSave} />}
      <span className="min-w-0 flex-1 truncate" title={commit?.hash.slice(0, 8)}>
        {who}
      </span>
      <span className="flex-none">
        {t('editor.position', { line: at.lineNumber, column: at.column })}
      </span>
      <span className="flex-none">{language?.aliases?.[0] ?? language?.id}</span>
      <span className="flex-none">{model?.getEOL() === '\r\n' ? 'CRLF' : 'LF'}</span>
    </div>
  )
}

/** Where the cursor is. */
function useCursor(editor: monaco.editor.IStandaloneCodeEditor): monaco.IPosition {
  const [at, setAt] = useState<monaco.IPosition>({ lineNumber: 1, column: 1 })
  useEffect(() => {
    /** Follows the cursor. */
    const read = () => setAt(editor.getPosition() ?? { lineNumber: 1, column: 1 })
    read()
    const listening = editor.onDidChangeCursorPosition(read)
    return () => listening.dispose()
  }, [editor])
  return at
}

/** The file's blame; none while its text isn't the one on disk, as the lines wouldn't match. */
function useBlame(p: { target: GitTarget; path: string; text: string; saved: boolean }) {
  const on = useEditorPrefs((s) => s.blame) && p.saved
  // Read again whenever git's state is: a commit changes the answer, not the text.
  const git = useApp((s) => s.git[targetKey(p.target)])
  const [got, setGot] = useState<{ text: string; blame: Blame | null } | null>(null)
  const { target, path, text } = p
  const key = targetKey(target)
  useEffect(() => {
    if (!on) {
      return
    }
    let live = true
    api.filesBlame(target, path).then(
      (blame) => live && setGot({ text, blame }),
      // No blame is no loss: the file still opens.
      () => live && setGot(null)
    )
    return () => {
      live = false
    }
    // `key` stands for `target`, a new object each time.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [on, key, path, text, git])
  return on && got?.text === text ? got.blame : null
}

/** Vim's mode and command line; mounted while its keys are on. */
function Vim(p: { editor: monaco.editor.IStandaloneCodeEditor; onSave: () => void }) {
  const bar = useRef<HTMLDivElement>(null)
  const save = useRef(p.onSave)
  save.current = p.onSave
  const { editor } = p
  // Before the editor itself is disposed of.
  useLayoutEffect(() => {
    let live = true
    let detach = () => {}
    import('./vim')
      .then(({ attachVim }) => {
        if (live && bar.current) {
          detach = attachVim(editor, bar.current, () => save.current())
        }
      })
      .catch(toastError)
    return () => {
      live = false
      detach()
    }
  }, [editor])
  return (
    <div
      ref={bar}
      className="flex-none font-mono whitespace-nowrap text-foreground [&_input]:bg-transparent [&_input]:outline-none [&>span:first-child]:mr-3"
    />
  )
}
