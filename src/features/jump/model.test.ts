/** Tests for the Jump palette's sections (Orca's worktree-jump layout, on Nexum's chats and projects). */
import { expect, test } from 'vitest'
import { layout, type Item, type Row } from './model'

const chat = (
  id: string,
  at: number,
  extra: Partial<Extract<Item, { kind: 'chat' }>> = {}
): Item => ({
  kind: 'chat',
  key: `session:${id}`,
  id,
  title: `Chat ${id}`,
  projectId: 'p1',
  projectName: 'demo',
  branch: null,
  client: 'claude',
  at,
  pip: null,
  pr: null,
  ...extra
})
const project = (id: string, at: number): Item => ({
  kind: 'project',
  key: `project:${id}`,
  id,
  projectId: id,
  title: id,
  branch: 'main',
  at
})
const action = (id: string, title: string): Item => ({
  kind: 'action',
  key: `action:${id}`,
  id,
  title,
  badge: 'action',
  keywords: [],
  description: null
})
const base = { query: '', filter: [], expand: {}, recents: {}, current: null, activeProject: null }
const labels = (rows: Row[]) =>
  rows.map((r) =>
    r.type === 'header'
      ? `# ${r.label}`
      : r.type === 'item'
        ? r.item.key
        : r.type === 'more'
          ? `+${r.count}`
          : 'create'
  )

test('empty query: recent chats by last focus (then last activity), 6 at most, numbered; then projects', () => {
  const items = [1, 2, 3, 4, 5, 6, 7, 8]
    .map((n) => chat(`c${n}`, n))
    .concat([project('p1', 5), project('p2', 9)])
  const rows = layout(items, { ...base, recents: { 'session:c2': 100, 'session:c5': 200 } })
  expect(labels(rows)).toEqual([
    '# recent',
    'session:c5',
    'session:c2',
    'session:c8',
    'session:c7',
    'session:c6',
    'session:c4',
    '+2',
    '# recentProjects',
    'project:p2',
    'project:p1'
  ])
  expect(
    rows.filter((r) => r.type === 'item' && r.digit).map((r) => r.type === 'item' && r.digit)
  ).toEqual([1, 2, 3, 4, 5, 6])
})

test('the chat on screen is left out unless it is working, waiting or unread; the active project too', () => {
  const items = [chat('a', 2), chat('b', 1, { pip: 'working' }), project('p1', 1), project('p2', 1)]
  expect(labels(layout(items, { ...base, current: 'session:a', activeProject: 'p1' }))).toEqual([
    '# recent',
    'session:b',
    '# recentProjects',
    'project:p2'
  ])
  expect(labels(layout(items, { ...base, current: 'session:b' }))[1]).toBe('session:a')
})

test('a frozen order wins over newer focus while the palette is open', () => {
  const items = [chat('a', 1), chat('b', 2)]
  const rows = layout(items, {
    ...base,
    recents: { 'session:a': 9 },
    frozen: ['session:b', 'session:a']
  })
  expect(labels(rows)).toEqual(['# recent', 'session:b', 'session:a'])
})

test('See more shows 20 more', () => {
  const items = Array.from({ length: 30 }, (_, n) => chat(`c${n}`, n))
  const rows = layout(items, { ...base, expand: { recent: 1 } })
  expect(rows.filter((r) => r.type === 'item')).toHaveLength(26)
  expect(rows.at(-1)).toMatchObject({ type: 'more', count: 4 })
})

test('typed: chats and projects interleave (6 of the leader, 3 of the other), then actions, then create', () => {
  const items: Item[] = [
    ...Array.from({ length: 8 }, (_, n) => chat(`c${n}`, n, { title: 'login' })),
    ...Array.from({ length: 5 }, (_, n) => project(`login-${n}`, n)),
    action('new', 'New login chat')
  ]
  const out = labels(layout(items, { ...base, query: 'login' }))
  expect(out.slice(0, 8)).toEqual(['# chats', ...out.slice(1, 7), '+2'])
  expect(out.slice(8, 12)).toEqual(['# projects', ...out.slice(9, 12)])
  // A whole-title match leads; the rest of each section follows under its header again.
  expect(out.slice(12, 15)).toEqual(['# chats', out[13], out[14]])
  expect(out.slice(15, 18)).toEqual(['# projects', 'project:login-1', 'project:login-0'])
  expect(out.slice(18)).toEqual(['# actions', 'action:new', 'create'])
})

test('typed with no match: only the create row', () => {
  expect(labels(layout([chat('a', 1)], { ...base, query: 'zebra' }))).toEqual(['create'])
})

test('the filter keeps chats and projects of the chosen projects; actions stay', () => {
  const items = [
    chat('a', 1),
    chat('b', 1, { projectId: 'p2', title: 'Chat b' }),
    project('p1', 1),
    project('p2', 1),
    action('x', 'Chat settings')
  ]
  const out = labels(layout(items, { ...base, query: 'chat', filter: ['p2'] }))
  expect(out).toEqual(['# chats', 'session:b', '# actions', 'action:x', 'create'])
})

test('empty query: the quick actions follow the chats and projects, and only those', () => {
  const items = [
    action('new-chat', 'New chat'),
    action('settings', 'Settings'),
    action('settings:chat', 'Chat')
  ]
  expect(labels(layout([chat('a', 1), project('p1', 1), ...items], base))).toEqual([
    '# recent',
    'session:a',
    '# recentProjects',
    'project:p1',
    '# actions',
    'action:new-chat',
    'action:settings'
  ])
})
