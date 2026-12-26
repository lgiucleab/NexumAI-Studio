/** The mocked backend's Tasks page: GitHub's and Linear's issues, a board, and the integrations. */
import type { Board, Integration, Issue, IssueEdit, IssuePage } from '../../src/lib/api'

const HOUR = 3_600_000
const issue = (id: string, title: string, ago: number, more: Partial<Issue> = {}): Issue => ({
  id,
  label: `#${id}`,
  title,
  url: `https://github.com/acme/demo-app/issues/${id}`,
  state: 'open',
  labels: [],
  assignee: null,
  priority: null,
  updatedAt: Date.now() - ago * HOUR,
  ...more
})

const github = [
  issue('482', 'Login fails with a plus sign in the email', 2, {
    labels: ['bug'],
    assignee: 'lucia'
  }),
  issue('479', 'Export to CSV', 26, { labels: ['feature'] }),
  issue('471', 'Dark theme for the invoice page', 74, { assignee: 'omar' })
]

const pulls = [
  issue('490', 'Faster start', 1, {
    url: 'https://github.com/acme/demo-app/pull/490',
    state: 'draft',
    assignee: 'omar'
  })
]
const linear = [
  issue('u-214', 'Search is slow on big projects', 1, {
    label: 'ENG-214',
    url: 'https://linear.app/acme/issue/ENG-214/search-is-slow',
    state: 'In Progress',
    priority: 'High',
    assignee: 'lucia'
  })
]
let board: Board = {
  id: 'P1',
  field: 'F1',
  columns: [
    { id: 'o1', name: 'To do' },
    { id: 'o2', name: 'In progress' },
    { id: 'o3', name: 'Done' }
  ],
  cards: [
    { id: 'I1', title: 'Export to CSV', column: 'To do', label: '#479', url: github[1].url },
    { id: 'I2', title: 'Dark theme', column: 'In progress', label: '#471', url: github[2].url },
    { id: 'I3', title: 'An idea', column: null, label: null, url: null }
  ]
}
const people = ['lucia', 'omar'].map((n) => ({ id: n, name: n }))
const comments = [{ author: 'omar', at: Date.now() - HOUR, body: 'Same here on **Windows**.' }]
let connected = ['github', 'linear']

/** The page of an issue, with what its service offers. */
const page = (source: unknown, id: unknown): IssuePage => {
  const inLinear = source === 'linear'
  const named = (names: string[]) => names.map((name) => ({ id: name, name }))
  return {
    issue: [...github, ...linear].find((x) => x.id === id)!,
    body: 'Typing in Quick Open takes a second with more than **50,000 files**.',
    comments,
    states: named(inLinear ? ['Todo', 'In Progress', 'Done'] : ['open', 'closed']),
    priorities: inLinear ? named(['Urgent', 'High', 'Low']) : [],
    people
  }
}

/** The Tasks page's commands. */
export const issueReplies: Record<string, (args: Record<string, unknown>) => unknown> = {
  issues_list: ({ source, filter }) => {
    const { pulls: wantsPulls, query, mine } = filter as Record<string, unknown>
    if (!connected.includes(String(source))) {
      // eslint-disable-next-line no-throw-literal
      throw { code: 'issues.signed_out', message: 'not signed in' }
    }
    const list = source === 'linear' ? linear : wantsPulls ? pulls : github
    return list.filter(
      (x) =>
        x.title.toLowerCase().includes(String(query).toLowerCase()) &&
        (!mine || x.assignee === 'lucia')
    )
  },
  issues_page: ({ source, id }) => page(source, id),
  issues_edit: ({ id, edit }) => {
    const change = edit as IssueEdit
    const it = [...github, ...linear].find((x) => x.id === id)!
    if (change.type === 'comment') {
      comments.push({ author: 'lucia', at: Date.now(), body: change.body })
    } else {
      it[change.type] = change.id as string
    }
    return null
  },
  issues_spaces: ({ source }) => (source === 'linear' ? [{ id: 't1', name: 'Engineering' }] : []),
  issues_create: ({ title }) => {
    const made = issue('491', String(title), 0)
    github.unshift(made)
    return made
  },
  issues_boards: () => [{ id: '3', name: 'Roadmap' }],
  issues_board: () => board,
  issues_board_move: ({ card, column }) => {
    const name = board.columns.find((c) => c.id === column)!.name
    board = {
      ...board,
      cards: board.cards.map((c) => (c.id === card ? { ...c, column: name } : c))
    }
    return null
  },
  integrations_status: (): Integration[] => [
    { source: 'github', state: 'connected', who: 'lucia' },
    { source: 'gitlab', state: 'signed_out', who: null },
    ...(['linear', 'jira'] as const).map((source) => ({
      source,
      state: connected.includes(source) ? ('connected' as const) : ('signed_out' as const),
      who: connected.includes(source) ? 'lucia, Acme' : null
    }))
  ],
  integration_connect: ({ login }) => {
    const { source, secret } = login as { source: string; secret: string }
    if (secret === 'wrong') {
      // eslint-disable-next-line no-throw-literal
      throw { code: 'issues.signed_out', message: 'not signed in' }
    }
    connected = [...connected, source]
    return 'lucia, Acme'
  },
  integration_disconnect: ({ source }) => {
    connected = connected.filter((c) => c !== source)
    return null
  }
}
