/**
 * The editor's Monaco models (Phase 4 §6.5.1): one per open file, kept while any tab shows it, so
 * switching tabs keeps the undo history; and changes from outside that keep the cursor in place.
 */
import * as monaco from 'monaco-editor'
import { whenDropped } from '../../features/files/buffers'

/** The model's address: the open file's id tells two folders' same path apart. */
export function modelUri(id: string, path: string): string {
  const parts = [id.slice(0, id.length - path.length - 1), ...path.split('/')]
  return `file:///${parts.map(encodeURIComponent).join('/')}`
}

whenDropped((id) => {
  // The id ends in the path, after the first `|`.
  const uri = modelUri(id, id.slice(id.indexOf('|') + 1))
  monaco.editor.getModel(monaco.Uri.parse(uri))?.dispose()
})

/** The model's text as it is saved: with its own line endings and byte order mark. */
export const textOf = (model: monaco.editor.ITextModel) =>
  model.getValue(monaco.editor.EndOfLinePreference.TextDefined, true)

/** `text` without what Monaco keeps apart (line endings, byte order mark), to compare. */
export const plain = (text: string) => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')

/** Where two texts part: how much of their start and of their end is the same. */
export function sameEnds(a: string, b: string): { start: number; end: number } {
  const most = Math.min(a.length, b.length)
  let start = 0
  while (start < most && a[start] === b[start]) {
    start++
  }
  let end = 0
  while (end < most - start && a[a.length - 1 - end] === b[b.length - 1 - end]) {
    end++
  }
  return { start, end }
}

/** Changes only the part of the model that differs from `text`; it can be undone. */
export function setText(model: monaco.editor.ITextModel, text: string) {
  const eol = model.getEOL()
  const old = model.getValue()
  const next = plain(text).replaceAll('\n', eol)
  const { start, end } = sameEnds(old, next)
  const range = monaco.Range.fromPositions(
    model.getPositionAt(start),
    model.getPositionAt(old.length - end)
  )
  model.pushStackElement()
  model.pushEditOperations([], [{ range, text: next.slice(start, next.length - end) }], () => null)
  model.pushStackElement()
}
