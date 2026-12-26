/**
 * Go to definition and find references (Phase 4 §6.5.2), after Orca's: the open file first, then
 * what its imports point at, then every file that holds the name. It reads syntax, not types, so
 * it may offer several matches.
 */
import type { TreeSitterGrammarId } from '../tree-sitter/grammars'
import { getFileExtension, GRAMMAR_SPECS, resolveGrammarForFile } from '../tree-sitter/grammars'
import { findDefinitionsInText } from '../tree-sitter/runtime'
import { localDefinitions, occurrences, type Site } from '../tree-sitter/symbols'
import { importMatch, importSpecifierAt, moduleFile } from './imports'

/** A place in one of the project's files. */
export type Place = Site & { path: string }

/** The project, as this needs it. */
export type Project = {
  /** The files (of these globs) holding the whole word. */
  search: (word: string, globs: string[]) => Promise<string[]>
  /** A file's text, or null when it can't be read. */
  read: (path: string) => Promise<string | null>
  /** Every file's path. */
  files: () => Promise<string[]>
}

/** What was asked about: a name (or an import's path) at a 1-based place in a file. */
export type Question = {
  path: string
  text: string
  word: string
  line: number
  column: number
}

/** How many files are read for one question. */
const MOST_FILES = 30
const START: Site = { line: 1, column: 1, endLine: 1, endColumn: 1 }

/** Where the name is defined, the likeliest first. */
export async function definitions(q: Question, project: Project): Promise<Place[]> {
  const grammar = resolveGrammarForFile(q.path)
  if (!grammar) {
    return []
  }
  const specifier = importSpecifierAt(q.text.split(/\r?\n/)[q.line - 1] ?? '', q.column)
  if (specifier) {
    const file = moduleFile(specifier, q.path, await project.files())
    if (file) {
      return [{ path: file, ...START }]
    }
  }
  if (!q.word) {
    return []
  }
  const here = (sites: Site[]) => sites.map((s) => ({ path: q.path, ...s }))
  const local = await localDefinitions(grammar.id, q.text, q.word, q.line)
  if (local.near.length > 0 && !local.onImport) {
    return here(local.near)
  }
  const found = await elsewhere(q, project, (id, text) => findDefinitionsInText(id, text, q.word))
  // Files an import of this name points at; the closest match wins.
  const fits = new Map(found.map((p) => [p.path, importMatch(local.imports, q.path, p.path)]))
  const best = Math.max(0, ...fits.values())
  if (best > 0) {
    return found.filter((p) => fits.get(p.path) === best)
  }
  return local.near.length > 0 || local.far.length > 0 ? here([...local.near, ...local.far]) : found
}

/** Everywhere the name is written in code, this file first. */
export async function references(q: Question, project: Project): Promise<Place[]> {
  const grammar = resolveGrammarForFile(q.path)
  if (!grammar || !q.word) {
    return []
  }
  const [mine, others] = await Promise.all([
    occurrences(grammar.id, q.text, q.word),
    elsewhere(q, project, (id, text) => occurrences(id, text, q.word))
  ])
  return [...mine.map((s) => ({ path: q.path, ...s })), ...others]
}

/** Runs `find` on the likeliest other files that hold the name. */
async function elsewhere(
  q: Question,
  project: Project,
  find: (id: TreeSitterGrammarId, text: string) => Promise<Site[]>
): Promise<Place[]> {
  const family = resolveGrammarForFile(q.path)!.family
  const globs = GRAMMAR_SPECS.filter((g) => g.family === family).flatMap((g) =>
    g.extensions.map((e) => `**/*${e}`)
  )
  const paths = (await project.search(q.word, globs))
    .filter((p) => p !== q.path)
    .map((path) => ({ path, score: likely(path, q.path, q.word) }))
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, MOST_FILES)
  const found = await Promise.all(
    paths.map(async ({ path }) => {
      const grammar = resolveGrammarForFile(path)
      const text = grammar && (await project.read(path))
      return text ? (await find(grammar.id, text)).map((s) => ({ path, ...s })) : []
    })
  )
  return found.flat()
}

/** How likely a file defines `word`: named like it, near the open file, and no test (Orca). */
export function likely(path: string, from: string, word: string): number {
  const bare = (s: string) => s.toLowerCase().replace(/[-_]/g, '')
  const file = path.slice(path.lastIndexOf('/') + 1)
  const name = bare(file.slice(0, file.length - getFileExtension(path).length))
  const a = from.split('/').slice(0, -1)
  const b = path.split('/').slice(0, -1)
  let shared = 0
  while (shared < a.length && shared < b.length && a[shared] === b[shared]) {
    shared++
  }
  return (
    (name === bare(word) ? 40 : name.includes(bare(word)) ? 18 : 0) +
    shared * 10 +
    (shared === a.length && shared === b.length ? 15 : 0) -
    (/(^|\/)(__tests__|__mocks__|tests?|specs?|fixtures?|mocks?|stories)\/|\.(test|spec|stories|mock)\.[^/]+$/i.test(
      path
    )
      ? 35
      : 0) -
    (/\.d\.[^/]+$/i.test(path) ? 10 : 0)
  )
}
