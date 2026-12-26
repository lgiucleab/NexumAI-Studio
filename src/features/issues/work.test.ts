/** Tests for going from an issue to its work: the draft it opens, and finding a chat that has it. */
import { beforeEach, expect, test, vi } from 'vitest'

vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }))

const { draftNames, draftParts, initialState, useApp } = await import('../../stores/app')
const { project, session } = await import('../panes/testing')
const { startWork, workOn } = await import('./work')

const issue = {
  id: '482',
  label: '#482',
  title: 'Login fails',
  url: 'https://github.com/o/r/issues/482',
  state: 'open',
  labels: [],
  assignee: null,
  priority: null,
  updatedAt: 1
}

beforeEach(() => useApp.setState({ ...initialState, ready: 'ok', projects: [project] }))

test("Start work opens the project's draft with the link, and names the branch after the issue", async () => {
  await startWork('p1', issue)
  const { draft, layouts, screen } = useApp.getState()
  expect(screen).toBe('work')
  expect(JSON.stringify(layouts.p1)).toContain('"draft"')
  expect(draft.useWorktree).toBe(true)
  const { choice, link } = draftParts(draft, 'p1')
  expect(draftNames(choice, link, '')).toEqual({
    title: 'Login fails',
    branch: 'nexum/482-login-fails'
  })
})

test('a chat has the issue only with a worktree, however its address was written', () => {
  const at = (id: string, link: string, worktreePath: string | null) =>
    session(id, { link, worktreePath })
  const sessions = {
    p1: [
      at('no', issue.url, null),
      at('a', `${issue.url}#issuecomment-1`, '/w/a'),
      at('b', 'https://linear.app/acme/issue/ENG-7/slow-search', '/w/b')
    ]
  }
  expect(workOn(sessions, issue.url)?.id).toBe('a')
  expect(workOn(sessions, 'https://linear.app/acme/issue/ENG-7')?.id).toBe('b')
  expect(workOn(sessions, 'https://linear.app/acme/issue/ENG-70')).toBeUndefined()
  expect(workOn(sessions, null)).toBeUndefined()
})
