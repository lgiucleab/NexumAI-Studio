/**
 * Connects Monaco's Go to Definition, Find References and Go to Symbol to the project
 * (Phase 4 §6.5.2), and opens other files in their own tab. Loaded with the editor, once.
 */
import * as monaco from 'monaco-editor'
import * as api from '../../lib/api'
import type { GitTarget } from '../../lib/api'
import {
  definitions,
  references,
  type Place,
  type Question
} from '../../lib/editor/navigation/resolve'
import { GRAMMAR_SPECS, resolveGrammarForFile } from '../../lib/editor/tree-sitter/grammars'
import type { SymbolKind } from '../../lib/editor/tree-sitter/kinds'
import { outline, type Site } from '../../lib/editor/tree-sitter/symbols'
import { bufferKey, useBuffers } from '../../features/files/buffers'
import { openAt, recordJump } from '../../features/files/open'
import { modelUri, plain } from './model'

type File = { target: GitTarget; path: string }

/** Which project file each model is. */
const files = new Map<string, File>()
/** Models made only so Monaco can show a match's line. */
const previews = new Set<monaco.editor.ITextModel>()

/** A project file's model address, remembered. */
function fileUri(target: GitTarget, path: string): string {
  const uri = monaco.Uri.parse(modelUri(bufferKey(target, path), path)).toString()
  files.set(uri, { target, path })
  return uri
}

/** Tells navigation which file an editor's model is. */
export function registerModel(model: monaco.editor.ITextModel, target: GitTarget, path: string) {
  fileUri(target, path)
  previews.delete(model)
}

/** A file's text: as typed when it is open, else from disk; null when it can't be read. */
async function read(target: GitTarget, path: string): Promise<string | null> {
  const open = useBuffers.getState().files[bufferKey(target, path)]
  return open ? open.text : api.filesRead(target, path).catch(() => null)
}

/** Asks `find` about the word at `position`, and gives the places as Monaco wants them. */
async function ask(
  model: monaco.editor.ITextModel,
  position: monaco.Position,
  find: typeof definitions
): Promise<monaco.languages.Location[]> {
  const file = files.get(model.uri.toString())
  if (!file) {
    return []
  }
  const { target } = file
  const texts = new Map<string, string>()
  const question: Question = {
    path: file.path,
    // Lines and columns are counted as Monaco does, whatever the file's line endings.
    text: plain(model.getValue()),
    word: model.getWordAtPosition(position)?.word ?? '',
    line: position.lineNumber,
    column: position.column
  }
  const places = await find(question, {
    search: async (word, globs) => {
      const how = { case: true, word: true, first: true, globs }
      return ((await api.searchProject(target, word, how)) ?? []).map((m) => m.path)
    },
    read: async (path) => {
      const text = await read(target, path)
      if (text !== null) {
        texts.set(path, text)
      }
      return text
    },
    files: async () => (await api.gitFiles(target)) ?? []
  })
  // Matches shown before go, unless a list on screen still draws one.
  for (const old of previews) {
    if (!old.isAttachedToEditor()) {
      old.dispose()
      previews.delete(old)
    }
  }
  return places.map((place) => ({ uri: show(target, place, texts), range: rangeOf(place) }))
}

/** The address of a place's file, with a model so Monaco can show the line. */
function show(target: GitTarget, { path }: Place, texts: Map<string, string>): monaco.Uri {
  const uri = monaco.Uri.parse(fileUri(target, path))
  const text = texts.get(path)
  if (text !== undefined && !monaco.editor.getModel(uri)) {
    previews.add(monaco.editor.createModel(text, undefined, uri))
  }
  return uri
}

/** A place as Monaco's range. */
const rangeOf = (s: Site): monaco.IRange => ({
  startLineNumber: s.line,
  startColumn: s.column,
  endLineNumber: s.endLine,
  endColumn: s.endColumn
})

const { SymbolKind: Kind } = monaco.languages
const KINDS: Record<SymbolKind, monaco.languages.SymbolKind> = {
  function: Kind.Function,
  method: Kind.Method,
  class: Kind.Class,
  interface: Kind.Interface,
  enum: Kind.Enum,
  struct: Kind.Struct,
  type: Kind.TypeParameter,
  module: Kind.Module,
  property: Kind.Property,
  constant: Kind.Constant,
  variable: Kind.Variable
}

const languages = [...new Set(GRAMMAR_SPECS.flatMap((g) => g.monacoLanguageIds))]
monaco.languages.registerDefinitionProvider(languages, {
  provideDefinition: (model, position) => ask(model, position, definitions)
})
monaco.languages.registerReferenceProvider(languages, {
  provideReferences: (model, position) => ask(model, position, references)
})
monaco.languages.registerDocumentSymbolProvider(languages, {
  provideDocumentSymbols: async (model) => {
    const grammar = resolveGrammarForFile(model.uri.path, model.getLanguageId())
    const items = grammar ? await outline(grammar.id, plain(model.getValue())) : []
    return items.map((s) => ({
      name: s.name,
      detail: '',
      kind: KINDS[s.kind],
      tags: [],
      range: rangeOf(s.range),
      selectionRange: rangeOf(s)
    }))
  }
})

// A jump to another file opens its tab; inside one file Monaco moves the cursor itself.
monaco.editor.registerEditorOpener({
  openCodeEditor(source, resource, place) {
    const to = files.get(resource.toString())
    const from = files.get(source.getModel()?.uri.toString() ?? '')
    if (!to) {
      return false
    }
    const line = !place ? 1 : 'lineNumber' in place ? place.lineNumber : place.startLineNumber
    const column = !place ? 1 : 'column' in place ? place.column : place.startColumn
    const at = source.getPosition()
    if (from && at) {
      recordJump({ ...from, line: at.lineNumber, column: at.column }, { ...to, line, column })
    }
    if (
      from &&
      from.path === to.path &&
      source.getModel()?.uri.toString() === resource.toString()
    ) {
      return false
    }
    openAt(to.target, to.path, line, column)
    return true
  }
})
