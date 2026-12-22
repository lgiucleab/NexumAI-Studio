/**
 * Two versions of a file side by side in Monaco, read-only: what is on disk and the user's
 * unsaved text (Phase 4 §6.5.1). Loaded lazily, like the editor. It drives Monaco itself:
 * the React wrapper drops the texts before the editor that shows them, which Monaco reports.
 */
import * as monaco from 'monaco-editor'
import { useEffect, useRef } from 'react'
import { MONACO_THEME } from '../../lib/editor/monaco'
import { readToken } from '../../lib/editor/theme'
import { languageOf } from './language'

/** Both texts, the first on the left; `path` picks the language. */
export default function CompareEditor(p: { path: string; left: string; right: string }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const language = languageOf(p.path)
    const original = monaco.editor.createModel(p.left, language)
    const modified = monaco.editor.createModel(p.right, language)
    const editor = monaco.editor.createDiffEditor(box.current!, {
      theme: MONACO_THEME,
      readOnly: true,
      originalEditable: false,
      automaticLayout: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      fontSize: 12,
      lineHeight: 18,
      fontFamily: readToken('--font-mono')
    })
    editor.setModel({ original, modified })
    return () => {
      editor.dispose()
      // A comparison still running in the worker fails loudly when its texts go first.
      setTimeout(() => [original, modified].forEach((m) => m.dispose()), 1000)
    }
  }, [p.path, p.left, p.right])
  return <div ref={box} className="h-full" />
}
