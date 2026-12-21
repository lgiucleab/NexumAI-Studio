/** Tests for which repositories a draft's chat gets. */
import { expect, test } from 'vitest'
import type { ProjectRepo } from '../../lib/api'
import { repoRows, withRepo } from './repos'

const repo = (name: string, extra: Partial<ProjectRepo> = {}): ProjectRepo => ({
  name,
  branch: 'main',
  hasCommits: true,
  base: null,
  remotes: [],
  ...extra
})
const on = (rows: ReturnType<typeof repoRows>) => rows.filter((r) => r.on).map((r) => r.name)

test('the draft wins over the settings, and an empty repository is never on', () => {
  const repos = [repo('api'), repo('web', { base: 'refs/heads/develop' }), repo('infra')]
  const settings = withRepo([], 'infra', { unticked: true })
  const rows = repoRows([...repos, repo('new', { hasCommits: false })], settings, null)
  expect(on(rows)).toEqual(['api', 'web'])
  expect(rows.map((r) => r.from)).toEqual(['main', 'develop', 'main', 'main'])
  const choice = {
    projectId: 'p1',
    name: '',
    branch: '',
    base: null,
    repos: { api: { on: false, base: null }, infra: { on: true, base: 'refs/remotes/origin/x' } }
  }
  const picked = repoRows(repos, settings, choice)
  expect(on(picked)).toEqual(['web', 'infra'])
  expect(picked[2].from).toBe('origin/x')
})

test('one repository is always on', () => {
  const settings = withRepo([], 'api', { unticked: true })
  expect(on(repoRows([repo('empty', { hasCommits: false }), repo('api')], settings, null))).toEqual(
    ['api']
  )
})

test('a setting keeps the others of its repository', () => {
  const one = withRepo([], 'api', { remote: 'fork' })
  expect(withRepo(one, 'api', { unticked: true })).toEqual([
    { name: 'api', unticked: true, remote: 'fork', baseRef: null }
  ])
})
