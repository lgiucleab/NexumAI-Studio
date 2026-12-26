/** Mocked replies of a coordinator and its workers (Phase 4 §6.7.4). */
import type { Worker } from '../../src/lib/api'
import { session } from './data'

/** The chat a new coordinator gets, and its workers' chats. */
const chats: (typeof session)[] = []
const workers: Worker[] = [
  { sessionId: 'w-1', state: 'done', question: null },
  { sessionId: 'w-2', state: 'working', question: null },
  { sessionId: 'w-3', state: 'asks', question: 'keep the old page?' }
]
const TITLES = ['Write the changelog', 'Fix the failing test', 'Update the docs']

/** The chats made so far, for `sessions_list`. */
export const crewChats = () => chats

/** What the backend answers. */
export const crewReplies: Record<string, (args: Record<string, unknown>) => unknown> = {
  coordinator_create: (args) => {
    const { name } = args.new as { name: string }
    const boss = { ...session, id: 'boss-1', title: name, branch: 'nexum/release' }
    chats.push(
      boss,
      ...workers.map((w, i) => ({
        ...session,
        id: w.sessionId,
        title: TITLES[i],
        nestParentId: boss.id
      }))
    )
    return boss
  },
  crew_workers: ({ id }) => (id === 'boss-1' ? workers : [])
}
