/** Pull requests for the mocked backend, on pages opened with `?github`; other pages have none. */
import type { CheckRun, PrInfo } from '../../src/lib/api'

/** One check of the CI workflow. */
const check = (name: string, state: CheckRun['state'], minutes: number): CheckRun => ({
  name,
  workflow: 'CI',
  state,
  url: `https://github.com/demo/app/actions/runs/1/job/${name.length}`,
  job: true,
  startedAt: '2026-12-22T10:00:00Z',
  completedAt: `2026-12-22T10:0${minutes}:14Z`
})

/** The chat's pull request: one check failed. */
export const pr: PrInfo = {
  number: 42,
  url: 'https://github.com/demo/app/pull/42',
  title: 'Limit login attempts',
  base: 'main',
  state: 'open',
  checks: 'failing',
  runs: [check('test', 'failing', 2), check('build', 'passing', 4), check('lint', 'passing', 1)]
}

/** What `gh` answers. */
export const githubReplies: Record<string, (args: Record<string, unknown>) => unknown> =
  location.search.includes('github')
    ? {
        git_status: () => ({
          branch: 'nexum/login',
          upstream: 'origin/nexum/login',
          ahead: 0,
          behind: 0,
          hasCommits: true,
          merging: null,
          files: [{ path: 'src/login.ts', code: 'M', staged: true, unstaged: false, index: 'M' }]
        }),
        scm_pr_info: () => pr,
        scm_open_prs: () => [{ branch: 'nexum/login', pr }],
        scm_check_log: () =>
          [
            'FAIL src/login.test.ts > locks after 5 attempts',
            'AssertionError: expected 429, received 200'
          ].join('\n'),
        scm_check_rerun: () => null,
        scm_stack: () => ({
          number: 7,
          base: 'main',
          queue: false,
          method: 'squash',
          entries: [
            {
              number: 41,
              title: 'Auth API',
              url: 'https://github.com/demo/app/pull/41',
              status: 'approved'
            },
            { number: 42, title: pr.title, url: pr.url, status: 'checksFailed' },
            {
              number: 43,
              title: 'Login screen',
              url: 'https://github.com/demo/app/pull/43',
              status: 'draft'
            }
          ]
        }),
        scm_stack_merge: () => true,
        scm_commit: () => {
          throw { code: 'git.failed', message: 'husky - pre-commit hook failed\noxlint: 1 error' }
        }
      }
    : { scm_open_prs: () => [] }
