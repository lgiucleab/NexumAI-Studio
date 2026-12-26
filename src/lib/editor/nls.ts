/**
 * Monaco's own texts (its right-click menu, its find box) in the app's language. Monaco reads
 * them while it loads, so this runs before it: a language picked later shows after a restart.
 */
import i18n, { type Language } from '../../i18n'

/** Monaco's message files, each its own chunk; it has every language the app has. */
const MESSAGES: Record<Exclude<Language, 'en'>, () => Promise<unknown>> = {
  de: () => import('monaco-editor/esm/nls.messages.de.js'),
  es: () => import('monaco-editor/esm/nls.messages.es.js'),
  fr: () => import('monaco-editor/esm/nls.messages.fr.js'),
  ja: () => import('monaco-editor/esm/nls.messages.ja.js'),
  ko: () => import('monaco-editor/esm/nls.messages.ko.js'),
  pt: () => import('monaco-editor/esm/nls.messages.pt-br.js'),
  ru: () => import('monaco-editor/esm/nls.messages.ru.js'),
  tr: () => import('monaco-editor/esm/nls.messages.tr.js'),
  zh: () => import('monaco-editor/esm/nls.messages.zh-cn.js'),
  'zh-Hant': () => import('monaco-editor/esm/nls.messages.zh-tw.js')
}

/** Loads a module that carries Monaco, after Monaco's texts. */
export async function withMonaco<T>(load: () => Promise<T>): Promise<T> {
  // In English when the texts can't load: the editor matters more.
  await MESSAGES[i18n.language as Exclude<Language, 'en'>]?.().catch(() => {})
  return load()
}
