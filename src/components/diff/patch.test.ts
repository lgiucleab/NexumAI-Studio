/** Tests for turning Nexum's patches (chat edits, review chunks) into @pierre/diffs' file model. */
import { expect, test } from 'vitest'
import { toFileDiff } from './file-diff'
import { hunkPatch } from './patch'

test('a headerless chat patch becomes one file diff named after its path', () => {
  const d = toFileDiff('src/a.ts', '@@ -1,2 +1,2 @@\n const a = 1\n-let b = 2\n+let b = 3\n')!
  expect(d.name).toBe('src/a.ts')
  expect(d.hunks).toHaveLength(1)
  // Each side holds its whole text, context included.
  expect(d.additionLines).toEqual(['const a = 1\n', 'let b = 3\n'])
  expect(d.deletionLines).toEqual(['const a = 1\n', 'let b = 2\n'])
})

test('a patch that already has file headers parses the same', () => {
  const d = toFileDiff('a.ts', '--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-x\n+y\n')!
  expect(d.hunks).toHaveLength(1)
})

test('text with no hunk is not a diff', () => {
  expect(toFileDiff('a.ts', '+1')).toBeNull()
  expect(toFileDiff('a.ts', '')).toBeNull()
})

test('a review chunk becomes its header and its lines', () => {
  const text = hunkPatch({
    header: '@@ -9,2 +9,2 @@',
    kept: false,
    patch: '',
    lines: [
      { kind: ' ', old: 9, new: 9, text: 'fn a() {' },
      { kind: '-', old: 10, new: null, text: '  old()' },
      { kind: '+', old: null, new: 10, text: '  new()' }
    ]
  })
  expect(text).toBe('@@ -9,2 +9,2 @@\n fn a() {\n-  old()\n+  new()\n')
})
