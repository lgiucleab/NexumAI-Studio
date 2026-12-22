/** What git answers the Review screen: a comparison with a picture in it, refs and whole texts. */
import type { Graph, GraphCommit, GraphRef } from '../../src/lib/api'

/** The changed file, whole. */
const LOGIN = `import { hash } from './hash'

/** Signs a person in. */
export async function login(name: string, password: string) {
  return hash(password)
}

\t// The rest stays as it was.
export const logout = () => {}
`

/** A picture's bytes: a disc, orange before and teal now. */
const disc = (before: boolean) =>
  new TextEncoder().encode(
    `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><circle cx="160" cy="100" r="${before ? 60 : 80}" fill="${before ? '#e08a5b' : '#2dd8d3'}"/></svg>`
  ).buffer

/** A commit of the graph, `hours` old. */
const commit = (
  id: string,
  parents: string[],
  subject: string,
  hours: number,
  refs: GraphRef[] = []
): GraphCommit => ({
  id: id.repeat(4),
  parents: parents.map((p) => p.repeat(4)),
  refs,
  author: 'Ana Pérez',
  at: Date.now() - hours * 3_600_000,
  subject
})

/** The graph: a side branch, and a merge before it. */
const graph: Graph = {
  head: 'd41c0aa'.repeat(4),
  more: false,
  commits: [
    commit('d41c0aa', ['3f9c1ab'], 'Update the readme', 1, [
      { name: 'main', kind: 'current' },
      { name: 'origin/main', kind: 'remote' }
    ]),
    commit('8b21f0c', ['71e2d90'], 'Limit login attempts', 2, [
      { name: 'nexum/login-fix', kind: 'branch' }
    ]),
    commit('71e2d90', ['3f9c1ab'], 'Add a counter per address', 3),
    commit('3f9c1ab', ['5aa0b12', '9c0de45'], 'Merge the auth API', 26, [
      { name: 'v0.3.0', kind: 'tag' }
    ]),
    commit('9c0de45', ['0e1f2a3'], 'Add auth API', 50),
    commit('5aa0b12', ['0e1f2a3'], 'Bump version', 52),
    commit('0e1f2a3', [], 'First commit', 220)
  ]
}

/** The replies. */
export const reviewReplies: Record<string, (args: Record<string, unknown>) => unknown> = {
  graph_log: () => graph,
  graph_details: () => ({
    message: 'Limit login attempts',
    files: [
      { path: 'src/auth/limit.ts', code: 'A' },
      { path: 'src/auth/index.ts', code: 'M' }
    ]
  }),
  graph_act: () => 'done',
  review_start: () => '3f9c1ab',
  review_refs: ({ query }) =>
    [
      { full: 'refs/remotes/origin/main', name: 'origin/main', kind: 'branch', subject: '' },
      { full: 'refs/tags/v0.3.0', name: 'v0.3.0', kind: 'tag', subject: '' },
      { full: '3f9c1ab', name: '3f9c1ab', kind: 'commit', subject: 'Add auth API' }
    ].filter((r) => `${r.name} ${r.subject}`.toLowerCase().includes(String(query))),
  review_files: () => [
    { path: 'src/login.ts', code: 'M' },
    { path: 'assets/logo.svg', code: 'M' }
  ],
  review_text: ({ path }) => (path === 'src/login.ts' ? LOGIN : null),
  review_edits: ({ path }) =>
    path === 'src/login.ts'
      ? [
          {
            sessionId: 'sess-1',
            client: 'claude',
            title: 'Fix the login bug',
            at: new Date().setHours(14, 2),
            unified:
              '@@ -4,2 +4,2 @@\n export async function login(name: string, password: string) {\n-  return true\n+  return hash(password)\n'
          }
        ]
      : [],
  review_picture: ({ before }) => disc(before === true)
}
