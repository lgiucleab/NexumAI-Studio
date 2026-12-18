/**
 * Sets Monaco up once, before the first editor (spec step 2.9): its language workers come from the
 * app bundle (Vite `?worker`), never a CDN, which the Tauri webview's CSP would block anyway;
 * @monaco-editor/react uses this bundled Monaco; and the TypeScript worker stops at colouring,
 * since it can't see the project's imports and would mark every import as an error.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { loader } from '@monaco-editor/react'
import * as monaco from 'monaco-editor'
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'
import cssWorker from 'monaco-editor/esm/vs/language/css/css.worker?worker'
import htmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker'
import jsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker'
import tsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker'
import { currentTheme, onThemeChange, type Theme } from '../theme'
import { nexumTheme, readToken } from './theme'

globalThis.MonacoEnvironment = {
  /** The worker for a language service, by the label Monaco asks with. */
  getWorker(_id, label) {
    switch (label) {
      case 'json':
        return new jsonWorker()
      case 'css':
      case 'scss':
      case 'less':
        return new cssWorker()
      case 'html':
      case 'handlebars':
      case 'razor':
        return new htmlWorker()
      case 'typescript':
      case 'javascript':
        return new tsWorker()
      default:
        return new editorWorker()
    }
  }
}

const { typescript: ts } = monaco
// Colouring stays; diagnostics, hovers and definitions would be wrong without the project's files.
for (const defaults of [ts.typescriptDefaults, ts.javascriptDefaults]) {
  defaults.setDiagnosticsOptions({
    noSemanticValidation: true,
    noSuggestionDiagnostics: true,
    noSyntaxValidation: true,
    onlyVisible: true
  })
  defaults.setModeConfiguration({
    ...defaults.modeConfiguration,
    diagnostics: false,
    definitions: false,
    references: false,
    documentSymbols: false,
    hovers: false,
    inlayHints: false,
    documentHighlights: false,
    codeActions: false
  })
  // TSX and JSX share these defaults: keep JSX parsed, never emitted.
  defaults.setCompilerOptions({ ...defaults.getCompilerOptions(), jsx: ts.JsxEmit.Preserve })
}

loader.config({ monaco })

/** The one Monaco theme name; it is redefined in place when the app's theme changes. */
export const MONACO_THEME = 'nexum'

/** Defines the theme from the page's tokens as they are now, and shows it in every editor. */
function applyTheme(theme: Theme) {
  monaco.editor.defineTheme(MONACO_THEME, nexumTheme(theme, readToken))
  monaco.editor.setTheme(MONACO_THEME)
}

applyTheme(currentTheme())
onThemeChange(applyTheme)

// Monaco measures character widths once; if JetBrains Mono finishes loading later, the cursor and
// selections would sit off the text until it measures again.
document.fonts.addEventListener('loadingdone', () => monaco.editor.remeasureFonts())

/**
 * `text` coloured by Monaco's tokenizer as HTML (the theme's `mtk` classes), for code blocks in
 * the Markdown view; null when `lang` names no language Monaco knows (by id, alias or extension).
 */
export async function colorizeCode(text: string, lang: string): Promise<string | null> {
  const name = lang.trim().toLowerCase()
  const known = name
    ? monaco.languages
        .getLanguages()
        .find(
          (l) =>
            l.id === name ||
            l.aliases?.some((a) => a.toLowerCase() === name) ||
            l.extensions?.includes(`.${name}`)
        )
    : undefined
  return known ? monaco.editor.colorize(text, known.id, { tabSize: 2 }) : null
}
