/** Tests for the changed files as folders. */
import { expect, test } from 'vitest'
import { relativePath, treeRows } from './fileTree'

const rows = (paths: string[], root?: string) =>
  treeRows(
    paths.map((path) => ({ path, name: '', added: 0, removed: 0, created: false })),
    root
  ).map((r) => `${' '.repeat(r.depth)}${r.name}${r.file ? '' : '/'}`)

test('folders first, a folder with only one folder joined to it', () => {
  expect(
    rows(['/p/README.md', '/p/src/auth/b.ts', '/p/src/auth/a.ts', '/p/src/x/y/c.ts'], '/p')
  ).toEqual(['src/', ' auth/', '  a.ts', '  b.ts', ' x/y/', '  c.ts', 'README.md'])
  expect(rows(['/p/src/auth/a.ts'], '/p')).toEqual(['src/auth/', ' a.ts'])
})

test('without the project folder, what all paths share is left out', () => {
  expect(rows(['C:\\p\\src\\a.ts', 'C:\\p\\src\\b\\c.ts'])).toEqual(['b/', ' c.ts', 'a.ts'])
  expect(rows(['/p/a.ts'])).toEqual(['a.ts'])
})

test('a path inside the project folder is told from there', () => {
  expect(relativePath('/p', '/p/src/a.ts')).toBe('src/a.ts')
  expect(relativePath('C:\\p', 'C:\\p\\src\\a.ts')).toBe('src/a.ts')
  expect(relativePath('/p', 'src/a.ts')).toBe('src/a.ts')
  expect(relativePath('/p', '/project/a.ts')).toBeNull()
  expect(relativePath(undefined, '/p/a.ts')).toBeNull()
})
