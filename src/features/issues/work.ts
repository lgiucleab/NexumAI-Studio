/** From an issue to the work on it: a new draft with its link, or the chat that has it already. */
import type { Issue, IssueSource, Session } from '../../lib/api'
import { useApp } from '../../stores/app'
import { useSettings } from '../../stores/settings'

/** Opens the project's draft for a new worktree, named after the issue and linked to it. */
export async function startWork(projectId: string, issue: Issue) {
  useApp.setState((s) => ({
    draft: {
      ...s.draft,
      useWorktree: true,
      parent: null,
      worktree: null,
      link: { projectId, url: issue.url, title: issue.title }
    }
  }))
  await useApp.getState().open({ kind: 'draft', projectId })
}

/** The address without what may differ between two links to the same issue (Linear adds its title). */
const plain = (url: string) =>
  url
    .replace(/[?#].*$/, '')
    .replace(/^(https:\/\/linear\.app\/[^/]+\/issue\/[^/]+)\/.*$/, '$1')
    .replace(/\/+$/, '')
    .toLowerCase()

/** The chat with a worktree for the issue at `url`, if there is one. */
export function workOn(
  sessions: Record<string, Session[]>,
  url: string | null
): Session | undefined {
  const wanted = url && plain(url)
  return wanted
    ? Object.values(sessions)
        .flat()
        .find((s) => s.worktreePath && s.link && plain(s.link) === wanted)
    : undefined
}

/** Types `command` in a new terminal of the project and runs it: signing in is the user's to do. */
export async function runInTerminal(projectId: string, command: string) {
  useSettings.getState().close()
  await useApp.getState().openTerminal(projectId, undefined, undefined, {
    id: '',
    projectId,
    label: '',
    command,
    agent: null,
    appendEnter: true,
    createdAt: 0
  })
}

const KEY = 'nexum.tasksSource'
export const ISSUE_SOURCES: IssueSource[] = ['github', 'gitlab', 'linear', 'jira']

/** The service the page showed last on this device. */
export const lastSource = () =>
  ISSUE_SOURCES.find((s) => s === localStorage.getItem(KEY)) ?? ISSUE_SOURCES[0]

/** Remembers the service the page shows. */
export const setLastSource = (source: IssueSource) => localStorage.setItem(KEY, source)
