/**
 * A read-only Monaco editor for one file (spec step 2.9), with Orca's file-editor options. This
 * module carries Monaco, so callers load it lazily (see `LazyCodeEditor`).
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { Editor } from '@monaco-editor/react'
import type { editor } from 'monaco-editor'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { MONACO_THEME } from '../../lib/editor/monaco'
import { readToken } from '../../lib/editor/theme'
import { DelayedLoadingStatus } from '../ui/DelayedLoadingStatus'

/** Lines longer than this aren't coloured: Monaco's tokenizer can stall on minified files. */
const MAX_TOKENIZATION_LINE_LENGTH = 20_000

/** Orca's options for a file editor, read-only (editing comes with spec §5.5). */
const OPTIONS: editor.IStandaloneEditorConstructionOptions = {
  readOnly: true,
  domReadOnly: true,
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

/** Props: the file's path (relative, `/`-separated; it picks the language) and its text. */
type Props = { path: string; value: string }

/** The file in Monaco, read-only. */
export default function CodeEditor({ path, value }: Props) {
  const { t } = useTranslation()
  // Kept stable: the wrapper calls updateOptions whenever this object changes.
  const options = useMemo(() => ({ ...OPTIONS, fontFamily: readToken('--font-mono') }), [])
  return (
    <Editor
      // A new path is a new model, so one file's text never flashes in another's tab.
      key={path}
      // Monaco picks the language from the model's file name.
      path={`file:///${path}`}
      defaultValue={value}
      theme={MONACO_THEME}
      loading={<DelayedLoadingStatus label={t('chat.mention.loading')} />}
      // With the app's mono stack, read when the editor mounts.
      options={options}
      saveViewState={false}
    />
  )
}
