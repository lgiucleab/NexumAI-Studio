/** Tests for what a drop may carry: only shapes Nexum makes. */
import type { DragEvent } from 'react'
import { expect, test } from 'vitest'
import { FILE_MIME, PANE_MIME, droppedContent, droppedFile } from './drag'

/** A drop event carrying `data` by MIME type. */
const drop = (data: Record<string, string>) =>
  ({
    dataTransfer: { types: Object.keys(data), getData: (t: string) => data[t] ?? '' }
  }) as unknown as DragEvent

test('browser and preview tabs can be dropped on another group', () => {
  const page = { kind: 'browser', id: 'b1', url: 'https://example.com/', title: 'Ex' }
  expect(droppedContent(drop({ [PANE_MIME]: JSON.stringify(page) }))).toEqual(page)
  const own = { ...page, target: { sessionId: 's1' }, profile: 'w1' }
  expect(droppedContent(drop({ [PANE_MIME]: JSON.stringify(own) }))).toEqual(own)
  const file = {
    kind: 'preview',
    id: 'v1',
    target: { sessionId: 's1' },
    path: 'a.md',
    markdown: true
  }
  expect(droppedContent(drop({ [PANE_MIME]: JSON.stringify(file) }))).toEqual(file)
  const bad = { kind: 'preview', id: 'v1', target: { evil: 1 }, path: 'a.md' }
  expect(droppedContent(drop({ [PANE_MIME]: JSON.stringify(bad) }))).toBeUndefined()
})

test("a Files-tool row carries its file; anything else isn't one", () => {
  const f = { target: { projectId: 'p1' }, path: 'src/a.ts' }
  expect(droppedFile(drop({ [FILE_MIME]: JSON.stringify(f) }))).toEqual(f)
  expect(droppedFile(drop({ [FILE_MIME]: '{"target":{},"path":"x"}' }))).toBeUndefined()
  expect(droppedFile(drop({ [FILE_MIME]: 'nope' }))).toBeUndefined()
  expect(droppedFile(drop({}))).toBeUndefined()
})
