/** Tests for the Source Control tree: folders first, single-child chains compacted. */
import { expect, test } from 'vitest'
import { scmTree, type ScmNode } from './tree'

/** The tree as indented lines, for readable assertions. */
const lines = (nodes: ScmNode[], depth = 0): string[] =>
  nodes.flatMap((n) =>
    n.kind === 'dir'
      ? [`${'  '.repeat(depth)}${n.name}/ (${n.files.length})`, ...lines(n.children, depth + 1)]
      : [`${'  '.repeat(depth)}${n.name}`]
  )

test('folders come first, and a folder with one subfolder and no files joins it', () => {
  const tree = scmTree([
    'src/features/scm/a.ts',
    'src/features/scm/b.ts',
    'src/lib/c.ts',
    'README.md',
    'b.md'
  ])
  expect(lines(tree)).toEqual([
    'src/ (3)',
    '  features/scm/ (2)',
    '    a.ts',
    '    b.ts',
    '  lib/ (1)',
    '    c.ts',
    'b.md',
    'README.md'
  ])
})

test('each folder knows every file under it, for its Stage folder action', () => {
  const [src] = scmTree(['src/a/x.ts', 'src/y.ts'])
  expect(src.kind === 'dir' && src.files).toEqual(['src/a/x.ts', 'src/y.ts'])
  expect(src.kind === 'dir' && src.path).toBe('src')
})

test('a lone chain down to one file stays a chain of folders', () => {
  expect(lines(scmTree(['a/b/c/d.ts']))).toEqual(['a/b/c/ (1)', '  d.ts'])
})
