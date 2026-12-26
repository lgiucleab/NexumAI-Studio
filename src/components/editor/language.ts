/** Monaco's name for a file's language, by its extension or whole name. */
import * as monaco from 'monaco-editor'

/** The language id for `path`, as Monaco would pick it itself. */
export function languageOf(path: string): string {
  const name = (path.split('/').pop() ?? path).toLowerCase()
  const found = monaco.languages
    .getLanguages()
    .find(
      (l) =>
        l.filenames?.some((f) => f.toLowerCase() === name) ||
        l.extensions?.some((e) => name.endsWith(e.toLowerCase()))
    )
  return found?.id ?? 'plaintext'
}
