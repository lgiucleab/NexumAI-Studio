/**
 * Vite plugins for @pierre/diffs: keep its unused Shiki backend out of the bundle, and make it use
 * the app's @pierre/highlights module (loaded by src/lib/syntax/pierre-loader.ts).
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { resolve } from 'node:path'
import type { Plugin } from 'vite'
const CORE_ENTRY = resolve('src/lib/syntax/pierre-highlights-core-entry.ts')

/**
 * Points @pierre/diffs' imports of the @pierre/highlights root at its core functions: the root
 * module loads the WASM itself with a top-level await, and one top-level await anywhere turns off
 * chunk merging for the whole bundle. The app loads the WASM through its own loader instead.
 */
export function createPierreHighlightsCoreAliasPlugin(): Plugin {
  return {
    name: 'nexum-pierre-highlights-core-alias',
    enforce: 'pre',
    resolveId(source, importer) {
      if (
        source !== '@pierre/highlights' ||
        !importer?.replaceAll('\\', '/').includes('/@pierre/diffs/')
      ) {
        return null
      }
      return CORE_ENTRY
    }
  }
}

const DISABLED_ERROR_MESSAGE =
  '@pierre/diffs Shiki backend is disabled in Nexum; use preferredHighlighter: "highlights".'

const SHIKI_BACKEND_STUB_ID = '\0nexum-pierre-diffs-shiki-backend-stub'
const SHIKI_LANGS_STUB_ID = '\0nexum-pierre-diffs-shiki-langs-stub'
const SHIKI_CORE_STUB_ID = '\0nexum-pierre-diffs-shiki-core-stub'
const SHIKI_TEXTMATE_STUB_ID = '\0nexum-pierre-diffs-shiki-textmate-stub'
const SHIKI_ONIGURUMA_STUB_ID = '\0nexum-pierre-diffs-shiki-oniguruma-stub'
const SHIKI_JAVASCRIPT_STUB_ID = '\0nexum-pierre-diffs-shiki-javascript-stub'
const SHIKI_EMPTY_STUB_ID = '\0nexum-pierre-diffs-shiki-empty-stub'
const PIERRE_THEMING_THEMES_STUB_ID = '\0nexum-pierre-diffs-theming-themes-stub'

const WORKER_SHIKI_CHUNK_RE = /^\.\/shiki-[^/]+\.js$/

const STUB_MODULES: Record<string, string> = {
  [SHIKI_BACKEND_STUB_ID]: `export class ShikiHighlighter {
  static async create() {
    throw new Error(${JSON.stringify(DISABLED_ERROR_MESSAGE)})
  }
}
`,
  [SHIKI_LANGS_STUB_ID]: `export const bundledLanguages = {}
`,
  [SHIKI_CORE_STUB_ID]: `function disabled() {
  throw new Error(${JSON.stringify(DISABLED_ERROR_MESSAGE)})
}
export {
  disabled as createCssVariablesTheme,
  disabled as createHighlighterCore,
  disabled as normalizeTheme
}
`,
  [SHIKI_TEXTMATE_STUB_ID]: `export const EncodedTokenMetadata = undefined
export const INITIAL = undefined
`,
  [SHIKI_ONIGURUMA_STUB_ID]: `export function createOnigurumaEngine() {
  throw new Error(${JSON.stringify(DISABLED_ERROR_MESSAGE)})
}
`,
  [SHIKI_JAVASCRIPT_STUB_ID]: `export function createJavaScriptRegexEngine() {
  throw new Error(${JSON.stringify(DISABLED_ERROR_MESSAGE)})
}
`,
  [SHIKI_EMPTY_STUB_ID]: `export default undefined
`,
  [PIERRE_THEMING_THEMES_STUB_ID]: `export const themes = {
  getTheme() {
    return undefined
  }
}
`
}

/** The module id without its ?query and #hash. */
function stripQueryAndHash(id: string): string {
  return id.split('?', 1)[0].split('#', 1)[0]
}

/**
 * Stubs @pierre/diffs' Shiki backend out of the bundle: the app always uses its highlighter
 * (preferredHighlighter: 'highlights').
 */
// Workaround until @pierre/diffs makes Shiki optional (https://github.com/pierrecomputer/pierre/issues/1253): Nexum pins preferredHighlighter: 'highlights', so stub its unused Shiki backend out of renderer/worker bundles.
export function createPierreDiffsShikiStubPlugin(): Plugin {
  return {
    name: 'nexum-pierre-diffs-shiki-stub',
    enforce: 'pre',
    resolveId(source, importer) {
      const normalizedImporter = importer?.replaceAll('\\', '/')
      if (!normalizedImporter?.includes('/@pierre/diffs/')) {
        return null
      }

      const bareSource = stripQueryAndHash(source)
      if (
        bareSource === './backends/shiki.js' ||
        (WORKER_SHIKI_CHUNK_RE.test(bareSource) &&
          normalizedImporter.includes('/@pierre/diffs/dist/worker/'))
      ) {
        return SHIKI_BACKEND_STUB_ID
      }

      if (bareSource === 'shiki/langs') {
        return SHIKI_LANGS_STUB_ID
      }
      if (bareSource === 'shiki/core') {
        return SHIKI_CORE_STUB_ID
      }
      if (bareSource === 'shiki/textmate') {
        return SHIKI_TEXTMATE_STUB_ID
      }
      if (bareSource === 'shiki/engine/oniguruma') {
        return SHIKI_ONIGURUMA_STUB_ID
      }
      if (bareSource === 'shiki/engine/javascript') {
        return SHIKI_JAVASCRIPT_STUB_ID
      }
      if (bareSource === '@pierre/theming/themes') {
        return PIERRE_THEMING_THEMES_STUB_ID
      }
      if (
        bareSource === 'shiki' ||
        bareSource.startsWith('shiki/') ||
        bareSource.startsWith('@shikijs/')
      ) {
        return SHIKI_EMPTY_STUB_ID
      }

      return null
    },
    load(id) {
      return STUB_MODULES[id] ?? null
    }
  }
}
