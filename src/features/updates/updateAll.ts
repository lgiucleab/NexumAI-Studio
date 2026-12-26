/**
 * Settings → About → Updates: updates the agents and the helpers on connected computers together,
 * then the app, which restarts. What fails is said in its row and stops nothing else.
 */
import { create } from 'zustand'
import { sshInstall, type AgentUpdate, type ApiError, type ClientKind } from '../../lib/api'
import { usePolicy } from '../../lib/policy'
import { toastError } from '../../lib/toast'
import { useHosts } from '../../stores/hosts'
import { runAgentUpdates } from './agentUpdates'
import { endsWork, useUpdates } from './store'

/** How a row's update went, or goes. */
export type RowUpdate = AgentUpdate['outcome'] | 'updating'

type UpdateAll = {
  working: boolean
  agents: Partial<Record<ClientKind, RowUpdate>>
  /** By the computer's id. */
  hosts: Record<string, RowUpdate>
}

export const useUpdateAll = create<UpdateAll>()(() => ({ working: false, agents: {}, hosts: {} }))

/** Whether the organization holds the agents' updates back. */
export const agentsHeld = (updates: 'off' | 'check' | 'install' | null) =>
  updates !== null && updates !== 'install'

/** Updates the agents that aren't running. */
async function updateTheAgents() {
  if (agentsHeld(usePolicy.getState().updates)) {
    return
  }
  const done = await runAgentUpdates()
  useUpdateAll.setState({ agents: Object.fromEntries(done.map((a) => [a.client, a.outcome])) })
}

/** Puts this version's helper on a computer. */
async function updateHost(id: string) {
  const say = (how: RowUpdate) =>
    useUpdateAll.setState((s) => ({ hosts: { ...s.hosts, [id]: how } }))
  say('updating')
  try {
    await sshInstall(id)
    say('updated')
  } catch (e) {
    say('failed')
    toastError(e as ApiError)
  }
}

/** Updates everything; true when only the app is left and its restart ends work: ask first. */
export async function updateAll(): Promise<boolean> {
  if (useUpdateAll.getState().working) {
    return false
  }
  useUpdateAll.setState({ working: true, agents: {}, hosts: {} })
  try {
    // Read now: programs end there without the app being told.
    await useHosts.getState().load()
    // An update ends what runs there, so a computer at work waits.
    const old = (useHosts.getState().list ?? []).filter((h) => h.helper === 'old' && !h.running)
    await Promise.all([
      updateTheAgents().catch((e: ApiError) => toastError(e)),
      ...old.map((h) => updateHost(h.host.id))
    ])
    if (useUpdates.getState().phase !== 'found') {
      await useUpdates.getState().checkNow(true)
    }
    const { phase, update, install } = useUpdates.getState()
    if (phase !== 'found' || !update) {
      return false
    }
    if (await endsWork(update)) {
      return true
    }
    await install()
    return false
  } finally {
    useUpdateAll.setState({ working: false })
  }
}
