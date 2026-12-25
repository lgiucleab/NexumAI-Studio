/** Tests for the panel's flat row list and the failure card's kind. */
import { expect, test } from 'vitest'
import type { ChangedFile } from '../../lib/api'
import { failureKind, scmRows, tickOf } from './rows'

const f = (path: string, index: string | undefined, work: string | undefined): ChangedFile => ({
  path,
  code: work === '?' ? '?' : (index ?? work ?? 'M'),
  staged: !!index,
  unstaged: !!work,
  index,
  work
})
const files = [f('src/a.ts', 'M', 'M'), f('src/b/c.ts', undefined, '?'), f('z.md', 'A', undefined)]
const brief = (rows: ReturnType<typeof scmRows>) =>
  rows.map((r) => `${'.'.repeat(r.depth)}${r.kind === 'dir' ? `${r.name}/` : r.name}`)

test('a list has every file once, whichever side changed', () => {
  expect(brief(scmRows(files, 'list', new Set()))).toEqual(['a.ts', 'c.ts', 'z.md'])
})

test('a repository inside this one, which git lists as a folder, has its name', () => {
  const nested = [f('new/lib/', undefined, '?')]
  expect(brief(scmRows(nested, 'list', new Set()))).toEqual(['lib'])
  expect(brief(scmRows(nested, 'tree', new Set()))).toEqual(['new/', '.lib'])
})

test('a tree has its folders, and a folded one hides what is in it', () => {
  expect(brief(scmRows(files, 'tree', new Set()))).toEqual([
    'src/',
    '.b/',
    '..c.ts',
    '.a.ts',
    'z.md'
  ])
  expect(brief(scmRows(files, 'tree', new Set(['src/b'])))).toEqual([
    'src/',
    '.b/',
    '.a.ts',
    'z.md'
  ])
})

test('every file goes in until one is unticked; once git has some staged, those do', () => {
  const [both, fresh, added] = files
  expect(tickOf(fresh, false, new Set())).toBe(true)
  expect(tickOf(fresh, false, new Set(['src/b/c.ts']))).toBe(false)
  expect(tickOf(added, true, new Set())).toBe(true)
  expect(tickOf(fresh, true, new Set())).toBe(false)
  // Staged, then edited again: only its older half goes in.
  expect(tickOf(both, true, new Set())).toBe('indeterminate')
})

test('failure kind: lint tools first, then hooks', () => {
  expect(failureKind('husky - pre-commit hook exited with code 1\neslint: 2 problems')).toBe('lint')
  expect(failureKind('pre-commit hook failed')).toBe('hook')
  expect(failureKind('fatal: unable to access')).toBe(null)
})
