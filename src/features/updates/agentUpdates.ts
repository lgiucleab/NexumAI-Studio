/**
 * The agents that have an update command update by themselves with their own update command, a little after
 * the app starts and then every few hours, when they aren't running (Settings → General).
 */
import { create } from 'zustand'
import { agentsUpdate, type AgentUpdate } from '../../lib/api'
import { usePolicy } from '../../lib/policy'
import { useApp } from '../../stores/app'
import { reloadModels } from '../../stores/models'
import { useSetup } from '../../stores/setup'

const KEY = 'nexum.updateAgents'
/** How long after the start the first look is, and how often after that. */
export const FIRST = 60_000
export const EVERY = 6 * 60 * 60_000

/** The choice, on this device; on until switched off. */
export const useAgentUpdates = create<{ on: boolean }>()(() => ({
  on: localStorage.getItem(KEY) !== 'off'
}))

/** Changes and saves it. */
export function setAgentUpdates(on: boolean) {
  localStorage.setItem(KEY, on ? 'on' : 'off')
  useAgentUpdates.setState({ on })
}

/** Updates the agents now, reads the versions and models of those that changed, says how it went. */
export async function runAgentUpdates(): Promise<AgentUpdate[]> {
  const done = await agentsUpdate()
  const changed = done.filter((a) => a.outcome === 'updated').map((a) => a.client)
  if (changed.length > 0) {
    await useSetup.getState().loadAgents()
    for (const a of useApp.getState().accounts.filter((x) => changed.includes(x.client))) {
      void reloadModels(a)
    }
  }
  return done
}

/** One round, unless it is switched off or held back. */
export async function updateAgents() {
  // An organization that holds updates back holds these back too.
  if (!useAgentUpdates.getState().on || (usePolicy.getState().updates ?? 'install') !== 'install') {
    return
  }
  // What failed is tried again next time.
  await runAgentUpdates().catch(() => {})
}

/** Starts the rounds; returns what stops them. */
export function startAgentUpdates() {
  const first = setTimeout(() => void updateAgents(), FIRST)
  const rounds = setInterval(() => void updateAgents(), EVERY)
  return () => {
    clearTimeout(first)
    clearInterval(rounds)
  }
}
