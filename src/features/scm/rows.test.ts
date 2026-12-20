/** Tests for the panel's flat row list and the failure card's kind. */
import { expect, test } from 'vitest'
import type { ChangedFile } from '../../lib/api'
import { failureKind, scmRows } from './rows'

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
  rows.map((r) =>
    r.kind === 'header'
      ? `# ${r.section} ${r.paths.length}`
      : `${'.'.repeat(r.depth)}${r.kind === 'dir' ? `${r.name}/` : r.name} ${r.section}`
  )

test('list view: Changes (working side, untracked included) then Staged', () => {
  expect(brief(scmRows(files, 'list', new Set()))).toEqual([
    '# changes 2',
    'a.ts changes',
    'c.ts changes',
    '# staged 2',
    'a.ts staged',
    'z.md staged'
  ])
})

test('tree view: folders, with collapsed folders and sections hiding their rows', () => {
  expect(brief(scmRows(files, 'tree', new Set(['staged'])))).toEqual([
    '# changes 2',
    'src/ changes',
    '.b/ changes',
    '..c.ts changes',
    '.a.ts changes',
    '# staged 2'
  ])
  expect(brief(scmRows(files, 'tree', new Set(['changes:src/b'])))).toContain('.b/ changes')
  expect(brief(scmRows(files, 'tree', new Set(['changes:src/b'])))).not.toContain('..c.ts changes')
})

test('an empty section has no header', () => {
  expect(brief(scmRows([f('a', 'M', undefined)], 'list', new Set()))).toEqual([
    '# staged 1',
    'a staged'
  ])
})

test('failure kind: lint tools first, then hooks', () => {
  expect(failureKind('husky - pre-commit hook exited with code 1\neslint: 2 problems')).toBe('lint')
  expect(failureKind('pre-commit hook failed')).toBe('hook')
  expect(failureKind('fatal: unable to access')).toBe(null)
})
