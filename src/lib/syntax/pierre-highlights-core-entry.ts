/**
 * The functions @pierre/diffs takes from the @pierre/highlights root, from its core instead: the
 * root module loads its WASM at import, while the app loads it once through pierre-loader.ts.
 * `config/pierre-plugins.ts` routes the library's imports here.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
export {
  LiveTokenizer,
  codeToTokens,
  isSupportedLanguage,
  registerLanguages
} from '@pierre/highlights/core'
