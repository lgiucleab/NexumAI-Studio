/** Tests for what a commit over several repositories takes. */
import { expect, test } from 'vitest'
import type { ChangedFile } from '../../lib/api'
import { commitPlan } from './repoCommit'

const file = (path: string, extra: Partial<ChangedFile> = {}): ChangedFile => ({
  path,
  code: 'M',
  staged: false,
  unstaged: true,
  work: 'M',
  ...extra
})
const staged = { index: 'M', work: undefined, staged: true, unstaged: false }

test('ticked files are staged per repository; one with none left is skipped', () => {
  const repos = [
    { name: 'api', files: [file('a.rs'), file('b.rs')] },
    { name: 'web', files: [file('c.ts')] }
  ]
  expect(commitPlan(repos, new Set(['api/b.rs', 'web/c.ts']))).toEqual({
    staged: false,
    commits: [{ name: 'api', stage: ['a.rs'] }]
  })
})

test('once anything is staged, only staged changes are committed', () => {
  const repos = [
    { name: 'api', files: [file('a.rs', staged), file('b.rs')] },
    { name: 'web', files: [file('c.ts')] }
  ]
  expect(commitPlan(repos, new Set())).toEqual({
    staged: true,
    commits: [{ name: 'api', stage: [] }]
  })
  expect(commitPlan(repos, new Set(['api/a.rs'])).commits).toEqual([])
})

test('a repository with conflicts is left out, so nothing marks them resolved', () => {
  const repos = [{ name: 'api', files: [file('a.rs'), file('x.rs', { code: 'U', work: 'U' })] }]
  expect(commitPlan(repos, new Set()).commits).toEqual([])
})
