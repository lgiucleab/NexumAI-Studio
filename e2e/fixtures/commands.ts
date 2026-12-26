/** Quick commands for the mocked backend: one of the project's and one of every project. */
import type { SavedCommand } from '../../src/lib/api'
import { project } from './data'

let saved: SavedCommand[] = [
  {
    id: 'q1',
    projectId: project.id,
    label: 'Start the app',
    command: 'bun run tauri dev',
    agent: null,
    appendEnter: true,
    createdAt: 1
  },
  {
    id: 'q2',
    projectId: null,
    label: 'Pull and prune',
    command: 'git pull --prune',
    agent: null,
    appendEnter: true,
    createdAt: 2
  }
]

/** Replies for a page with quick commands (opened with `?quick`); other pages have none. */
export const commandReplies: Record<string, (args: Record<string, unknown>) => unknown> =
  location.search.includes('quick')
    ? {
        commands_list: (args) => saved.filter((c) => c.projectId === args.projectId),
        commands_save: (args) => {
          const made = {
            ...(args.input as Omit<SavedCommand, 'id' | 'createdAt'>),
            id: (args.id as string | null) ?? `q${saved.length + 1}`,
            createdAt: Date.now()
          }
          saved = [...saved.filter((c) => c.id !== made.id), made]
          return made
        }
      }
    : {}
