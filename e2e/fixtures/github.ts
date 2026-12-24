/** Pull requests for the mocked backend, on pages opened with `?github`; other pages have none. */
import type { CheckRun, PrComment, PrInfo, PrPage } from '../../src/lib/api'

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

/** Something said an hour ago. */
const said = (id: string, author: string, body: string): PrComment => ({
  id,
  author,
  body,
  at: new Date(Date.now() - 3_600_000).toISOString(),
  reactions: [],
  verdict: null
})

/** Its page: a review, a comment on a line with an answer, and a resolved one. */
export const page: PrPage = {
  pr,
  id: 'PR_42',
  branch: 'nexum/login',
  description: said('PR_42', 'sofia', 'Locks an address after five wrong passwords.'),
  comments: [{ ...said('R1', 'marc', 'Nearly there.'), verdict: 'changesRequested' }],
  threads: [
    {
      id: 'T1',
      path: 'src/auth/limit.ts',
      line: 27,
      hunk: '@@ -24,3 +24,4 @@ export function limit() {\n   const key = ip\n-  return store.get(key)\n+  const n = store.get(key)\n+  return n > 5',
      resolved: false,
      outdated: false,
      canReply: true,
      canResolve: true,
      comments: [
        {
          ...said('C1', 'marc', 'Should this be `>=`? Five attempts are **allowed** now.'),
          reactions: [{ reaction: 'THUMBS_UP', count: 2, mine: false }]
        },
        said('C2', 'sofia', 'Good catch, I will change it.')
      ]
    },
    {
      id: 'T2',
      path: 'src/login.ts',
      line: 8,
      hunk: '@@ -8 +8 @@\n-old\n+new',
      resolved: true,
      outdated: true,
      canReply: true,
      canResolve: true,
      comments: [said('C3', 'marc', 'Name this better.')]
    }
  ],
  files: [
    { path: 'src/auth/limit.ts', added: 24, removed: 3 },
    { path: 'src/login.ts', added: 6, removed: 1 }
  ],
  fileCount: 2,
  merge: {
    methods: ['squash', 'merge'],
    ready: false,
    conflicts: false,
    queue: false,
    queued: false,
    automatic: false,
    canAutomatic: true,
    head: 'abc123'
  }
}

/** A branch never pushed whose first commit a hook refuses (`?newpr`). */
const newPr = { commits: 0, pushed: false, created: false }
const newPrReplies: Record<string, (args: Record<string, unknown>) => unknown> = {
  scm_open_prs: () => [],
  git_status: () => ({
    branch: 'nexum/login',
    upstream: newPr.pushed ? 'origin/nexum/login' : null,
    ahead: 0,
    behind: 0,
    hasCommits: true,
    merging: null,
    files:
      newPr.commits > 1
        ? []
        : [{ path: 'src/login.ts', code: 'M', staged: false, unstaged: true, work: 'M' }]
  }),
  git_write_message: () => 'feat: limit logins',
  scm_commit: () => {
    newPr.commits += 1
    if (newPr.commits === 1) {
      throw { code: 'git.failed', message: 'husky - pre-commit hook failed\noxlint: 1 error' }
    }
    return null
  },
  scm_push: async () => {
    await new Promise((done) => setTimeout(done, 800))
    newPr.pushed = true
    return null
  },
  scm_write_pr: () => 'Limit logins\n\nFive tries, then a wait.',
  scm_pr_create: () => {
    newPr.created = true
    return 'https://github.com/demo/app/pull/42'
  },
  scm_pr_info: () => (newPr.created ? pr : null)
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
        scm_pr_page: () => page,
        scm_pr_act: () => null,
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
    : location.search.includes('newpr')
      ? newPrReplies
      : { scm_open_prs: () => [] }
